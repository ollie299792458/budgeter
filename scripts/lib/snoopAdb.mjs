import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_WINDOWS_ADB =
  '/mnt/c/Users/<username>/AppData/Local/Android/Sdk/platform-tools/adb.exe';

const XML_ENTITY_MAP = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
  '&#39;': "'",
};

export function unescapeXml(str) {
  return String(str).replace(/&(amp|lt|gt|quot|apos|#39);/g, (m) => XML_ENTITY_MAP[m] ?? m);
}

export function parseUiNodes(xml) {
  const nodes = [];
  const nodeRegex = /<node\b([^>]*?)\/?\s*>/g;
  let match;

  while ((match = nodeRegex.exec(xml)) !== null) {
    const attrs = match[1];
    const getAttr = (name) => {
      const attrRegex = new RegExp(`${name}="([^"]*)"`);
      const m = attrRegex.exec(attrs);
      return m ? unescapeXml(m[1]) : '';
    };

    const boundsRaw = getAttr('bounds');
    const boundsMatch = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(boundsRaw);
    if (!boundsMatch) continue;

    const x1 = Number(boundsMatch[1]);
    const y1 = Number(boundsMatch[2]);
    const x2 = Number(boundsMatch[3]);
    const y2 = Number(boundsMatch[4]);

    nodes.push({
      text: getAttr('text'),
      contentDesc: getAttr('content-desc'),
      resourceId: getAttr('resource-id'),
      className: getAttr('class'),
      clickable: getAttr('clickable') === 'true',
      bounds: {
        x1,
        y1,
        x2,
        y2,
        cx: Math.round((x1 + x2) / 2),
        cy: Math.round((y1 + y2) / 2),
      },
    });
  }

  return nodes;
}

export function findMatchingNode(nodes, query, options = {}) {
  const needle = String(query ?? '').trim().toLowerCase();
  if (!needle) return null;

  let bestNode = null;
  let bestScore = -1;

  for (const node of nodes) {
    if (options.clickableOnly && !node.clickable) continue;
    const textLower = node.text.trim().toLowerCase();
    const descLower = node.contentDesc.trim().toLowerCase();
    if (!textLower && !descLower) continue;

    const isExact = textLower === needle || descLower === needle;
    const isSub = !options.exact && (textLower.includes(needle) || descLower.includes(needle));
    if (!isExact && !isSub) continue;

    let score = isExact ? 100 : 10;
    if (node.clickable) score += 20;
    if (textLower === needle) score += 5;

    if (score > bestScore) {
      bestScore = score;
      bestNode = node;
    }
  }

  return bestNode;
}

function findAnyMatchingNode(nodes, queries, options = {}) {
  for (const q of queries) {
    const found = findMatchingNode(nodes, q, options);
    if (found) return found;
  }
  return null;
}

export function resolveAdbBinary(customPath) {
  const trimmed = typeof customPath === 'string' ? customPath.trim() : '';
  if (trimmed) return trimmed;
  if (process.env.ADB_PATH && process.env.ADB_PATH.trim()) {
    return process.env.ADB_PATH.trim();
  }
  if (fs.existsSync(DEFAULT_WINDOWS_ADB)) {
    return DEFAULT_WINDOWS_ADB;
  }
  return 'adb';
}

export async function runAdb(adbPath, args, options = {}) {
  const timeoutMs = options.timeoutMs ?? 12000;
  const encoding = options.encoding ?? 'utf8';
  const { stdout, stderr } = await execFileAsync(adbPath, args, {
    timeout: timeoutMs,
    maxBuffer: 15 * 1024 * 1024,
    encoding,
  });
  return { stdout, stderr };
}

export async function listDevices(adbPath) {
  const { stdout } = await runAdb(adbPath, ['devices', '-l'], { timeoutMs: 8000 });
  const lines = String(stdout)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('List of devices'));

  return lines
    .map((line) => {
      const parts = line.split(/\s+/);
      const serial = parts[0];
      const state = parts[1] ?? 'unknown';
      const modelToken = parts.find((p) => p.startsWith('model:'));
      const model = modelToken ? modelToken.replace('model:', '').replace(/_/g, ' ') : undefined;
      return { serial, state, model };
    })
    .filter((d) => Boolean(d.serial));
}

export async function dumpUiXml(adbPath, serial) {
  const cmd =
    'uiautomator dump /sdcard/budgeter_ui.xml >/dev/null 2>&1 && cat /sdcard/budgeter_ui.xml';
  let { stdout } = await runAdb(adbPath, ['-s', serial, 'exec-out', 'sh', '-c', cmd], {
    timeoutMs: 12000,
  });
  if (!String(stdout).includes('<node')) {
    await new Promise((r) => setTimeout(r, 250));
    ({ stdout } = await runAdb(adbPath, ['-s', serial, 'exec-out', 'sh', '-c', cmd], {
      timeoutMs: 12000,
    }));
  }
  return parseUiNodes(String(stdout));
}

export async function tapRepeat(adbPath, serial, x, y, count, delaySec = 0.42) {
  if (count <= 0) return;
  if (count === 1) {
    await tap(adbPath, serial, x, y);
    return;
  }
  const xi = Math.round(x);
  const yi = Math.round(y);
  const cmd = `i=0; while [ $i -lt ${count} ]; do input tap ${xi} ${yi}; i=$((i+1)); [ $i -lt ${count} ] && sleep ${delaySec}; done`;
  await runAdb(adbPath, ['-s', serial, 'shell', 'sh', '-c', cmd], {
    timeoutMs: Math.max(12000, count * 1500),
  });
}

export async function captureScreenshotBase64(adbPath, serial) {
  try {
    const { stdout } = await runAdb(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], {
      timeoutMs: 12000,
      encoding: 'buffer',
    });
    const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
    // PNG header check + non-trivial size
    if (buf.length < 256 || buf[0] !== 0x89 || buf[1] !== 0x50) {
      return null;
    }
    return buf.toString('base64');
  } catch {
    return null;
  }
}

export async function tap(adbPath, serial, x, y) {
  await runAdb(adbPath, ['-s', serial, 'shell', 'input', 'tap', String(x), String(y)]);
}

export async function swipe(adbPath, serial, x1, y1, x2, y2, durationMs = 260) {
  await runAdb(adbPath, [
    '-s',
    serial,
    'shell',
    'input',
    'swipe',
    String(x1),
    String(y1),
    String(x2),
    String(y2),
    String(durationMs),
  ]);
}

export async function keyEvent(adbPath, serial, keyCode) {
  await runAdb(adbPath, ['-s', serial, 'shell', 'input', 'keyevent', String(keyCode)]);
}

export async function inputText(adbPath, serial, text) {
  // Keep ASCII printable characters safe for Android `input text`
  const sanitized = String(text ?? '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/[\\'"`$&|;<>()*?!{}[\]]/g, '')
    .trim()
    .replace(/\s+/g, '%s');
  if (!sanitized) return;
  await runAdb(adbPath, ['-s', serial, 'shell', 'input', 'text', sanitized]);
}

export function extractVisibleLabels(nodes, max = 32) {
  const seen = new Set();
  const labels = [];
  for (const n of nodes) {
    const label = (n.text || n.contentDesc).trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
    if (labels.length >= max) break;
  }
  return labels;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const MONTH_PILL_REGEX =
  /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:\s*['’]?(\d{2,4}))?$/i;

function getScreenExtent(nodes) {
  let maxX = 1080;
  let maxY = 2400;
  for (const n of nodes) {
    if (n.bounds.x2 > maxX) maxX = n.bounds.x2;
    if (n.bounds.y2 > maxY) maxY = n.bounds.y2;
  }
  return { maxX, maxY };
}

/**
 * Extracts horizontal month pills (e.g. "Sep", "Oct", "Nov", "Dec 25") from the upper carousel band.
 */
export function extractMonthPills(nodes, screenMaxY) {
  const maxY = screenMaxY ?? getScreenExtent(nodes).maxY;
  const minY = maxY * 0.16;
  const bandMaxY = maxY * 0.38;

  const pills = [];
  for (const node of nodes) {
    if (node.bounds.cy < minY || node.bounds.cy > bandMaxY) continue;
    const raw = (node.text || node.contentDesc).trim();
    if (!raw) continue;
    const m = MONTH_PILL_REGEX.exec(raw);
    if (!m) continue;

    const monthIndex =
      MONTH_NAMES.findIndex((name) => name.toLowerCase() === m[1].toLowerCase()) + 1;
    if (monthIndex <= 0) continue;

    let yearHint = null;
    if (m[2]) {
      const yNum = Number(m[2]);
      yearHint = m[2].length === 2 ? 2000 + yNum : yNum;
    }

    pills.push({
      node,
      monthIndex,
      yearHint,
      label: raw,
    });
  }

  return pills.sort((a, b) => a.node.bounds.cx - b.node.bounds.cx);
}

function normalizeMoney(str) {
  return String(str ?? '')
    .replace(/[£$€,\s]/g, '')
    .replace(/^[+-]/, '');
}

/**
 * Finds the best transaction row node in the scrollable list by pairing merchant text
 * with the formatted GBP amount on the same horizontal band.
 */
export function findTransactionRowNode(
  nodes,
  merchant,
  sampleAmount,
  accountName = '',
  minY,
  screenMaxY,
) {
  const maxY = screenMaxY ?? getScreenExtent(nodes).maxY;
  const listMinY = minY ?? maxY * 0.30;
  const listMaxY = maxY * 0.90;

  const listNodes = nodes.filter(
    (n) => n.bounds.cy >= listMinY && n.bounds.cy <= listMaxY,
  );

  const merchantNeedle = String(merchant ?? '').trim().toLowerCase();
  const absAmt = Math.abs(Number(sampleAmount) || 0).toFixed(2);
  const accountNeedle = String(accountName ?? '').trim().toLowerCase();

  const merchantNodes = merchantNeedle
    ? listNodes.filter((n) => {
        const t = n.text.trim().toLowerCase();
        const d = n.contentDesc.trim().toLowerCase();
        return t.includes(merchantNeedle) || d.includes(merchantNeedle);
      })
    : [];

  const amountNodes = listNodes.filter((n) => {
    const t = normalizeMoney(n.text);
    const d = normalizeMoney(n.contentDesc);
    return t === absAmt || d === absAmt || t.endsWith(absAmt) || d.endsWith(absAmt);
  });

  // Best match: merchant node paired horizontally with matching amount node
  let bestPairNode = null;
  let bestPairScore = -1;

  for (const mNode of merchantNodes) {
    for (const aNode of amountNodes) {
      const dy = Math.abs(mNode.bounds.cy - aNode.bounds.cy);
      if (dy > 130) continue;

      let score = 200 - dy;
      const mExact =
        mNode.text.trim().toLowerCase() === merchantNeedle ||
        mNode.contentDesc.trim().toLowerCase() === merchantNeedle;
      if (mExact) score += 30;

      if (accountNeedle) {
        const hasAccountMatch = listNodes.some((n) => {
          const nDy = Math.abs(n.bounds.cy - mNode.bounds.cy);
          if (nDy > 140) return false;
          const t = (n.text || n.contentDesc).trim().toLowerCase();
          return Boolean(t) && (t.includes(accountNeedle) || accountNeedle.includes(t));
        });
        if (hasAccountMatch) score += 40;
      }

      if (score > bestPairScore) {
        bestPairScore = score;
        bestPairNode = mNode;
      }
    }
  }

  if (bestPairNode) return bestPairNode;

  // Fallback: if only one matching merchant node is visible on screen
  if (merchantNodes.length === 1 && (!sampleAmount || amountNodes.length === 0)) {
    return merchantNodes[0];
  }

  // Fallback: if amount is unique on screen (e.g. Snoop shortened the merchant name)
  if (amountNodes.length === 1 && merchantNodes.length === 0) {
    return amountNodes[0];
  }

  return null;
}

/**
 * Finds the centered active month pill index (closest to screen horizontal center).
 */
export function findActiveMonthPillIndex(pills, screenMaxX = 1080) {
  if (!Array.isArray(pills) || pills.length === 0) return -1;
  const centerX = screenMaxX * 0.5;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < pills.length; i++) {
    const dist = Math.abs(pills[i].node.bounds.cx - centerX);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Steps Snoop's horizontal month carousel by tapping the adjacent left/right month pill
 * (batched in a single ADB call, then verified with a UI dump).
 */
async function selectMonthInSnoop(adbPath, serial, sampleDate) {
  const targetYear = Number(sampleDate.slice(0, 4));
  const targetMonth = Number(sampleDate.slice(5, 7));
  const targetYM = targetYear * 12 + targetMonth;

  let nodes = await dumpUiXml(adbPath, serial);
  let { maxX, maxY } = getScreenExtent(nodes);
  let pills = extractMonthPills(nodes, maxY);

  if (pills.length === 0) {
    const navTarget = findAnyMatchingNode(nodes, [
      'All Transactions',
      'Transactions',
      'Activity',
      'Spending',
    ]);
    if (navTarget) {
      await tap(adbPath, serial, navTarget.bounds.cx, navTarget.bounds.cy);
      await sleep(750);
      nodes = await dumpUiXml(adbPath, serial);
      ({ maxX, maxY } = getScreenExtent(nodes));
      pills = extractMonthPills(nodes, maxY);
    }
  }

  if (pills.length === 0) {
    return {
      ok: false,
      stage: 'month',
      message: `Could not locate Snoop's month selector bar on screen for ${sampleDate.slice(0, 7)}. Open All Transactions in Snoop and retry.`,
      nodes,
    };
  }

  // Track inferred year across unlabeled month pills when stepping past Jan <-> Dec
  const initialActiveIdx = findActiveMonthPillIndex(pills, maxX);
  let inferredActiveYear =
    pills[initialActiveIdx]?.yearHint ?? new Date().getFullYear();
  let prevActiveMonth = pills[initialActiveIdx]?.monthIndex ?? targetMonth;

  for (let round = 0; round < 4; round++) {
    const activeIdx = findActiveMonthPillIndex(pills, maxX);
    const activePill = pills[activeIdx];
    if (!activePill) break;

    if (activePill.yearHint !== null) {
      inferredActiveYear = activePill.yearHint;
    } else if (round > 0) {
      // Detect Jan <-> Dec year wrap across rounds
      if (activePill.monthIndex > prevActiveMonth + 6) {
        inferredActiveYear -= 1;
      } else if (prevActiveMonth > activePill.monthIndex + 6) {
        inferredActiveYear += 1;
      }
    }
    prevActiveMonth = activePill.monthIndex;

    const currentActiveYM = inferredActiveYear * 12 + activePill.monthIndex;
    const deltaMonths = targetYM - currentActiveYM;

    if (deltaMonths === 0) {
      return { ok: true, nodes, monthLabel: activePill.label };
    }

    const barY = activePill.node.bounds.cy;
    const steps = Math.min(Math.abs(deltaMonths), 12);

    if (deltaMonths < 0) {
      // Older month: tap the pill 1 over to the left repeatedly
      const leftStepX =
        activeIdx > 0
          ? pills[activeIdx - 1].node.bounds.cx
          : Math.round(activePill.node.bounds.cx - maxX * 0.21);
      await tapRepeat(adbPath, serial, leftStepX, barY, steps, 0.42);
    } else {
      // Newer month: tap the pill 1 over to the right repeatedly
      const rightStepX =
        activeIdx < pills.length - 1
          ? pills[activeIdx + 1].node.bounds.cx
          : Math.round(activePill.node.bounds.cx + maxX * 0.21);
      await tapRepeat(adbPath, serial, rightStepX, barY, steps, 0.42);
    }

    await sleep(550);
    nodes = await dumpUiXml(adbPath, serial);
    ({ maxX, maxY } = getScreenExtent(nodes));
    pills = extractMonthPills(nodes, maxY);
    if (pills.length === 0) break;
  }

  return {
    ok: false,
    stage: 'month',
    message: `Could not reach month ${sampleDate.slice(0, 7)} in Snoop's month bar. Select it manually in the emulator and retry.`,
    nodes,
  };
}

/**
 * Navigates Snoop by selecting the target month and scrolling the transaction list,
 * then opens the matching row and category picker (or pauses for review).
 */
export async function prepareSnoopJob(adbPath, serial, job, mode = 'review') {
  let nodes;
  let monthLabel = job.sampleDate ? job.sampleDate.slice(0, 7) : '';

  // Step 1: Select the transaction's month pill
  if (job.sampleDate && /^\d{4}-\d{2}-\d{2}$/.test(job.sampleDate)) {
    const monthRes = await selectMonthInSnoop(adbPath, serial, job.sampleDate);
    nodes = monthRes.nodes;
    if (!monthRes.ok) {
      const screenshotBase64 = await captureScreenshotBase64(adbPath, serial);
      return {
        ok: false,
        stage: monthRes.stage,
        message: monthRes.message,
        targetNode: null,
        screenshotBase64,
        visibleLabels: extractVisibleLabels(nodes),
      };
    }
    monthLabel = monthRes.monthLabel || monthLabel;
  } else {
    nodes = await dumpUiXml(adbPath, serial);
  }

  // Step 2: Scroll vertically through the month's transaction list to find merchant + amount
  const { maxX, maxY } = getScreenExtent(nodes);
  const pills = extractMonthPills(nodes, maxY);
  const listMinY =
    pills.length > 0
      ? Math.max(...pills.map((p) => p.node.bounds.y2)) + 10
      : Math.round(maxY * 0.30);

  let rowNode = null;
  let prevLabelsSig = '';
  let sameScreenCount = 0;

  for (let scrollAttempt = 0; scrollAttempt < 18; scrollAttempt++) {
    rowNode = findTransactionRowNode(
      nodes,
      job.merchant,
      job.sampleAmount,
      job.accountName,
      listMinY,
      maxY,
    );
    if (rowNode) break;

    const sig = extractVisibleLabels(nodes, 20).join('|');
    if (sig === prevLabelsSig) {
      sameScreenCount += 1;
      if (sameScreenCount >= 2) break; // Reached bottom of list
    } else {
      sameScreenCount = 0;
    }
    prevLabelsSig = sig;

    await swipe(
      adbPath,
      serial,
      Math.round(maxX * 0.5),
      Math.round(maxY * 0.78),
      Math.round(maxX * 0.5),
      Math.round(maxY * 0.34),
      260,
    );
    await sleep(400);
    nodes = await dumpUiXml(adbPath, serial);
  }

  if (!rowNode) {
    const absAmt = Math.abs(Number(job.sampleAmount) || 0).toFixed(2);
    const screenshotBase64 = await captureScreenshotBase64(adbPath, serial);
    return {
      ok: false,
      stage: 'scroll',
      message: `Selected ${monthLabel || 'month'} and scrolled the list, but couldn't match "${job.merchant}" (£${absAmt}). Tap it in the emulator and press "Mark Done Manually".`,
      targetNode: null,
      screenshotBase64,
      visibleLabels: extractVisibleLabels(nodes),
    };
  }

  // Tap transaction row to open detail screen
  await tap(adbPath, serial, rowNode.bounds.cx, rowNode.bounds.cy);
  await sleep(700);
  nodes = await dumpUiXml(adbPath, serial);

  // In Guided mode, stop right on the transaction detail screen for the user
  if (mode === 'guided') {
    const screenshotBase64 = await captureScreenshotBase64(adbPath, serial);
    return {
      ok: true,
      stage: 'detail',
      message: `Opened "${job.merchant}" in Snoop. Pick "${job.toCategory}" in the emulator (or click Confirm below).`,
      targetNode: null,
      screenshotBase64,
      visibleLabels: extractVisibleLabels(nodes),
    };
  }

  // Step 3: Tap current category / Re-categorise control to open category picker
  const catButton =
    findAnyMatchingNode(nodes, [
      job.fromCategory,
      'Re-categorise',
      'Recategorise',
      'Category',
      'Change category',
    ]) ?? null;

  if (!catButton) {
    const screenshotBase64 = await captureScreenshotBase64(adbPath, serial);
    return {
      ok: false,
      stage: 'detail',
      message: `Opened transaction detail, but couldn't find category control ("${job.fromCategory}" or "Re-categorise").`,
      targetNode: null,
      screenshotBase64,
      visibleLabels: extractVisibleLabels(nodes),
    };
  }

  await tap(adbPath, serial, catButton.bounds.cx, catButton.bounds.cy);
  await sleep(600);
  nodes = await dumpUiXml(adbPath, serial);

  // Step 4: Locate target Snoop category (scroll down once if not immediately visible)
  let targetNode = findMatchingNode(nodes, job.toCategory, { exact: true }) ??
    findMatchingNode(nodes, job.toCategory);

  if (!targetNode) {
    const { maxX, maxY } = getScreenExtent(nodes);
    await swipe(
      adbPath,
      serial,
      Math.round(maxX / 2),
      Math.round(maxY * 0.72),
      Math.round(maxX / 2),
      Math.round(maxY * 0.32),
      280,
    );
    await sleep(650);
    nodes = await dumpUiXml(adbPath, serial);
    targetNode =
      findMatchingNode(nodes, job.toCategory, { exact: true }) ??
      findMatchingNode(nodes, job.toCategory);
  }

  const screenshotBase64 = await captureScreenshotBase64(adbPath, serial);

  if (!targetNode) {
    return {
      ok: false,
      stage: 'picker',
      message: `Opened category picker, but "${job.toCategory}" wasn't visible in the UI tree. Scroll & tap it in the emulator, then mark done.`,
      targetNode: null,
      screenshotBase64,
      visibleLabels: extractVisibleLabels(nodes),
    };
  }

  return {
    ok: true,
    stage: 'ready-to-confirm',
    message: `Ready to tap "${targetNode.text || targetNode.contentDesc}" (${job.scope === 'merchant-all' ? `Apply to all ${job.txIds.length} txns` : 'Single txn'}).`,
    targetNode,
    screenshotBase64,
    visibleLabels: extractVisibleLabels(nodes),
  };
}

/**
 * Confirms the target category in Snoop, handles Snoop's "All past & future" prompt,
 * and navigates back to the Transactions feed.
 */
export async function confirmSnoopJob(adbPath, serial, job, targetBounds) {
  let nodes = await dumpUiXml(adbPath, serial);

  let cx = targetBounds?.cx;
  let cy = targetBounds?.cy;

  if (typeof cx !== 'number' || typeof cy !== 'number') {
    let targetNode =
      findMatchingNode(nodes, job.toCategory, { exact: true }) ??
      findMatchingNode(nodes, job.toCategory);
    if (!targetNode) {
      const { maxX, maxY } = getScreenExtent(nodes);
      for (let attempt = 0; attempt < 2 && !targetNode; attempt++) {
        await swipe(
          adbPath,
          serial,
          Math.round(maxX / 2),
          Math.round(maxY * 0.72),
          Math.round(maxX / 2),
          Math.round(maxY * 0.3),
          280,
        );
        await sleep(600);
        nodes = await dumpUiXml(adbPath, serial);
        targetNode =
          findMatchingNode(nodes, job.toCategory, { exact: true }) ??
          findMatchingNode(nodes, job.toCategory);
      }
    }
    if (!targetNode) {
      const screenshotBase64 = await captureScreenshotBase64(adbPath, serial);
      return {
        ok: false,
        message: `Could not locate "${job.toCategory}" on screen to confirm.`,
        screenshotBase64,
        visibleLabels: extractVisibleLabels(nodes),
      };
    }
    cx = targetNode.bounds.cx;
    cy = targetNode.bounds.cy;
  }

  await tap(adbPath, serial, cx, cy);
  await sleep(950);
  nodes = await dumpUiXml(adbPath, serial);

  // Check for Snoop's "Apply to all past and future transactions" prompt
  let dialogChoice = 'none';
  if (job.scope === 'merchant-all') {
    const allBtn = findAnyMatchingNode(nodes, [
      'all past and future',
      'all transactions',
      'apply to all',
      'past and future',
      'yes, update all',
      'yes',
    ]);
    if (allBtn) {
      await tap(adbPath, serial, allBtn.bounds.cx, allBtn.bounds.cy);
      dialogChoice = allBtn.text || allBtn.contentDesc || 'all';
      await sleep(800);
    }
  } else {
    const singleBtn = findAnyMatchingNode(nodes, [
      'just this one',
      'just this transaction',
      'only this',
      'this transaction only',
      'no, just this',
    ]);
    if (singleBtn) {
      await tap(adbPath, serial, singleBtn.bounds.cx, singleBtn.bounds.cy);
      dialogChoice = singleBtn.text || singleBtn.contentDesc || 'single';
      await sleep(800);
    }
  }

  // Navigate back from detail view to Transactions list cleanly
  await keyEvent(adbPath, serial, 'KEYCODE_BACK');
  await sleep(650);
  const screenshotBase64 = await captureScreenshotBase64(adbPath, serial);

  return {
    ok: true,
    message:
      dialogChoice !== 'none'
        ? `Applied "${job.toCategory}" and selected "${dialogChoice}".`
        : `Applied "${job.toCategory}" to ${job.merchant}.`,
    screenshotBase64,
  };
}
