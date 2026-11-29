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
  await runAdb(
    adbPath,
    ['-s', serial, 'shell', 'uiautomator', 'dump', '/sdcard/budgeter_ui.xml'],
    { timeoutMs: 12000 },
  );
  const { stdout } = await runAdb(
    adbPath,
    ['-s', serial, 'exec-out', 'cat', '/sdcard/budgeter_ui.xml'],
    { timeoutMs: 12000 },
  );
  return parseUiNodes(String(stdout));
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
 * Navigates Snoop to the target transaction & opens the category picker (or stops for review).
 */
export async function prepareSnoopJob(adbPath, serial, job, mode = 'review') {
  let nodes = await dumpUiXml(adbPath, serial);

  // Step 1: Locate Search input / button (or switch to Transactions tab first)
  let searchNode =
    nodes.find(
      (n) =>
        n.className?.includes('EditText') ||
        /search/i.test(n.resourceId) ||
        /search/i.test(n.text) ||
        /search/i.test(n.contentDesc),
    ) ?? null;

  if (!searchNode) {
    const txTab = findAnyMatchingNode(nodes, ['Transactions', 'Activity', 'Spending']);
    if (txTab) {
      await tap(adbPath, serial, txTab.bounds.cx, txTab.bounds.cy);
      await sleep(900);
      nodes = await dumpUiXml(adbPath, serial);
      searchNode =
        nodes.find(
          (n) =>
            n.className?.includes('EditText') ||
            /search/i.test(n.resourceId) ||
            /search/i.test(n.text) ||
            /search/i.test(n.contentDesc),
        ) ?? null;
    }
  }

  if (searchNode) {
    await tap(adbPath, serial, searchNode.bounds.cx, searchNode.bounds.cy);
    await sleep(500);
    // Clear existing search text if a clear button exists, or select-all + delete
    const nodesAfterFocus = await dumpUiXml(adbPath, serial);
    const clearBtn = findAnyMatchingNode(nodesAfterFocus, ['Clear', 'clear_button', 'close']);
    if (clearBtn) {
      await tap(adbPath, serial, clearBtn.bounds.cx, clearBtn.bounds.cy);
      await sleep(250);
    } else {
      await keyEvent(adbPath, serial, 'KEYCODE_MOVE_END');
      for (let i = 0; i < 6; i++) {
        await keyEvent(adbPath, serial, 'KEYCODE_DEL');
      }
    }

    const queryText = job.merchant.slice(0, 24);
    await inputText(adbPath, serial, queryText);
    await keyEvent(adbPath, serial, 'KEYCODE_ENTER');
    await sleep(1200);
    nodes = await dumpUiXml(adbPath, serial);
  }

  // Step 2: Find matching transaction row by merchant or formatted GBP amount
  const absAmt = Math.abs(Number(job.sampleAmount) || 0).toFixed(2);
  let rowNode =
    findMatchingNode(nodes, job.merchant, { clickableOnly: false }) ??
    findMatchingNode(nodes, absAmt, { clickableOnly: false });

  if (!rowNode) {
    const screenshotBase64 = await captureScreenshotBase64(adbPath, serial);
    return {
      ok: false,
      stage: 'search',
      message: `Searched "${job.merchant}", but couldn't match a transaction row automatically. You can tap the row in the emulator and press "Mark Done Manually".`,
      targetNode: null,
      screenshotBase64,
      visibleLabels: extractVisibleLabels(nodes),
    };
  }

  // Tap transaction row to open detail screen
  await tap(adbPath, serial, rowNode.bounds.cx, rowNode.bounds.cy);
  await sleep(950);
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
  await sleep(850);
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
