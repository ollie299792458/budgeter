import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTransactionsCsv } from './parser';
import {
  buildSyncQueueFromOverrides,
  findMatchingNode,
  parseUiNodes,
  serializeSyncQueueJson,
  unescapeXml,
} from './snoopSync';
import {
  buildSnoopSearchQuery,
  extractMonthPills,
  extractVisibleDayNumbers,
  findActiveMonthPillIndex,
  findDismissibleOverlayButton,
  findRecategoriseFinalConfirmButton,
  findRecategoriseScopeButton,
  findTransactionRowNode,
  isAllTransactionsScreen,
  isPinScreen,
  isSnoopSessionErrorScreen,
  isTransactionSearchScreen,
  parseUiNodes as parseAdbUiNodes,
  resolveEmulatorBinary,
} from '../../scripts/lib/snoopAdb.mjs';
import { createSnoopBatchRunner } from '../../scripts/lib/snoopBatchRunner.mjs';

const SYNC_CSV = `Date,Merchant Name,Description,Amount,Category,Notes,Account Provider,Account Name,Status,Sub Type
2026-01-10,Taobao.Com,TAOBAO,-22.00,General,,American Express,BA Amex,,
2026-01-12,Taobao.Com,TAOBAO,-15.00,General,,American Express,BA Amex,,
2026-02-04,Corner Cafe,CORNER CAFE,-4.50,General,,Monzo,Monzo Joint,,
`;

describe('Snoop sync queue & UIAutomator utilities', () => {
  it('collapses multiple overrides for the same merchant and target category into one merchant-all job', () => {
    const txs = parseTransactionsCsv(SYNC_CSV);
    const overrides: Record<string, string> = {};
    for (const t of txs) {
      if (t.merchant === 'Taobao.Com') overrides[t.id] = 'Shopping';
      if (t.merchant === 'Corner Cafe') overrides[t.id] = 'Eating Out';
    }

    const queue = buildSyncQueueFromOverrides(txs, overrides);
    expect(queue).toHaveLength(2);

    const taobao = queue.find((j) => j.merchant === 'Taobao.Com');
    expect(taobao?.scope).toBe('merchant-all');
    expect(taobao?.txIds).toHaveLength(2);
    expect(taobao?.id).toBe('merchant::taobao.com::Shopping');

    const cafe = queue.find((j) => j.merchant === 'Corner Cafe');
    expect(cafe?.scope).toBe('single-tx');
    expect(cafe?.txIds).toHaveLength(1);
  });

  it('preserves done/skipped status and splits to single-tx when requested in meta', () => {
    const txs = parseTransactionsCsv(SYNC_CSV);
    const overrides: Record<string, string> = {};
    for (const t of txs) {
      if (t.merchant === 'Taobao.Com') overrides[t.id] = 'Shopping';
      if (t.merchant === 'Corner Cafe') overrides[t.id] = 'Eating Out';
    }
    const cafeTx = txs.find((t) => t.merchant === 'Corner Cafe')!;

    const queue = buildSyncQueueFromOverrides(txs, overrides, {
      'merchant::taobao.com::Shopping': { scope: 'single-tx' },
      [`tx::${cafeTx.id}`]: { status: 'done' },
    });

    expect(queue).toHaveLength(3);
    expect(queue.filter((j) => j.merchant === 'Taobao.Com')).toHaveLength(2);
    const cafeJob = queue.find((j) => j.merchant === 'Corner Cafe');
    expect(cafeJob?.status).toBe('done');
    // Terminal jobs sort after queued jobs
    expect(queue[queue.length - 1].id).toBe(`tx::${cafeTx.id}`);
  });

  it('unescapes XML entities and computes UI node centers from bounds', () => {
    expect(unescapeXml('Home &amp; Family &lt;Test&gt;')).toBe('Home & Family <Test>');

    const xml = `
      <hierarchy rotation="0">
        <node text="Home &amp; Family" resource-id="com.snoop:id/cat_label" content-desc="" clickable="false" bounds="[100,200][300,280]" />
        <node text="Home &amp; Family" resource-id="com.snoop:id/cat_row" content-desc="" clickable="true" bounds="[40,180][960,300]" />
        <node text="Health &amp; Beauty" resource-id="com.snoop:id/cat_row" content-desc="" clickable="true" bounds="[40,310][960,430]" />
      </hierarchy>
    `;

    const nodes = parseUiNodes(xml);
    expect(nodes).toHaveLength(3);
    expect(nodes[0].text).toBe('Home & Family');
    expect(nodes[0].bounds.cx).toBe(200);
    expect(nodes[0].bounds.cy).toBe(240);

    const matched = findMatchingNode(nodes, 'Home & Family');
    expect(matched?.clickable).toBe(true);
    expect(matched?.bounds.cx).toBe(500);
    expect(matched?.bounds.cy).toBe(240);
  });

  it('serializes queue JSON cleanly for the CLI runner', () => {
    const txs = parseTransactionsCsv(SYNC_CSV);
    const overrides: Record<string, string> = {};
    for (const t of txs) overrides[t.id] = 'Shopping';
    const queue = buildSyncQueueFromOverrides(txs, overrides);
    const parsed = JSON.parse(serializeSyncQueueJson(queue)) as {
      totalJobs: number;
      totalTransactionsCovered: number;
      jobs: unknown[];
    };
    expect(parsed.totalJobs).toBe(2);
    expect(parsed.totalTransactionsCovered).toBe(3);
    expect(parsed.jobs).toHaveLength(2);
  });

  it('extracts Snoop month pills and disambiguates duplicate merchant rows by £ amount', () => {
    const screenXml = `
      <hierarchy rotation="0">
        <node text="All Transactions" content-desc="" resource-id="" clickable="false" bounds="[40,180][500,240]" />
        <node text="Sep" content-desc="" resource-id="" clickable="true" bounds="[20,620][140,680]" />
        <node text="Oct" content-desc="" resource-id="" clickable="true" bounds="[240,620][360,680]" />
        <node text="Nov" content-desc="" resource-id="" clickable="true" bounds="[460,620][620,680]" />
        <node text="ASDA" content-desc="" resource-id="" clickable="false" bounds="[200,1040][400,1100]" />
        <node text="£26.04" content-desc="" resource-id="" clickable="false" bounds="[860,1020][1020,1080]" />
        <node text="BA Amex" content-desc="" resource-id="" clickable="false" bounds="[820,1090][980,1130]" />
        <node text="ASDA" content-desc="" resource-id="" clickable="false" bounds="[200,1920][400,1980]" />
        <node text="£2.20" content-desc="" resource-id="" clickable="false" bounds="[880,1900][1020,1960]" />
        <node text="BA Amex" content-desc="" resource-id="" clickable="false" bounds="[820,1970][980,2010]" />
        <node text="Home" content-desc="" resource-id="" clickable="true" bounds="[40,2240][180,2360]" />
      </hierarchy>
    `;

    const nodes = parseAdbUiNodes(screenXml);
    const pills = extractMonthPills(nodes, 2400);
    expect(pills.map((p) => p.label)).toEqual(['Sep', 'Oct', 'Nov']);
    expect(pills.map((p) => p.monthIndex)).toEqual([9, 10, 11]);
    const activeIdx = findActiveMonthPillIndex(pills, 1080);
    expect(activeIdx).toBe(2); // Nov centered near 540
    expect(pills[activeIdx - 1].label).toBe('Oct'); // 1 over to the left

    const firstAsda = findTransactionRowNode(nodes, 'ASDA', -26.04, 'BA Amex', 700, 2400);
    expect(firstAsda?.bounds.cy).toBe(1070);

    const secondAsda = findTransactionRowNode(nodes, 'ASDA', -2.20, 'BA Amex', 700, 2400);
    expect(secondAsda?.bounds.cy).toBe(1950);
  });

  it('detects Snoop PIN keypad screen vs unlocked Snoop screen', () => {
    const pinXml = `
      <hierarchy rotation="0">
        <node text="Enter your PIN" content-desc="" resource-id="" clickable="false" bounds="[200,300][880,380]" />
        ${['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']
          .map(
            (d, i) =>
              `<node text="${d}" content-desc="" resource-id="" clickable="true" bounds="[100,${800 + i * 50}][200,${840 + i * 50}]" />`,
          )
          .join('\n')}
      </hierarchy>
    `;
    const unlockedXml = `
      <hierarchy rotation="0">
        <node text="" content-desc="Home" resource-id="app.snoop:id/home_nav_graph" clickable="true" bounds="[0,2190][216,2337]" />
        <node text="1" content-desc="" resource-id="" clickable="false" bounds="[100,800][200,840]" />
      </hierarchy>
    `;
    const composePinXml = `
      <hierarchy rotation="0">
        <node text="Please enter your 5-digit PIN." content-desc="" resource-id="registration_header_title" clickable="false" bounds="[262,512][818,575]" />
        <node text="" content-desc="Editing, Enter a five digit passcode." resource-id="" clickable="false" bounds="[84,649][996,738]" />
        <node text="" content-desc="0 of 5 characters input" resource-id="pin_dot_view" clickable="false" bounds="[84,649][996,738]" />
      </hierarchy>
    `;
    expect(isPinScreen(parseAdbUiNodes(pinXml))).toBe(true);
    expect(isPinScreen(parseAdbUiNodes(composePinXml))).toBe(true);
    expect(isPinScreen(parseAdbUiNodes(unlockedXml))).toBe(false);
  });

  it('derives sibling emulator binary from custom adb path', () => {
    const tmpSdk = fs.mkdtempSync(path.join(os.tmpdir(), 'budgeter-sdk-'));
    const platformTools = path.join(tmpSdk, 'platform-tools');
    const emulatorDir = path.join(tmpSdk, 'emulator');
    fs.mkdirSync(platformTools, { recursive: true });
    fs.mkdirSync(emulatorDir, { recursive: true });
    const fakeAdb = path.join(platformTools, 'adb.exe');
    const fakeEmu = path.join(emulatorDir, 'emulator.exe');
    fs.writeFileSync(fakeAdb, '');
    fs.writeFileSync(fakeEmu, '');

    try {
      expect(resolveEmulatorBinary(fakeAdb)).toBe(fakeEmu);
    } finally {
      fs.rmSync(tmpSdk, { recursive: true, force: true });
    }
  });

  it('detects dismissible promo overlays without matching normal Snoop app screens', () => {
    const promoXml = `
      <hierarchy rotation="0">
        <node text="I think your car insurance ends SOON. Get a £25 Amazon voucher…" content-desc="" resource-id="" clickable="false" bounds="[60,400][1020,600]" />
        <node text="Compare prices" content-desc="" resource-id="" clickable="true" bounds="[80,1900][1000,2020]" />
        <node text="Skip" content-desc="" resource-id="" clickable="true" bounds="[400,2060][680,2160]" />
      </hierarchy>
    `;
    const homeWithCloseXml = `
      <hierarchy rotation="0">
        <node text="All transactions" content-desc="" resource-id="" clickable="true" bounds="[80,960][460,1060]" />
        <node text="Close" content-desc="" resource-id="" clickable="true" bounds="[400,1500][680,1600]" />
        <node text="" content-desc="Home" resource-id="app.snoop:id/home_nav_graph" clickable="true" bounds="[0,2190][216,2337]" />
      </hierarchy>
    `;
    const promoOverHomeXml = `
      <hierarchy rotation="0">
        <node text="ACT NOW! I think your Example Insurance car insurance policy ends TODAY" content-desc="" resource-id="" clickable="false" bounds="[120,580][960,760]" />
        <node text="Compare prices" content-desc="" resource-id="" clickable="true" bounds="[160,1500][920,1620]" />
        <node text="" content-desc="" resource-id="" class="android.view.View" clickable="true" bounds="[380,1680][700,1780]" />
        <node text="Skip" content-desc="" resource-id="" class="android.widget.TextView" clickable="false" bounds="[490,1705][590,1755]" />
        <node text="" content-desc="Home" resource-id="app.snoop:id/home_nav_graph" clickable="true" bounds="[0,2190][216,2337]" />
      </hierarchy>
    `;
    const listXml = `
      <hierarchy rotation="0">
        <node text="All Transactions" content-desc="" resource-id="app.snoop:id/account_transaction_provider_title" clickable="false" bounds="[84,118][753,195]" />
        <node text="Oct" content-desc="" resource-id="app.snoop:id/item_picker_list_item" clickable="true" bounds="[240,620][360,680]" />
        <node text="Skip" content-desc="" resource-id="" clickable="true" bounds="[400,1500][680,1600]" />
      </hierarchy>
    `;
    const detailXml = `
      <hierarchy rotation="0">
        <node text="" content-desc="Back" resource-id="app.snoop:id/back_arrow" clickable="true" bounds="[40,120][140,220]" />
        <node text="General" content-desc="" resource-id="app.snoop:id/category_card" clickable="true" bounds="[80,900][1000,1040]" />
        <node text="Skip" content-desc="" resource-id="" clickable="true" bounds="[400,1500][680,1600]" />
      </hierarchy>
    `;
    const pickerXml = `
      <hierarchy rotation="0">
        <node text="Choose a category" content-desc="" resource-id="" clickable="false" bounds="[80,1360][600,1430]" />
        <node text="Skip" content-desc="" resource-id="" clickable="true" bounds="[400,1500][680,1600]" />
      </hierarchy>
    `;
    const pinXml = `
      <hierarchy rotation="0">
        <node text="Please enter your 5-digit PIN." content-desc="" resource-id="registration_header_title" clickable="false" bounds="[262,512][818,575]" />
        <node text="" content-desc="0 of 5 characters input" resource-id="pin_dot_view" clickable="false" bounds="[84,649][996,738]" />
        <node text="Skip" content-desc="" resource-id="" clickable="true" bounds="[400,1500][680,1600]" />
      </hierarchy>
    `;

    const skipBtn = findDismissibleOverlayButton(parseAdbUiNodes(promoXml));
    expect(skipBtn?.text).toBe('Skip');

    const promoSkip = findDismissibleOverlayButton(parseAdbUiNodes(promoOverHomeXml));
    expect(promoSkip?.text).toBe('Skip');
    expect(promoSkip?.bounds.cx).toBe(540);
    expect(promoSkip?.bounds.cy).toBe(1730);

    expect(findDismissibleOverlayButton(parseAdbUiNodes(homeWithCloseXml))).toBeNull();
    expect(findDismissibleOverlayButton(parseAdbUiNodes(listXml))).toBeNull();
    expect(findDismissibleOverlayButton(parseAdbUiNodes(detailXml))).toBeNull();
    expect(findDismissibleOverlayButton(parseAdbUiNodes(pickerXml))).toBeNull();
    expect(findDismissibleOverlayButton(parseAdbUiNodes(pinXml))).toBeNull();
  });

  it('detects stale Snoop session error screens', () => {
    const loadErrXml = `
      <hierarchy rotation="0">
        <node text="Sorry, I couldn't load this screen" content-desc="" resource-id="" clickable="false" bounds="[120,1000][960,1100]" />
        <node text="Retry" content-desc="" resource-id="app.snoop:id/retry_button" clickable="true" bounds="[335,1314][745,1440]" />
      </hierarchy>
    `;
    const cantDoXml = `
      <hierarchy rotation="0">
        <node text="Sorry, I can't do this." content-desc="" resource-id="" clickable="false" bounds="[120,1000][960,1100]" />
      </hierarchy>
    `;
    const normalXml = `
      <hierarchy rotation="0">
        <node text="All Transactions" content-desc="" resource-id="app.snoop:id/account_transaction_provider_title" clickable="false" bounds="[84,118][753,195]" />
      </hierarchy>
    `;
    expect(isSnoopSessionErrorScreen(parseAdbUiNodes(loadErrXml))).toBe(true);
    expect(isSnoopSessionErrorScreen(parseAdbUiNodes(cantDoXml))).toBe(true);
    expect(isSnoopSessionErrorScreen(parseAdbUiNodes(normalXml))).toBe(false);
  });

  it('extracts day numbers from visible Snoop date headers and ignores Pending', () => {
    const headerXml = `
      <hierarchy rotation="0">
        <node text="Pending" content-desc="" resource-id="app.snoop:id/item_header_transaction_date" clickable="false" bounds="[84,718][199,758]" />
        <node text="Sat 31 Oct" content-desc="" resource-id="app.snoop:id/item_header_transaction_date" clickable="false" bounds="[84,900][300,940]" />
        <node text="Wed 02 Dec" content-desc="" resource-id="app.snoop:id/item_header_transaction_date" clickable="false" bounds="[84,1200][300,1240]" />
      </hierarchy>
    `;
    expect(extractVisibleDayNumbers(parseAdbUiNodes(headerXml))).toEqual([31, 2]);
  });

  it('never matches EditText search field as a transaction row when no rows are shown', () => {
    const emptySearchXml = `
      <hierarchy rotation="0">
        <node text="Transaction search" content-desc="" resource-id="title" class="android.widget.TextView" clickable="false" bounds="[200,100][800,170]" />
        <node text="Acme Swim" content-desc="" resource-id="search_field" class="android.widget.EditText" clickable="true" bounds="[84,255][996,381]" />
        <node text="Sorry, I couldn't load this screen" content-desc="" resource-id="" class="android.widget.TextView" clickable="false" bounds="[120,1000][960,1100]" />
      </hierarchy>
    `;
    const nodes = parseAdbUiNodes(emptySearchXml);
    expect(findTransactionRowNode(nodes, 'Acme Swim', -24.79, 'BA Amex', 250, 2400)).toBeNull();
  });

  it('builds clean Snoop search queries by stripping payment aggregator prefixes and parentheticals', () => {
    expect(buildSnoopSearchQuery('SP Acme Swim Store Southampton')).toBe(
      'Acme Swim Store',
    );
    expect(buildSnoopSearchQuery('Dojo*The Crown Tavern')).toBe('The Crown Tavern');
    expect(buildSnoopSearchQuery('Acme Services Ltd')).toBe('Acme Services Ltd');
    expect(buildSnoopSearchQuery('Zettle *Metro Services London')).toBe(
      'Metro Services London',
    );
    expect(buildSnoopSearchQuery('Green Co-op (Unit 4&5)')).toBe('Green Co-op');
    expect(buildSnoopSearchQuery('Jane Doe (Jane Doe)')).toBe('Jane Doe');
    expect(buildSnoopSearchQuery('(Unit 4&5)')).toBe('Unit 4 5');
  });

  it('extracts previous-year month pills with optional year suffixes and unlabeled labels', () => {
    const yearPillXml = `
      <hierarchy rotation="0">
        <node text="Nov 25" content-desc="" resource-id="app.snoop:id/item_picker_list_item" clickable="true" bounds="[0,580][194,664]" />
        <node text="Dec '25" content-desc="" resource-id="app.snoop:id/item_picker_list_item" clickable="true" bounds="[194,580][425,664]" />
        <node text="Dec 2025" content-desc="" resource-id="app.snoop:id/item_picker_list_item" clickable="true" bounds="[425,580][656,664]" />
        <node text="Dec" content-desc="" resource-id="app.snoop:id/item_picker_list_item" clickable="true" bounds="[656,580][887,664]" />
      </hierarchy>
    `;
    const pills = extractMonthPills(parseAdbUiNodes(yearPillXml), 2400);
    expect(pills.map((p) => ({ label: p.label, monthIndex: p.monthIndex, yearHint: p.yearHint }))).toEqual([
      { label: 'Nov 25', monthIndex: 11, yearHint: 2025 },
      { label: "Dec '25", monthIndex: 12, yearHint: 2025 },
      { label: 'Dec 2025', monthIndex: 12, yearHint: 2025 },
      { label: 'Dec', monthIndex: 12, yearHint: null },
    ]);
  });

  it('matches Snoop Recategorise transactions prompt buttons including All N transactions', () => {
    const dialogXml = `
      <hierarchy rotation="0">
        <node text="" content-desc="" resource-id="app.snoop:id/design_bottom_sheet" class="android.widget.FrameLayout" clickable="false" bounds="[0,1350][1080,2400]" />
        <node text="" content-desc="" resource-id="" class="android.view.View" clickable="false" bounds="[0,1350][1080,3687]" />
        <node text="All Transactions" content-desc="" resource-id="" clickable="false" bounds="[84,118][753,195]" />
        <node text="Recategorise transactions" content-desc="" resource-id="" clickable="false" bounds="[0,1408][1080,1466]" />
        <node text="Move all Acme Services Ltd transactions or just this one?" content-desc="" resource-id="" clickable="false" bounds="[84,1544][808,1602]" />
        <node text="" content-desc="" resource-id="" class="android.view.View" clickable="true" bounds="[84,1665][508,1991]" />
        <node text="All 2 transactions" content-desc="" resource-id="" class="android.widget.TextView" clickable="false" bounds="[126,1828][410,1886]" />
        <node text="" content-desc="" resource-id="" class="android.view.View" clickable="true" bounds="[571,1665][996,1991]" />
        <node text="Just this one transaction" content-desc="" resource-id="" class="android.widget.TextView" clickable="false" bounds="[613,1828][954,1944]" />
      </hierarchy>
    `;
    const nodes = parseAdbUiNodes(dialogXml);
    const allBtn = findRecategoriseScopeButton(nodes, 'merchant-all');
    expect(allBtn?.text).toBe('All 2 transactions');
    expect(allBtn?.bounds.cx).toBe(296);
    expect(allBtn?.bounds.cy).toBe(1828);

    const singleBtn = findRecategoriseScopeButton(nodes, 'single-tx');
    expect(singleBtn?.text).toBe('Just this one transaction');
    expect(singleBtn?.bounds.cx).toBe(784);
  });

  it('distinguishes All Transactions from the Spending tab even though both render month pills', () => {
    const allTxXml = `
      <hierarchy rotation="0">
        <node text="All Transactions" content-desc="" resource-id="app.snoop:id/account_transaction_provider_title" clickable="false" bounds="[84,118][753,195]" />
        <node text="" content-desc="" resource-id="app.snoop:id/search_container" clickable="true" bounds="[0,257][1080,357]" />
        <node text="Oct" content-desc="" resource-id="app.snoop:id/item_picker_list_item" clickable="true" bounds="[0,580][194,664]" />
        <node text="Nov" content-desc="" resource-id="app.snoop:id/item_picker_list_item" clickable="true" bounds="[194,580][425,664]" />
        <node text="Dec" content-desc="" resource-id="app.snoop:id/item_picker_list_item" clickable="true" bounds="[425,580][656,664]" />
      </hierarchy>
    `;
    const spendingTabXml = `
      <hierarchy rotation="0">
        <node text="Your budget" content-desc="" resource-id="" clickable="false" bounds="[84,200][500,260]" />
        <node text="Your spending" content-desc="" resource-id="" clickable="false" bounds="[84,300][500,360]" />
        <node text="Oct" content-desc="" resource-id="app.snoop:id/item_picker_list_item" clickable="true" bounds="[0,580][194,664]" />
        <node text="Nov" content-desc="" resource-id="app.snoop:id/item_picker_list_item" clickable="true" bounds="[194,580][425,664]" />
        <node text="Dec" content-desc="" resource-id="app.snoop:id/item_picker_list_item" clickable="true" bounds="[425,580][656,664]" />
      </hierarchy>
    `;
    expect(isAllTransactionsScreen(parseAdbUiNodes(allTxXml))).toBe(true);
    expect(isAllTransactionsScreen(parseAdbUiNodes(spendingTabXml))).toBe(false);
  });

  it("matches Snoop's second confirmation dialog button ('Yes, I'm sure') with clickable parent bounds", () => {
    const sureXml = `
      <hierarchy rotation="0">
        <node text="Are you sure you want to recategorise all Acme Services Ltd transactions?" content-desc="" resource-id="" class="android.widget.TextView" clickable="false" bounds="[404,866][897,1040]" />
        <node text="" content-desc="" resource-id="" class="android.view.View" clickable="true" bounds="[183,1289][897,1415]" />
        <node text="Yes, I'm sure" content-desc="" resource-id="" class="android.widget.TextView" clickable="false" bounds="[439,1323][641,1381]" />
        <node text="" content-desc="" resource-id="" class="android.view.View" clickable="true" bounds="[183,1436][897,1562]" />
        <node text="Cancel" content-desc="" resource-id="" class="android.widget.TextView" clickable="false" bounds="[484,1470][596,1528]" />
      </hierarchy>
    `;
    const btn = findRecategoriseFinalConfirmButton(parseAdbUiNodes(sureXml));
    expect(btn?.text).toBe("Yes, I'm sure");
    expect(btn?.bounds.cx).toBe(540);
    expect(btn?.bounds.cy).toBe(1352);
  });

  it('detects Transaction search screen for fast consecutive job reuse', () => {
    const searchXml = `
      <hierarchy rotation="0">
        <node text="Transaction search" content-desc="" resource-id="title" class="android.widget.TextView" clickable="false" bounds="[200,100][800,170]" />
        <node text="Acme Services Ltd" content-desc="" resource-id="search_field" class="android.widget.EditText" clickable="true" bounds="[84,255][996,381]" />
      </hierarchy>
    `;
    const listXml = `
      <hierarchy rotation="0">
        <node text="All Transactions" content-desc="" resource-id="app.snoop:id/account_transaction_provider_title" clickable="false" bounds="[84,118][753,195]" />
      </hierarchy>
    `;
    expect(isTransactionSearchScreen(parseAdbUiNodes(searchXml))).toBe(true);
    expect(isTransactionSearchScreen(parseAdbUiNodes(listXml))).toBe(false);
  });

  it('runs auto batch in background with fast flags, pause/skip/confirm recovery, and stop()', async () => {
    const calls: string[] = [];
    const sampleJobs = [
      {
        id: 'j1',
        merchant: 'Shop A',
        sampleDate: '2026-10-01',
        sampleAmount: -10,
        accountName: 'BA Amex',
        fromCategory: 'General',
        toCategory: 'Shopping',
        scope: 'single-tx',
        txIds: ['t1'],
      },
      {
        id: 'j2',
        merchant: 'Cafe B',
        sampleDate: '2026-10-02',
        sampleAmount: -5,
        accountName: 'BA Amex',
        fromCategory: 'General',
        toCategory: 'Eating Out',
        scope: 'merchant-all',
        txIds: ['t2', 't3'],
      },
    ];

    const runner = createSnoopBatchRunner({
      resolveAdbBinary: () => 'adb.exe',
      launchSnoop: async () => {
        calls.push('launch');
        return { ok: true, stage: 'open', serial: 'emulator-5554', nodes: [], screenshotBase64: null };
      },
      prepareSnoopJob: async (_adb: string, _ser: string, job: { id: string }, _mode: string, _pin: string, opts: { skipLaunchCheck?: boolean; skipScreenshot?: boolean }) => {
        calls.push(`prep:${job.id}:skipLaunch=${opts.skipLaunchCheck}:skipShot=${opts.skipScreenshot}`);
        return {
          ok: true,
          stage: 'ready-to-confirm',
          message: 'ready',
          serial: 'emulator-5554',
          targetNode: { bounds: { cx: 100, cy: 200 } },
          screenshotBase64: null,
          visibleLabels: [],
        };
      },
      confirmSnoopJob: async (_adb: string, _ser: string, job: { id: string }, _bounds: unknown, opts: { skipScreenshot?: boolean; keepSearchOpen?: boolean }) => {
        calls.push(`conf:${job.id}:keepSearch=${opts.keepSearchOpen}:skipShot=${opts.skipScreenshot}`);
        return { ok: true, message: `Done ${job.id}`, screenshotBase64: null };
      },
      cleanupAfterBatch: async () => {
        calls.push('cleanup');
        return true;
      },
      captureScreenshotBase64: async () => null,
    });

    const started = runner.start({ jobs: sampleJobs, mode: 'auto', serial: 'emulator-5554' });
    expect(started.ok).toBe(true);
    await runner.waitForRun();
    const status = runner.getStatus();
    expect(status.status).toBe('completed');
    expect(status.completedCount).toBe(2);
    expect(status.avgJobMs).not.toBeNull();
    expect(calls).toEqual([
      'launch',
      'prep:j1:skipLaunch=false:skipShot=true',
      'conf:j1:keepSearch=true:skipShot=true',
      'prep:j2:skipLaunch=true:skipShot=true',
      'conf:j2:keepSearch=false:skipShot=true',
      'cleanup',
    ]);

    // Verify ambiguity pauses in awaiting-review and resumes cleanly via skip + confirm
    let prepCount = 0;
    const pausedRunner = createSnoopBatchRunner({
      resolveAdbBinary: () => 'adb.exe',
      launchSnoop: async () => ({ ok: true, stage: 'open', serial: 'emulator-5554', nodes: [], screenshotBase64: null }),
      prepareSnoopJob: async (_adb: string, _ser: string, _job: { id: string }) => {
        prepCount += 1;
        if (prepCount === 1) {
          return { ok: false, stage: 'scroll', message: 'Not found', targetNode: null, screenshotBase64: null, visibleLabels: [] };
        }
        return { ok: true, stage: 'ready-to-confirm', message: 'Ready', targetNode: { bounds: { cx: 10, cy: 20 } }, screenshotBase64: null, visibleLabels: [] };
      },
      confirmSnoopJob: async (_adb: string, _ser: string, job: { id: string }) => ({ ok: true, message: `Confirmed ${job.id}`, screenshotBase64: null }),
      cleanupAfterBatch: async () => true,
      captureScreenshotBase64: async () => 'shot',
    });

    pausedRunner.start({ jobs: sampleJobs, mode: 'auto', serial: 'emulator-5554' });
    await new Promise((r) => setTimeout(r, 20));
    expect(pausedRunner.getStatus().status).toBe('awaiting-review');
    expect(pausedRunner.getStatus().review?.screenshotBase64).toBe('shot');

    pausedRunner.action({ type: 'skip' });
    await pausedRunner.waitForRun();
    expect(pausedRunner.getStatus().status).toBe('completed');
    expect(pausedRunner.getStatus().skippedCount).toBe(1);
    expect(pausedRunner.getStatus().completedCount).toBe(1);

    // Verify stop() aborts a paused review job cleanly
    const stopRunner = createSnoopBatchRunner({
      resolveAdbBinary: () => 'adb.exe',
      launchSnoop: async () => ({ ok: true, stage: 'open', serial: 'emulator-5554', nodes: [], screenshotBase64: null }),
      prepareSnoopJob: async () => ({ ok: true, stage: 'ready-to-confirm', message: 'Ready', targetNode: { bounds: { cx: 10, cy: 20 } }, screenshotBase64: 'x', visibleLabels: [] }),
      cleanupAfterBatch: async () => true,
      captureScreenshotBase64: async () => null,
    });
    stopRunner.start({ jobs: sampleJobs, mode: 'review', serial: 'emulator-5554' });
    await new Promise((r) => setTimeout(r, 20));
    expect(stopRunner.getStatus().status).toBe('awaiting-review');
    stopRunner.stop();
    await stopRunner.waitForRun();
    expect(stopRunner.getStatus().status).toBe('stopped');
  });
});
