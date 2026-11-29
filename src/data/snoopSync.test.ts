import { describe, expect, it } from 'vitest';
import { parseTransactionsCsv } from './parser';
import {
  buildSyncQueueFromOverrides,
  findMatchingNode,
  parseUiNodes,
  serializeSyncQueueJson,
  unescapeXml,
} from './snoopSync';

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
});
