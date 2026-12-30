import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const SNOOP_PACKAGE = 'app.snoop';

function detectWslWindowsPath(relativeSubpath) {
  const usersRoot = '/mnt/c/Users';
  const ignored = new Set(['Public', 'Default', 'Default User', 'All Users']);
  try {
    if (!fs.existsSync(usersRoot)) return '';
    const candidates = [];
    for (const name of [process.env.WINDOWS_USER, process.env.USER]) {
      if (name && !ignored.has(name) && !candidates.includes(name)) {
        candidates.push(name);
      }
    }
    for (const entry of fs.readdirSync(usersRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && !ignored.has(entry.name) && !candidates.includes(entry.name)) {
        candidates.push(entry.name);
      }
    }
    for (const user of candidates) {
      const candidate = path.join(usersRoot, user, relativeSubpath);
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch {
    // ignore filesystem errors on non-WSL hosts
  }
  return '';
}

export const DEFAULT_WINDOWS_ADB = detectWslWindowsPath(
  'AppData/Local/Android/Sdk/platform-tools/adb.exe',
);

export const DEFAULT_WINDOWS_EMULATOR = detectWslWindowsPath(
  'AppData/Local/Android/Sdk/emulator/emulator.exe',
);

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
    const boundsMatch = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(boundsRaw);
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
  if (DEFAULT_WINDOWS_ADB && fs.existsSync(DEFAULT_WINDOWS_ADB)) {
    return DEFAULT_WINDOWS_ADB;
  }
  return 'adb';
}

export function resolveEmulatorBinary(customAdbPath) {
  if (process.env.ANDROID_EMULATOR_PATH && process.env.ANDROID_EMULATOR_PATH.trim()) {
    return process.env.ANDROID_EMULATOR_PATH.trim();
  }
  const adbRef =
    (typeof customAdbPath === 'string' && customAdbPath.trim()) ||
    (process.env.ADB_PATH && process.env.ADB_PATH.trim()) ||
    DEFAULT_WINDOWS_ADB;

  // Derive sibling emulator/emulator.exe from .../platform-tools/adb.exe
  const platformToolsDir = path.dirname(adbRef);
  if (path.basename(platformToolsDir).toLowerCase() === 'platform-tools') {
    const sdkRoot = path.dirname(platformToolsDir);
    const exeName = adbRef.toLowerCase().endsWith('.exe') ? 'emulator.exe' : 'emulator';
    const sibling = path.join(sdkRoot, 'emulator', exeName);
    if (fs.existsSync(sibling)) return sibling;
  }

  if (DEFAULT_WINDOWS_EMULATOR && fs.existsSync(DEFAULT_WINDOWS_EMULATOR)) {
    return DEFAULT_WINDOWS_EMULATOR;
  }
  return 'emulator';
}

function resolveAvdDirectory(customAdbPath) {
  const ref =
    (typeof customAdbPath === 'string' && customAdbPath.trim()) || DEFAULT_WINDOWS_ADB;
  const winUserMatch = /^(\/mnt\/[a-zA-Z]\/Users\/[^/]+)/.exec(ref);
  if (winUserMatch) {
    const candidate = path.join(winUserMatch[1], '.android', 'avd');
    if (fs.existsSync(candidate)) return candidate;
  }
  const defaultWinAvd = detectWslWindowsPath('.android/avd');
  if (defaultWinAvd) return defaultWinAvd;
  if (process.env.HOME) {
    const linuxAvd = path.join(process.env.HOME, '.android', 'avd');
    if (fs.existsSync(linuxAvd)) return linuxAvd;
  }
  return null;
}

export async function listAvds(customAdbPath) {
  const avdDir = resolveAvdDirectory(customAdbPath);
  if (avdDir) {
    try {
      const entries = fs.readdirSync(avdDir);
      const names = entries
        .filter((f) => f.endsWith('.ini'))
        .map((f) => f.replace(/\.ini$/i, ''))
        .sort();
      if (names.length > 0) return names;
    } catch {
      // fall through to emulator -list-avds
    }
  }

  try {
    const emuBin = resolveEmulatorBinary(customAdbPath);
    const { stdout } = await execFileAsync(emuBin, ['-list-avds'], { timeout: 8000 });
    return String(stdout)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

let bootInFlight = null;

export function isEmulatorBooting() {
  return bootInFlight !== null;
}

export async function isDeviceBootCompleted(adbPath, serial) {
  try {
    const { stdout } = await runAdb(
      adbPath,
      ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'],
      { timeoutMs: 5000 },
    );
    return String(stdout).trim() === '1';
  } catch {
    return false;
  }
}

/**
 * Ensures an Android emulator is running and fully booted (spawning it detached if needed).
 */
export async function ensureEmulatorRunning(adbPath, options = {}) {
  const targetSerial = options.serial?.trim() || 'emulator-5554';
  const waitTimeoutMs = options.waitTimeoutMs ?? 120000;

  const findReadyDevice = async () => {
    const devs = await listDevices(adbPath);
    const onlineDevs = devs.filter((d) => d.state === 'device');
    const preferred =
      onlineDevs.find((d) => d.serial === targetSerial) ?? onlineDevs[0] ?? null;
    if (preferred && (await isDeviceBootCompleted(adbPath, preferred.serial))) {
      return { ready: preferred, anyBooting: false };
    }
    const anyBooting = devs.some((d) => d.serial.startsWith('emulator-'));
    return { ready: null, anyBooting };
  };

  try {
    const check = await findReadyDevice();
    if (check.ready) {
      return {
        ok: true,
        serial: check.ready.serial,
        started: false,
        avdName: options.avdName ?? '',
      };
    }

    if (bootInFlight) {
      return await bootInFlight.promise;
    }

    const avdName =
      options.avdName?.trim() ||
      process.env.ANDROID_AVD?.trim() ||
      (await listAvds(adbPath))[0] ||
      '';

    if (!check.anyBooting && !avdName) {
      return {
        ok: false,
        serial: targetSerial,
        started: false,
        avdName: '',
        error: 'No Android Virtual Device (AVD) found to start.',
      };
    }

    const bootPromise = (async () => {
      let started = false;
      if (!check.anyBooting) {
        const emuBin = resolveEmulatorBinary(adbPath);
        const child = spawn(emuBin, ['-avd', avdName], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
        started = true;
      }

      const deadline = Date.now() + waitTimeoutMs;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 2500));
        try {
          const poll = await findReadyDevice();
          if (poll.ready) {
            await new Promise((r) => setTimeout(r, 2000));
            return {
              ok: true,
              serial: poll.ready.serial,
              started,
              avdName,
            };
          }
        } catch {
          // adb daemon may still be initializing
        }
      }

      return {
        ok: false,
        serial: targetSerial,
        started,
        avdName,
        error: `Timed out after ${Math.round(waitTimeoutMs / 1000)}s waiting for emulator "${avdName || targetSerial}" to boot.`,
      };
    })();

    bootInFlight = { promise: bootPromise, avdName };
    try {
      return await bootPromise;
    } finally {
      bootInFlight = null;
    }
  } catch (err) {
    return {
      ok: false,
      serial: targetSerial,
      started: false,
      avdName: options.avdName ?? '',
      error: err instanceof Error ? err.message : 'Failed to start Android emulator',
    };
  }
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

const FAST_UI_DUMP_DEX = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'fast-ui-dump.dex',
);
const FAST_UI_DUMP_REMOTE = '/data/local/tmp/fast-ui-dump.dex';
const FAST_UI_DUMP_PORT = 17389;
const FAST_UI_DUMP_URL = `http://127.0.0.1:${FAST_UI_DUMP_PORT}`;
const pushedFastDumpSerials = new Set();
const forwardedFastDumpSerials = new Set();
let serverStartPromise = null;

function toAdbHostPath(adbPath, posixPath) {
  if (!String(adbPath).toLowerCase().endsWith('.exe')) return posixPath;
  const m = /^\/mnt\/([a-zA-Z])\/(.*)$/.exec(posixPath);
  if (!m) return posixPath;
  return `${m[1].toUpperCase()}:\\${m[2].replace(/\//g, '\\')}`;
}

async function ensureFastUiDumpDex(adbPath, serial) {
  if (!fs.existsSync(FAST_UI_DUMP_DEX)) return false;
  if (pushedFastDumpSerials.has(serial)) return true;
  await runAdb(
    adbPath,
    ['-s', serial, 'push', toAdbHostPath(adbPath, FAST_UI_DUMP_DEX), FAST_UI_DUMP_REMOTE],
    { timeoutMs: 10000 },
  );
  pushedFastDumpSerials.add(serial);
  return true;
}

async function pingFastUiDumpServer(timeoutMs = 450) {
  try {
    const res = await fetch(`${FAST_UI_DUMP_URL}/ping`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return false;
    const txt = (await res.text()).trim();
    return txt === 'PONG';
  } catch {
    return false;
  }
}

async function ensureFastUiDumpServer(adbPath, serial) {
  if (await pingFastUiDumpServer(400)) {
    return true;
  }
  if (serverStartPromise) {
    return serverStartPromise;
  }

  serverStartPromise = (async () => {
    try {
      const hasDex = await ensureFastUiDumpDex(adbPath, serial);
      if (!hasDex) return false;

      if (!forwardedFastDumpSerials.has(serial)) {
        await runAdb(
          adbPath,
          ['-s', serial, 'forward', `tcp:${FAST_UI_DUMP_PORT}`, `tcp:${FAST_UI_DUMP_PORT}`],
          { timeoutMs: 6000 },
        );
        forwardedFastDumpSerials.add(serial);
      }

      if (await pingFastUiDumpServer(350)) {
        return true;
      }

      const cmd = `CLASSPATH=/system/framework/android.test.runner.jar:/system/framework/uiautomator.jar:${FAST_UI_DUMP_REMOTE} app_process /system/bin FastUiDump --server ${FAST_UI_DUMP_PORT}`;
      const child = spawn(adbPath, ['-s', serial, 'exec-out', 'sh', '-c', cmd], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();

      for (let i = 0; i < 20; i++) {
        await sleep(250);
        if (await pingFastUiDumpServer(450)) {
          return true;
        }
      }
      return false;
    } catch {
      forwardedFastDumpSerials.delete(serial);
      return false;
    } finally {
      serverStartPromise = null;
    }
  })();

  return serverStartPromise;
}

export async function closeFastDumpDaemon() {
  try {
    await fetch(`${FAST_UI_DUMP_URL}/quit`, {
      signal: AbortSignal.timeout(800),
    });
  } catch {
    // ignore if already stopped
  }
}

process.once('exit', () => {
  fetch(`${FAST_UI_DUMP_URL}/quit`).catch(() => {});
});

export async function dumpUiXml(adbPath, serial) {
  try {
    if (await ensureFastUiDumpServer(adbPath, serial)) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(`${FAST_UI_DUMP_URL}/dump`, {
            signal: AbortSignal.timeout(8000),
          });
          if (res.ok) {
            const raw = await res.text();
            if (raw.includes('<node')) {
              return parseUiNodes(raw);
            }
          }
        } catch {
          forwardedFastDumpSerials.delete(serial);
        }
        if (attempt === 0) await sleep(200);
      }
    }
  } catch {
    forwardedFastDumpSerials.delete(serial);
  }

  try {
    if (await ensureFastUiDumpDex(adbPath, serial)) {
      const fastCmd =
        'CLASSPATH=/system/framework/android.test.runner.jar:/system/framework/uiautomator.jar:/data/local/tmp/fast-ui-dump.dex app_process /system/bin FastUiDump';
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const { stdout } = await runAdb(adbPath, ['-s', serial, 'exec-out', 'sh', '-c', fastCmd], {
            timeoutMs: 18000,
          });
          const raw = String(stdout ?? '');
          if (raw.includes('<node')) {
            return parseUiNodes(raw);
          }
        } catch {
          // retry after short backoff
        }
        if (attempt < 2) await sleep(700);
      }
    }
  } catch {
    pushedFastDumpSerials.delete(serial);
  }

  const cmd =
    'rm -f /sdcard/budgeter_ui.xml && uiautomator dump /sdcard/budgeter_ui.xml >/dev/null 2>&1 && [ -s /sdcard/budgeter_ui.xml ] && cat /sdcard/budgeter_ui.xml';

  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { stdout } = await runAdb(adbPath, ['-s', serial, 'exec-out', 'sh', '-c', cmd], {
        timeoutMs: 25000,
      });
      const raw = String(stdout ?? '');
      if (raw.includes('<node')) {
        return parseUiNodes(raw);
      }
      lastError = new Error('uiautomator dump returned empty XML tree.');
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
    if (attempt < 2) {
      await sleep(600);
    }
  }

  throw lastError ?? new Error('uiautomator dump failed after 3 attempts.');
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

function isBottomNavNode(node, maxY) {
  if (node.bounds.cy >= maxY * 0.88) return true;
  if (node.resourceId.includes('nav_graph') || node.resourceId.includes('navigation_bar')) {
    return true;
  }
  return false;
}

export async function getForegroundPackage(adbPath, serial) {
  try {
    const { stdout } = await runAdb(
      adbPath,
      ['-s', serial, 'shell', 'dumpsys', 'activity', 'activities'],
      { timeoutMs: 8000 },
    );
    const lines = String(stdout).split(/\r?\n/);
    for (const line of lines) {
      if (!/(mResumedActivity|topResumedActivity|ResumedActivity)/.test(line)) continue;
      if (line.includes(SNOOP_PACKAGE)) return SNOOP_PACKAGE;
      const m = /([a-zA-Z0-9_.]+)\/[^\s}]+/.exec(line);
      if (m) return m[1];
    }
    return '';
  } catch {
    return '';
  }
}

export function isPinScreen(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return false;
  const hasBottomNav = nodes.some(
    (n) =>
      n.resourceId.includes('home_nav_graph') ||
      n.resourceId.includes('spend_analysis_nav_graph') ||
      n.resourceId.includes('navigation_bar_item'),
  );
  if (hasBottomNav) return false;

  const digitSet = new Set();
  let hasPinPrompt = false;
  for (const n of nodes) {
    const label = (n.text || n.contentDesc).trim();
    if (/^[0-9]$/.test(label)) digitSet.add(label);
    if (
      n.resourceId === 'pin_dot_view' ||
      n.resourceId === 'app.snoop:id/pin_dot_view' ||
      /enter.*pin|passcode|5-digit|five digit|forgotten your pin|unlock\s*snoop/i.test(label)
    ) {
      hasPinPrompt = true;
    }
  }
  return digitSet.size >= 9 || hasPinPrompt;
}

export function findDismissibleOverlayButton(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return null;

  if (isPinScreen(nodes)) return null;
  if (isAllTransactionsScreen(nodes)) return null;
  if (isTransactionSearchScreen(nodes)) return null;

  const isDetailView = nodes.some(
    (n) =>
      n.resourceId === 'app.snoop:id/back_arrow' ||
      n.resourceId === 'app.snoop:id/category_card' ||
      n.resourceId === 'app.snoop:id/pending_transaction_title',
  );
  if (isDetailView) return null;

  const hasSheetOrDialog = nodes.some((n) =>
    /choose a category|recategorise transactions|are you sure you want to recategorise/i.test(
      n.text || n.contentDesc,
    ),
  );
  if (hasSheetOrDialog) return null;

  const { maxX, maxY } = getScreenExtent(nodes);
  const contentNodes = nodes.filter((n) => !isBottomNavNode(n, maxY));

  // Unambiguous promo/interstitial labels can appear in modal cards floating over Home
  // while Home's bottom navigation bar remains visible behind the scrim.
  const modalBtn = findAnyMatchingNode(
    contentNodes,
    ['Skip', 'Not now', 'Maybe later', 'No thanks', 'Dismiss'],
    { exact: true },
  );
  if (modalBtn) {
    return resolveClickableParent(nodes, modalBtn, maxX * 0.9);
  }

  const hasBottomNav = nodes.some(
    (n) =>
      n.resourceId.includes('home_nav_graph') ||
      n.resourceId.includes('spend_analysis_nav_graph') ||
      n.resourceId.includes('navigation_bar_item'),
  );
  if (hasBottomNav) return null;
  if (extractMonthPills(nodes, maxY).length > 0) return null;

  const genericBtn = findAnyMatchingNode(contentNodes, ['Close', 'Got it'], { exact: true });
  return genericBtn ? resolveClickableParent(nodes, genericBtn, maxX * 0.9) : null;
}

async function dismissSnoopOverlays(adbPath, serial, initialNodes, maxAttempts = 3) {
  let nodes = initialNodes;
  for (let i = 0; i < maxAttempts; i++) {
    const btn = findDismissibleOverlayButton(nodes);
    if (!btn) break;
    await tap(adbPath, serial, btn.bounds.cx, btn.bounds.cy);
    await sleep(800);
    nodes = await dumpUiXml(adbPath, serial);
  }
  return nodes;
}

export function isSnoopSessionErrorScreen(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return false;
  return nodes.some((n) =>
    /sorry,\s*i\s*couldn't\s*load\s*this\s*screen|sorry,\s*i\s*can't\s*do\s*this/i.test(
      n.text || n.contentDesc,
    ),
  );
}

/**
 * Force-stops and relaunches Snoop to recover from stale QuickBoot / expired sessions,
 * unlocking with the configured `.env.local` PIN.
 */
export async function restartSnoopSession(adbPath, serial, pin = '', options = {}) {
  const cleanPin = String(pin ?? '').replace(/\D/g, '');
  if (cleanPin.length < 4) {
    return {
      ok: false,
      stage: 'locked',
      message: 'Cannot auto-restart Snoop without SNOOP_PIN in .env.local.',
      serial,
      nodes: [],
      screenshotBase64: null,
    };
  }

  try {
    await runAdb(adbPath, ['-s', serial, 'shell', 'am', 'force-stop', SNOOP_PACKAGE], {
      timeoutMs: 8000,
    });
  } catch {
    // continue to relaunch attempt
  }
  await sleep(900);

  return launchSnoop(adbPath, serial, cleanPin, {
    ...options,
    autoStartEmulator: false,
  });
}

export async function unlockSnoopWithPin(adbPath, serial, pin, nodes) {
  const digits = String(pin ?? '').replace(/\D/g, '');
  if (!digits) return nodes;

  const digitCoords = new Map();
  for (const n of nodes) {
    const label = (n.text || n.contentDesc).trim();
    if (/^[0-9]$/.test(label)) {
      const existing = digitCoords.get(label);
      if (!existing || n.clickable) {
        digitCoords.set(label, n.bounds);
      }
    }
  }

  const allMapped = [...digits].every((d) => digitCoords.has(d));
  if (allMapped) {
    const cmds = [...digits].map((d) => {
      const b = digitCoords.get(d);
      return `input tap ${Math.round(b.cx)} ${Math.round(b.cy)}`;
    });
    await runAdb(adbPath, ['-s', serial, 'shell', 'sh', '-c', cmds.join('; sleep 0.18; ')], {
      timeoutMs: 10000,
    });
  } else {
    // Focus Snoop's Compose PIN input (pin_dot_view) before sending numeric keyevents
    const pinField =
      nodes.find((n) => n.resourceId === 'pin_dot_view' || n.resourceId === 'app.snoop:id/pin_dot_view') ??
      nodes.find((n) => /passcode|pin/i.test(n.contentDesc)) ??
      null;
    const cmds = [];
    if (pinField) {
      cmds.push(`input tap ${Math.round(pinField.bounds.cx)} ${Math.round(pinField.bounds.cy)}`);
      cmds.push('sleep 0.25');
    }
    for (let i = 0; i < digits.length; i++) {
      cmds.push(`input keyevent KEYCODE_${digits[i]}`);
      if (i < digits.length - 1) cmds.push('sleep 0.16');
    }
    await runAdb(adbPath, ['-s', serial, 'shell', 'sh', '-c', cmds.join('; ')], {
      timeoutMs: 12000,
    });
  }

  const afterPin = await waitForCondition(
    adbPath,
    serial,
    (list) => !isPinScreen(list) && list.length > 5,
    { initialMs: 1400, intervalMs: 450, maxAttempts: 8 },
  );
  return afterPin.nodes;
}

/**
 * Ensures the emulator is running (by default), Snoop is open in the foreground,
 * and Snoop is unlocked (using the session PIN if needed).
 */
export async function launchSnoop(adbPath, serial, pin = '', options = {}) {
  let activeSerial = serial || 'emulator-5554';
  let emulatorStarted = false;

  if (options.autoStartEmulator !== false) {
    const bootRes = await ensureEmulatorRunning(adbPath, {
      serial: activeSerial,
      avdName: options.avdName,
    });
    if (!bootRes.ok) {
      return {
        ok: false,
        stage: 'emulator',
        message: bootRes.error || 'Android emulator is not running.',
        serial: bootRes.serial || activeSerial,
        emulatorStarted: bootRes.started,
        nodes: [],
        screenshotBase64: null,
      };
    }
    activeSerial = bootRes.serial || activeSerial;
    emulatorStarted = bootRes.started;
  }

  const fg = await getForegroundPackage(adbPath, activeSerial);
  if (fg !== SNOOP_PACKAGE) {
    let component = '';
    try {
      const { stdout } = await runAdb(
        adbPath,
        ['-s', activeSerial, 'shell', 'cmd', 'package', 'resolve-activity', '--brief', SNOOP_PACKAGE],
        { timeoutMs: 8000 },
      );
      component =
        String(stdout)
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find((l) => l.includes('/')) ?? '';
    } catch {
      component = '';
    }

    if (component) {
      await runAdb(adbPath, ['-s', activeSerial, 'shell', 'am', 'start', '-n', component], {
        timeoutMs: 10000,
      });
    } else {
      await runAdb(
        adbPath,
        [
          '-s',
          activeSerial,
          'shell',
          'am',
          'start',
          '-a',
          'android.intent.action.MAIN',
          '-c',
          'android.intent.category.LAUNCHER',
          '-p',
          SNOOP_PACKAGE,
        ],
        { timeoutMs: 10000 },
      );
    }
    await sleep(2400);
  }

  const readyScreen = await waitForCondition(
    adbPath,
    activeSerial,
    (list) => {
      if (isPinScreen(list)) return true;
      if (findDismissibleOverlayButton(list)) return true;
      if (isAllTransactionsScreen(list) || isTransactionSearchScreen(list)) return true;
      if (list.some((n) => n.resourceId.includes('home_nav_graph'))) return true;
      return false;
    },
    { initialMs: 600, intervalMs: 500, maxAttempts: 12 },
  );
  let nodes = readyScreen.nodes;
  if (isPinScreen(nodes)) {
    const cleanPin = String(pin ?? '').replace(/\D/g, '');
    if (cleanPin.length >= 4) {
      nodes = await unlockSnoopWithPin(adbPath, activeSerial, cleanPin, nodes);
    }
    if (isPinScreen(nodes)) {
      const screenshotBase64 = await captureScreenshotBase64(adbPath, activeSerial);
      return {
        ok: false,
        stage: 'locked',
        message:
          cleanPin.length >= 4
            ? 'Snoop is still on the PIN screen. Verify SNOOP_PIN in .env.local or unlock manually in the emulator.'
            : 'Snoop is on the PIN screen. Add SNOOP_PIN to .env.local (and restart npm run dev) or unlock Snoop manually in the emulator, then retry.',
        serial: activeSerial,
        emulatorStarted,
        nodes,
        screenshotBase64,
      };
    }
  }

  nodes = await dismissSnoopOverlays(adbPath, activeSerial, nodes);

  const screenshotBase64 = await captureScreenshotBase64(adbPath, activeSerial);
  return {
    ok: true,
    stage: 'open',
    message: emulatorStarted
      ? `Started emulator (${activeSerial}); Snoop is open and unlocked.`
      : 'Snoop is open and unlocked.',
    serial: activeSerial,
    emulatorStarted,
    nodes,
    screenshotBase64,
  };
}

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
  if (Array.isArray(nodes) && nodes.length > 0) {
    const first = nodes[0].bounds;
    if (first.x1 === 0 && first.y1 === 0 && first.x2 >= 720 && first.y2 >= 1200 && first.y2 <= 3200) {
      return { maxX: first.x2, maxY: first.y2 };
    }
    const rootFrame = nodes.find(
      (n) =>
        (n.className.includes('FrameLayout') || n.resourceId === 'app.snoop:id/design_bottom_sheet') &&
        n.bounds.x1 === 0 &&
        n.bounds.x2 >= 720 &&
        n.bounds.y2 >= 1200 &&
        n.bounds.y2 <= 3200,
    );
    if (rootFrame) {
      return { maxX: rootFrame.bounds.x2, maxY: rootFrame.bounds.y2 };
    }
  }

  let maxX = 1080;
  let maxY = 2400;
  for (const n of nodes) {
    if (n.bounds.x2 >= 720 && n.bounds.x2 <= 2000 && n.bounds.x2 > maxX) maxX = n.bounds.x2;
    if (n.bounds.y2 >= 1200 && n.bounds.y2 <= 3200 && n.bounds.y2 > maxY) maxY = n.bounds.y2;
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

  const pickerNodes = nodes.filter((n) => n.resourceId === 'app.snoop:id/item_picker_list_item');
  const candidates =
    pickerNodes.length > 0
      ? pickerNodes
      : nodes.filter((n) => n.bounds.cy >= minY && n.bounds.cy <= bandMaxY);

  const pills = [];
  for (const node of candidates) {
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
    (n) =>
      n.bounds.cy >= listMinY &&
      n.bounds.cy <= listMaxY &&
      !n.className.includes('EditText') &&
      !n.resourceId.includes('search_field'),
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

  // Fallback: only when no numeric amount was provided, or other GBP amounts exist on screen
  const hasAnyMoneyOnScreen = listNodes.some((n) => /[£$€]\s*\d/.test(n.text || n.contentDesc));
  if (
    merchantNodes.length === 1 &&
    (!sampleAmount || (amountNodes.length === 0 && hasAnyMoneyOnScreen))
  ) {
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

export function extractVisibleDayNumbers(nodes) {
  if (!Array.isArray(nodes)) return [];
  const days = [];
  for (const n of nodes) {
    if (n.resourceId !== 'app.snoop:id/item_header_transaction_date') continue;
    const label = (n.text || n.contentDesc).trim();
    const m = /^\w+\s+(\d{1,2})\s+\w+/.exec(label);
    if (!m) continue;
    const d = Number(m[1]);
    if (d >= 1 && d <= 31) days.push(d);
  }
  return days;
}

export function buildSnoopSearchQuery(merchant) {
  const raw = String(merchant ?? '').trim();
  if (!raw) return '';
  let cleaned = raw.replace(/\([^)]*\)/g, ' ').trim();
  if (!cleaned) {
    cleaned = raw.replace(/[()]+/g, ' ').trim();
  }
  cleaned = cleaned
    .replace(/^(?:sp\s+|dojo\s*\*+\s*|zettle\s*\*+\s*|crv\s*\*+\s*|sumup\s*\*+\s*|sq\s*\*+\s*|paypal\s*\*+\s*)+/i, '')
    .replace(/[\\'"`$;&|<>()*?!{}[\]/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = cleaned.split(' ').filter(Boolean);
  let out = '';
  for (const w of words.slice(0, 4)) {
    const candidate = out ? `${out} ${w}` : w;
    if (candidate.length > 26 && out) break;
    out = candidate;
  }
  return out.slice(0, 26).trim();
}

function resolveClickableParent(nodes, match, maxWidth) {
  if (!match || match.clickable) return match;
  const enclosing = nodes.find(
    (n) =>
      n.clickable &&
      n.bounds.x1 <= match.bounds.cx &&
      match.bounds.cx <= n.bounds.x2 &&
      n.bounds.y1 <= match.bounds.cy &&
      match.bounds.cy <= n.bounds.y2 &&
      n.bounds.x2 - n.bounds.x1 <= maxWidth,
  );
  if (!enclosing) return match;
  return {
    ...enclosing,
    text: match.text || enclosing.text,
    contentDesc: match.contentDesc || enclosing.contentDesc,
  };
}

export function findRecategoriseScopeButton(nodes, scope) {
  if (!Array.isArray(nodes) || nodes.length === 0) return null;
  const { maxX, maxY } = getScreenExtent(nodes);
  const sheetNodes = nodes.filter((n) => n.bounds.cy >= maxY * 0.50);

  let match = null;
  if (scope === 'merchant-all') {
    match =
      sheetNodes.find((n) =>
        /^all\s+(?:\d+\s+)?transactions?$/i.test((n.text || n.contentDesc).trim()),
      ) ??
      findAnyMatchingNode(sheetNodes, [
        'all transactions',
        'all past and future',
        'apply to all',
        'past and future',
        'yes, update all',
        'yes',
      ]);
  } else {
    match =
      sheetNodes.find((n) =>
        /^just\s+this\s+one(?:\s+transaction)?$/i.test((n.text || n.contentDesc).trim()),
      ) ??
      findAnyMatchingNode(sheetNodes, [
        'just this one transaction',
        'just this one',
        'just this transaction',
        'only this',
        'this transaction only',
        'no, just this',
      ]);
  }

  return resolveClickableParent(nodes, match, maxX * 0.75);
}

export function findRecategoriseFinalConfirmButton(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return null;
  const hasSurePrompt = nodes.some((n) =>
    /are you sure you want to recategorise/i.test(n.text || n.contentDesc),
  );
  const match = findMatchingNode(nodes, "Yes, I'm sure", { exact: true });
  if (!match || (!hasSurePrompt && !match.text)) return null;
  const { maxX } = getScreenExtent(nodes);
  return resolveClickableParent(nodes, match, maxX * 0.9);
}

export function isAllTransactionsScreen(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return false;
  if (
    nodes.some((n) =>
      /^your spending$|^your budget$/i.test((n.text || n.contentDesc).trim()),
    )
  ) {
    return false;
  }
  const { maxY } = getScreenExtent(nodes);
  if (extractMonthPills(nodes, maxY).length === 0) return false;

  return nodes.some(
    (n) =>
      n.resourceId === 'app.snoop:id/account_transaction_recycler_view' ||
      n.resourceId === 'app.snoop:id/account_transaction_provider_title' ||
      n.resourceId === 'app.snoop:id/search_container' ||
      /^all transactions$/i.test((n.text || n.contentDesc).trim()),
  );
}

async function ensureOnAllTransactions(adbPath, serial, initialNodes = null) {
  let nodes =
    Array.isArray(initialNodes) && initialNodes.length > 0
      ? initialNodes
      : await dumpUiXml(adbPath, serial);
  let { maxX, maxY } = getScreenExtent(nodes);
  let pills = extractMonthPills(nodes, maxY);

  if (isAllTransactionsScreen(nodes)) {
    return { ok: true, nodes, maxX, maxY, pills };
  }

  for (let step = 0; step < 5; step++) {
    nodes = await dismissSnoopOverlays(adbPath, serial, nodes);
    ({ maxX, maxY } = getScreenExtent(nodes));
    pills = extractMonthPills(nodes, maxY);
    if (isAllTransactionsScreen(nodes)) {
      return { ok: true, nodes, maxX, maxY, pills };
    }

    if (
      nodes.some((n) => /are you sure you want to recategorise/i.test(n.text || n.contentDesc))
    ) {
      const cancelBtn = resolveClickableParent(
        nodes,
        findMatchingNode(nodes, 'Cancel', { exact: true }),
        maxX * 0.9,
      );
      if (cancelBtn) {
        await tap(adbPath, serial, cancelBtn.bounds.cx, cancelBtn.bounds.cy);
      } else {
        await keyEvent(adbPath, serial, 'KEYCODE_BACK');
      }
      await sleep(750);
      nodes = await dumpUiXml(adbPath, serial);
      continue;
    }

    const hasModalSheet = nodes.some((n) =>
      /choose a category|recategorise transactions/i.test(n.text || n.contentDesc),
    );
    if (hasModalSheet) {
      const closeBtn = nodes.find((n) => ['close', 'back'].includes(n.contentDesc.toLowerCase()));
      if (closeBtn) {
        await tap(adbPath, serial, closeBtn.bounds.cx, closeBtn.bounds.cy);
      } else {
        await keyEvent(adbPath, serial, 'KEYCODE_BACK');
      }
      await sleep(700);
      nodes = await dumpUiXml(adbPath, serial);
      continue;
    }

    const detailBack = nodes.find(
      (n) =>
        n.resourceId === 'app.snoop:id/back_arrow' ||
        n.resourceId === 'app.snoop:id/category_card',
    );
    if (detailBack) {
      const backArrow =
        nodes.find((n) => n.resourceId === 'app.snoop:id/back_arrow') ??
        nodes.find((n) => ['back', 'navigate up'].includes(n.contentDesc.toLowerCase()));
      if (backArrow) {
        await tap(adbPath, serial, backArrow.bounds.cx, backArrow.bounds.cy);
      } else {
        await keyEvent(adbPath, serial, 'KEYCODE_BACK');
      }
      await sleep(700);
      nodes = await dumpUiXml(adbPath, serial);
      continue;
    }

    const isOnSearch = nodes.some((n) => /transaction search/i.test(n.text || n.contentDesc));
    if (isOnSearch) {
      const closeSearch = nodes.find((n) => n.contentDesc.toLowerCase() === 'close');
      if (closeSearch) {
        await tap(adbPath, serial, closeSearch.bounds.cx, closeSearch.bounds.cy);
      } else {
        await keyEvent(adbPath, serial, 'KEYCODE_BACK');
      }
      await sleep(700);
      nodes = await dumpUiXml(adbPath, serial);
      continue;
    }

    const contentNodes = nodes.filter((n) => !isBottomNavNode(n, maxY));
    const navTarget = findAnyMatchingNode(contentNodes, [
      'All Transactions',
      'Transactions',
      'Activity',
    ]);
    if (navTarget) {
      await tap(adbPath, serial, navTarget.bounds.cx, navTarget.bounds.cy);
      await sleep(950);
      nodes = await dumpUiXml(adbPath, serial);
      continue;
    }

    const homeTab = nodes.find((n) => n.resourceId === 'app.snoop:id/home_nav_graph');
    if (homeTab) {
      await tap(adbPath, serial, homeTab.bounds.cx, homeTab.bounds.cy);
      await sleep(800);
      nodes = await dumpUiXml(adbPath, serial);
      continue;
    }

    // Back out of any unknown sub-screen (e.g. Savings promo) when no bottom nav or list is visible
    await keyEvent(adbPath, serial, 'KEYCODE_BACK');
    await sleep(750);
    nodes = await dumpUiXml(adbPath, serial);
  }

  ({ maxX, maxY } = getScreenExtent(nodes));
  pills = extractMonthPills(nodes, maxY);
  return { ok: isAllTransactionsScreen(nodes), nodes, maxX, maxY, pills };
}

/**
 * Steps Snoop's horizontal month carousel patiently toward the target month.
 */
async function selectMonthInSnoop(adbPath, serial, sampleDate, initialNodes = null) {
  const targetYear = Number(sampleDate.slice(0, 4));
  const targetMonth = Number(sampleDate.slice(5, 7));
  const targetYM = targetYear * 12 + targetMonth;

  const ready = await ensureOnAllTransactions(adbPath, serial, initialNodes);
  let { nodes, maxX, maxY, pills } = ready;

  if (!ready.ok || pills.length === 0) {
    return {
      ok: false,
      stage: 'month',
      message: `Could not locate Snoop's month selector bar on screen for ${sampleDate.slice(0, 7)}. Open All Transactions in Snoop and retry.`,
      nodes,
    };
  }

  // Track inferred year across unlabeled month pills when stepping past Jan <-> Dec
  const now = new Date();
  const nowMonth = now.getMonth() + 1;
  const initialActiveIdx = findActiveMonthPillIndex(pills, maxX);
  const initialActivePill = pills[initialActiveIdx];
  let inferredActiveYear = initialActivePill?.yearHint ?? now.getFullYear();
  if (
    initialActivePill &&
    initialActivePill.yearHint === null &&
    initialActivePill.monthIndex > nowMonth + 1
  ) {
    inferredActiveYear -= 1;
  }
  let prevActiveMonth = initialActivePill?.monthIndex ?? targetMonth;
  const initialActiveYM = inferredActiveYear * 12 + prevActiveMonth;
  const initialDeltaMonths = targetYM - initialActiveYM;
  const maxRounds = Math.max(12, Math.min(26, Math.abs(initialDeltaMonths) + 6));
  let prevPillsSig = '';
  let prevDirection = 0;
  let stagnantRounds = 0;

  for (let round = 0; round < maxRounds; round++) {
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

    const direction = deltaMonths < 0 ? -1 : 1;
    const pillsSig = `${activePill.label}|${pills.map((p) => p.label).join(',')}`;
    if (round > 0 && direction === prevDirection && pillsSig === prevPillsSig) {
      stagnantRounds += 1;
      if (stagnantRounds >= 2) {
        const boundaryLabels = pills.map((p) => p.label).join(', ');
        return {
          ok: false,
          stage: 'month',
          message: `Could not reach month ${sampleDate.slice(0, 7)} in Snoop's month bar (carousel stalled at [${boundaryLabels}]). Select it manually in the emulator and retry.`,
          nodes,
        };
      }
    } else {
      stagnantRounds = 0;
    }
    prevPillsSig = pillsSig;
    prevDirection = direction;

    // Only tap a pill directly if it is immediately adjacent (1 step over);
    // tapping 2+ pills away at edge-clipped coordinates does not scroll Snoop's carousel reliably.
    const visibleAdjacentMatch = pills.find((p, idx) => {
      if (Math.abs(idx - activeIdx) !== 1) return false;
      const offsetFromActive = idx - activeIdx;
      let pillYear = p.yearHint;
      if (pillYear === null) {
        pillYear = inferredActiveYear;
        if (offsetFromActive < 0 && p.monthIndex > activePill.monthIndex) pillYear -= 1;
        if (offsetFromActive > 0 && p.monthIndex < activePill.monthIndex) pillYear += 1;
      }
      return pillYear * 12 + p.monthIndex === targetYM;
    });

    if (visibleAdjacentMatch) {
      await tap(
        adbPath,
        serial,
        visibleAdjacentMatch.node.bounds.cx,
        visibleAdjacentMatch.node.bounds.cy,
      );
    } else {
      const barY = activePill.node.bounds.cy;
      const steps = Math.min(Math.abs(deltaMonths), 2);

      if (deltaMonths < 0) {
        // Older month: step patiently left toward target (1 pill over)
        const leftStepX =
          activeIdx > 0
            ? pills[activeIdx - 1].node.bounds.cx
            : Math.round(activePill.node.bounds.cx - maxX * 0.21);
        await tapRepeat(adbPath, serial, leftStepX, barY, steps, 1.8);
      } else {
        // Newer month: step patiently right toward target (1 pill over)
        const rightStepX =
          activeIdx < pills.length - 1
            ? pills[activeIdx + 1].node.bounds.cx
            : Math.round(activePill.node.bounds.cx + maxX * 0.21);
        await tapRepeat(adbPath, serial, rightStepX, barY, steps, 1.8);
      }
    }

    await sleep(2000);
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
 * Locates a category node inside Snoop's "Choose a category" bottom sheet,
 * scrolling inside the sheet if missing or too close to the bottom gesture bar.
 */
async function findPickerTargetNode(adbPath, serial, initialNodes, toCategory) {
  let nodes = initialNodes;
  const filterPickerNodes = (list) => {
    const hasSheet = list.some((n) => /choose a category/i.test(n.text || n.contentDesc));
    const mY = getScreenExtent(list).maxY;
    return list.filter((n) => {
      if (n.resourceId.includes('nav_graph') || n.resourceId.includes('navigation_bar')) {
        return false;
      }
      if (!hasSheet && n.bounds.cy >= mY * 0.88) return false;
      return !/choose a category/i.test(n.text);
    });
  };
  const pick = (list) =>
    findMatchingNode(filterPickerNodes(list), toCategory, { exact: true }) ??
    findMatchingNode(filterPickerNodes(list), toCategory);

  let targetNode = pick(nodes);
  const maxYInit = getScreenExtent(nodes).maxY;
  if (targetNode && targetNode.bounds.cy <= maxYInit * 0.92) {
    return { targetNode, nodes };
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    const { maxX, maxY } = getScreenExtent(nodes);
    const hasSheet = nodes.some((n) => /choose a category/i.test(n.text || n.contentDesc));
    const startY = hasSheet ? Math.round(maxY * 0.84) : Math.round(maxY * 0.72);
    const endY = hasSheet ? Math.round(maxY * 0.62) : Math.round(maxY * 0.32);

    await swipe(adbPath, serial, Math.round(maxX / 2), startY, Math.round(maxX / 2), endY, 260);
    await sleep(450);
    nodes = await dumpUiXml(adbPath, serial);
    targetNode = pick(nodes);
    const mY = getScreenExtent(nodes).maxY;
    if (targetNode && targetNode.bounds.cy <= mY * 0.92) {
      return { targetNode, nodes };
    }
  }

  return { targetNode, nodes };
}

async function waitForCondition(
  adbPath,
  serial,
  predicate,
  { initialMs = 550, intervalMs = 400, maxAttempts = 6 } = {},
) {
  if (initialMs > 0) await sleep(initialMs);
  let nodes = await dumpUiXml(adbPath, serial);
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (predicate(nodes)) {
      return { matched: true, nodes };
    }
    if (attempt < maxAttempts - 1) {
      await sleep(intervalMs);
      nodes = await dumpUiXml(adbPath, serial);
    }
  }
  return { matched: Boolean(predicate(nodes)), nodes };
}

export function isTransactionSearchScreen(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return false;
  return nodes.some(
    (n) =>
      n.resourceId === 'search_field' ||
      /^transaction search$/i.test((n.text || n.contentDesc).trim()),
  );
}

/**
 * Fast path: opens or reuses Snoop's Transaction Search to locate
 * the matching merchant + £ amount row directly across months.
 */
async function searchTransactionInSnoop(adbPath, serial, job, initialNodes = null) {
  const query = buildSnoopSearchQuery(job.merchant);
  if (!query) {
    return { ok: false, rowNode: null, nodes: initialNodes ?? [] };
  }

  let nodes =
    Array.isArray(initialNodes) && initialNodes.length > 0
      ? initialNodes
      : await dumpUiXml(adbPath, serial);

  let editNode =
    nodes.find((n) => n.resourceId === 'search_field' || n.className.includes('EditText')) ?? null;

  if (!editNode) {
    const ready = await ensureOnAllTransactions(adbPath, serial, nodes);
    nodes = ready.nodes;
    if (!ready.ok) {
      return { ok: false, rowNode: null, nodes };
    }

    const searchBox =
      nodes.find((n) => n.resourceId === 'app.snoop:id/search_container') ??
      findMatchingNode(
        nodes.filter((n) => n.bounds.cy <= ready.maxY * 0.35),
        'Search',
      );
    if (!searchBox) {
      return { ok: false, rowNode: null, nodes };
    }

    await tap(adbPath, serial, searchBox.bounds.cx, searchBox.bounds.cy);
    const opened = await waitForCondition(
      adbPath,
      serial,
      (list) => list.some((n) => n.resourceId === 'search_field' || n.className.includes('EditText')),
      { initialMs: 500, intervalMs: 350, maxAttempts: 5 },
    );
    nodes = opened.nodes;
    editNode =
      nodes.find((n) => n.resourceId === 'search_field' || n.className.includes('EditText')) ?? null;
    if (!editNode) {
      return { ok: false, rowNode: null, nodes };
    }
  } else {
    const clearBtn = nodes.find((n) => n.contentDesc.toLowerCase() === 'clear input');
    if (clearBtn) {
      await tap(adbPath, serial, clearBtn.bounds.cx, clearBtn.bounds.cy);
      await sleep(250);
    }
  }

  await tap(adbPath, serial, editNode.bounds.cx, editNode.bounds.cy);
  await sleep(300);
  await inputText(adbPath, serial, query);
  await sleep(220);
  await keyEvent(adbPath, serial, 'KEYCODE_ENTER');

  const hasMoneyOrEmptyState = (list) =>
    list.some((n) => /[£$€]\s*\d/.test(n.text || n.contentDesc)) ||
    list.some((n) =>
      /no results|couldn't find|nothing matches|couldn't load/i.test(n.text || n.contentDesc),
    );

  const searchWait = await waitForCondition(adbPath, serial, hasMoneyOrEmptyState, {
    initialMs: 650,
    intervalMs: 400,
    maxAttempts: 8,
  });
  nodes = searchWait.nodes;

  const exitSearch = async () => {
    const closeBtn = nodes.find((n) => n.contentDesc.toLowerCase() === 'close');
    if (closeBtn) {
      await tap(adbPath, serial, closeBtn.bounds.cx, closeBtn.bounds.cy);
    } else {
      await keyEvent(adbPath, serial, 'KEYCODE_BACK');
    }
    await sleep(600);
    return dumpUiXml(adbPath, serial);
  };

  if (isSnoopSessionErrorScreen(nodes)) {
    nodes = await exitSearch();
    return { ok: false, rowNode: null, nodes, sessionError: true };
  }

  const { maxX, maxY } = getScreenExtent(nodes);
  const searchMinY = Math.max(editNode.bounds.y2 + 12, Math.round(maxY * 0.16));
  let rowNode = null;
  let prevSig = '';

  for (let scrollAttempt = 0; scrollAttempt < 4; scrollAttempt++) {
    rowNode =
      findTransactionRowNode(nodes, job.merchant, job.sampleAmount, job.accountName, searchMinY, maxY) ??
      findTransactionRowNode(nodes, query, job.sampleAmount, job.accountName, searchMinY, maxY);
    if (rowNode) {
      return { ok: true, rowNode, nodes };
    }

    const sig = extractVisibleLabels(nodes, 20).join('|');
    if (sig === prevSig) break;
    prevSig = sig;

    await swipe(
      adbPath,
      serial,
      Math.round(maxX * 0.5),
      Math.round(maxY * 0.74),
      Math.round(maxX * 0.5),
      Math.round(maxY * 0.36),
      480,
    );
    await sleep(550);
    nodes = await dumpUiXml(adbPath, serial);
  }

  nodes = await exitSearch();
  return { ok: false, rowNode: null, nodes };
}

/**
 * Navigates Snoop by ensuring Snoop is open & unlocked, searching or selecting month,
 * scrolling the transaction list, and opening the matching row and category picker.
 */
export async function prepareSnoopJob(
  adbPath,
  serial,
  job,
  mode = 'review',
  pin = '',
  options = {},
) {
  let activeSerial = serial || 'emulator-5554';
  let nodes = [];

  if (options.skipLaunchCheck) {
    try {
      nodes = await dumpUiXml(adbPath, activeSerial);
    } catch {
      nodes = [];
    }
    if (nodes.length === 0 || isPinScreen(nodes)) {
      const launchRes = await launchSnoop(adbPath, activeSerial, pin, options);
      activeSerial = launchRes.serial || activeSerial;
      if (!launchRes.ok) {
        return {
          ok: false,
          stage: launchRes.stage,
          message: launchRes.message,
          serial: activeSerial,
          targetNode: null,
          screenshotBase64: launchRes.screenshotBase64,
          visibleLabels: extractVisibleLabels(launchRes.nodes),
        };
      }
      nodes = launchRes.nodes;
    } else {
      nodes = await dismissSnoopOverlays(adbPath, activeSerial, nodes, 1);
    }
  } else {
    const launchRes = await launchSnoop(adbPath, serial, pin, options);
    activeSerial = launchRes.serial || serial || 'emulator-5554';
    if (!launchRes.ok) {
      return {
        ok: false,
        stage: launchRes.stage,
        message: launchRes.message,
        serial: activeSerial,
        targetNode: null,
        screenshotBase64: launchRes.screenshotBase64,
        visibleLabels: extractVisibleLabels(launchRes.nodes),
      };
    }
    nodes = launchRes.nodes;
  }
  let monthLabel = job.sampleDate ? job.sampleDate.slice(0, 7) : '';

  // Primary fast path: use Snoop's Transaction Search first
  const cleanPin = String(pin ?? '').replace(/\D/g, '');
  let rowNode = null;
  const searchRes = await searchTransactionInSnoop(adbPath, activeSerial, job, nodes);
  nodes = searchRes.nodes;
  if (searchRes.sessionError && !options._sessionRecovered && cleanPin.length >= 4) {
    const restarted = await restartSnoopSession(adbPath, activeSerial, cleanPin, options);
    if (restarted.ok) {
      return prepareSnoopJob(adbPath, restarted.serial || activeSerial, job, mode, cleanPin, {
        ...options,
        skipLaunchCheck: true,
        _sessionRecovered: true,
      });
    }
    return {
      ok: false,
      stage: restarted.stage,
      message: restarted.message,
      serial: restarted.serial || activeSerial,
      targetNode: null,
      screenshotBase64: restarted.screenshotBase64,
      visibleLabels: extractVisibleLabels(restarted.nodes),
    };
  }
  if (searchRes.ok && searchRes.rowNode) {
    rowNode = searchRes.rowNode;
  }

  // Fallback path: select month pill and scroll date list
  if (!rowNode) {
    if (job.sampleDate && /^\d{4}-\d{2}-\d{2}$/.test(job.sampleDate)) {
      const monthRes = await selectMonthInSnoop(adbPath, activeSerial, job.sampleDate, nodes);
      nodes = monthRes.nodes;
      if (!monthRes.ok) {
        const screenshotBase64 = await captureScreenshotBase64(adbPath, activeSerial);
        return {
          ok: false,
          stage: monthRes.stage,
          message: monthRes.message,
          serial: activeSerial,
          targetNode: null,
          screenshotBase64,
          visibleLabels: extractVisibleLabels(nodes),
        };
      }
      monthLabel = monthRes.monthLabel || monthLabel;
    }

    const { maxX, maxY } = getScreenExtent(nodes);
    const pills = extractMonthPills(nodes, maxY);
    const listMinY =
      pills.length > 0
        ? Math.max(...pills.map((p) => p.node.bounds.y2)) + 10
        : Math.round(maxY * 0.30);

    const targetDay =
      job.sampleDate && /^\d{4}-\d{2}-\d{2}$/.test(job.sampleDate)
        ? Number(job.sampleDate.slice(8, 10))
        : null;

    const fallbackQuery = buildSnoopSearchQuery(job.merchant);
    let prevLabelsSig = '';
    let sameScreenCount = 0;

    for (let scrollAttempt = 0; scrollAttempt < 18; scrollAttempt++) {
      rowNode =
        findTransactionRowNode(
          nodes,
          job.merchant,
          job.sampleAmount,
          job.accountName,
          listMinY,
          maxY,
        ) ??
        (fallbackQuery && fallbackQuery.toLowerCase() !== String(job.merchant ?? '').trim().toLowerCase()
          ? findTransactionRowNode(
              nodes,
              fallbackQuery,
              job.sampleAmount,
              job.accountName,
              listMinY,
              maxY,
            )
          : null);
      if (rowNode) break;

      const sig = extractVisibleLabels(nodes, 20).join('|');
      if (sig === prevLabelsSig) {
        sameScreenCount += 1;
        if (sameScreenCount >= 2) break; // Reached list boundary
      } else {
        sameScreenCount = 0;
      }
      prevLabelsSig = sig;

      const visibleDays = extractVisibleDayNumbers(nodes);
      const shouldScrollUp =
        targetDay !== null && visibleDays.length > 0 && Math.max(...visibleDays) < targetDay;

      if (shouldScrollUp) {
        await swipe(
          adbPath,
          activeSerial,
          Math.round(maxX * 0.5),
          Math.round(maxY * 0.38),
          Math.round(maxX * 0.5),
          Math.round(maxY * 0.74),
          550,
        );
      } else {
        await swipe(
          adbPath,
          activeSerial,
          Math.round(maxX * 0.5),
          Math.round(maxY * 0.74),
          Math.round(maxX * 0.5),
          Math.round(maxY * 0.38),
          550,
        );
      }
      await sleep(750);
      nodes = await dumpUiXml(adbPath, activeSerial);
    }

    // If a previous job in the same month left the list scrolled down without date headers in view, sweep up
    if (!rowNode) {
      prevLabelsSig = '';
      sameScreenCount = 0;
      for (let upAttempt = 0; upAttempt < 6; upAttempt++) {
        await swipe(
          adbPath,
          activeSerial,
          Math.round(maxX * 0.5),
          Math.round(maxY * 0.38),
          Math.round(maxX * 0.5),
          Math.round(maxY * 0.74),
          550,
        );
        await sleep(750);
        nodes = await dumpUiXml(adbPath, activeSerial);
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
          if (sameScreenCount >= 2) break;
        } else {
          sameScreenCount = 0;
        }
        prevLabelsSig = sig;
      }
    }
  }

  if (!rowNode) {
    const absAmt = Math.abs(Number(job.sampleAmount) || 0).toFixed(2);
    const screenshotBase64 = await captureScreenshotBase64(adbPath, activeSerial);
    return {
      ok: false,
      stage: 'scroll',
      message: `Selected ${monthLabel || 'month'} and scrolled the list, but couldn't match "${job.merchant}" (£${absAmt}). Tap it in the emulator and press "Mark Done Manually".`,
      serial: activeSerial,
      targetNode: null,
      screenshotBase64,
      visibleLabels: extractVisibleLabels(nodes),
    };
  }

  // Tap transaction row to open detail screen
  await tap(adbPath, activeSerial, rowNode.bounds.cx, rowNode.bounds.cy);
  const detailLoaded = await waitForCondition(
    adbPath,
    activeSerial,
    (list) =>
      list.some(
        (n) =>
          n.resourceId === 'app.snoop:id/category_card' ||
          n.resourceId === 'app.snoop:id/category_name' ||
          n.resourceId === 'app.snoop:id/pending_transaction_title' ||
          n.resourceId === 'app.snoop:id/retry_button' ||
          n.resourceId === 'app.snoop:id/back_arrow',
      ),
    { initialMs: 550, intervalMs: 350, maxAttempts: 6 },
  );
  nodes = detailLoaded.nodes;

  // Retry once if Snoop shows a transient "Sorry, I couldn't load this screen" error
  const findRetryBtn = (list) =>
    list.find((n) => n.resourceId === 'app.snoop:id/retry_button') ??
    (list.some((n) => /couldn't load this screen/i.test(n.text || n.contentDesc))
      ? findMatchingNode(list, 'Retry', { exact: true })
      : null);

  const retryBtn = findRetryBtn(nodes);
  if (retryBtn) {
    await tap(adbPath, activeSerial, retryBtn.bounds.cx, retryBtn.bounds.cy);
    await sleep(1800);
    nodes = await dumpUiXml(adbPath, activeSerial);
  }
  if (isSnoopSessionErrorScreen(nodes) || findRetryBtn(nodes)) {
    if (!options._sessionRecovered && cleanPin.length >= 4) {
      const restarted = await restartSnoopSession(adbPath, activeSerial, cleanPin, options);
      if (restarted.ok) {
        return prepareSnoopJob(adbPath, restarted.serial || activeSerial, job, mode, cleanPin, {
          ...options,
          skipLaunchCheck: true,
          _sessionRecovered: true,
        });
      }
      return {
        ok: false,
        stage: restarted.stage,
        message: restarted.message,
        serial: restarted.serial || activeSerial,
        targetNode: null,
        screenshotBase64: restarted.screenshotBase64,
        visibleLabels: extractVisibleLabels(restarted.nodes),
      };
    }

    const screenshotBase64 = await captureScreenshotBase64(adbPath, activeSerial);
    return {
      ok: false,
      stage: 'detail',
      message:
        "Snoop couldn't load this transaction detail screen ('Sorry, I couldn't load this screen'). Check emulator network/session or retry manually.",
      serial: activeSerial,
      targetNode: null,
      screenshotBase64,
      visibleLabels: extractVisibleLabels(nodes),
    };
  }

  // Guard: Pending transactions in Snoop cannot be recategorised yet
  const isPendingDetail = nodes.some(
    (n) =>
      n.resourceId === 'app.snoop:id/pending_transaction_title' ||
      n.text.trim() === 'Pending Transaction',
  );
  if (isPendingDetail) {
    const screenshotBase64 = await captureScreenshotBase64(adbPath, activeSerial);
    return {
      ok: false,
      stage: 'detail',
      message: 'This transaction is still Pending in Snoop and cannot be recategorised until it settles.',
      serial: activeSerial,
      targetNode: null,
      screenshotBase64,
      visibleLabels: extractVisibleLabels(nodes),
    };
  }

  // In Guided mode, stop right on the transaction detail screen for the user
  if (mode === 'guided') {
    const screenshotBase64 = await captureScreenshotBase64(adbPath, activeSerial);
    return {
      ok: true,
      stage: 'detail',
      message: `Opened "${job.merchant}" in Snoop. Pick "${job.toCategory}" in the emulator (or click Confirm below).`,
      serial: activeSerial,
      targetNode: null,
      screenshotBase64,
      visibleLabels: extractVisibleLabels(nodes),
    };
  }

  // Step 3: Tap current category card (prefer exact resource IDs from live Snoop XML)
  const detailMaxY = getScreenExtent(nodes).maxY;
  const contentNodes = nodes.filter((n) => !isBottomNavNode(n, detailMaxY));
  const catButton =
    nodes.find((n) => n.resourceId === 'app.snoop:id/category_card') ??
    nodes.find((n) => n.resourceId === 'app.snoop:id/category_name') ??
    findAnyMatchingNode(contentNodes, [
      job.fromCategory,
      'Re-categorise',
      'Recategorise',
      'Category',
      'Change category',
    ]) ??
    null;

  if (!catButton) {
    const screenshotBase64 = await captureScreenshotBase64(adbPath, activeSerial);
    return {
      ok: false,
      stage: 'detail',
      message: `Opened transaction detail, but couldn't find category control ("${job.fromCategory}" or "Re-categorise").`,
      serial: activeSerial,
      targetNode: null,
      screenshotBase64,
      visibleLabels: extractVisibleLabels(contentNodes),
    };
  }

  await tap(adbPath, activeSerial, catButton.bounds.cx, catButton.bounds.cy);
  const pickerOpened = await waitForCondition(
    adbPath,
    activeSerial,
    (list) => list.some((n) => /choose a category/i.test(n.text || n.contentDesc)),
    { initialMs: 450, intervalMs: 300, maxAttempts: 6 },
  );
  nodes = pickerOpened.nodes;

  // Step 4: Locate target Snoop category inside "Choose a category" bottom sheet
  const pickerRes = await findPickerTargetNode(adbPath, activeSerial, nodes, job.toCategory);
  const targetNode = pickerRes.targetNode;
  nodes = pickerRes.nodes;

  if (!targetNode) {
    const screenshotBase64 = await captureScreenshotBase64(adbPath, activeSerial);
    return {
      ok: false,
      stage: 'picker',
      message: `Opened category picker, but "${job.toCategory}" wasn't visible in the UI tree. Scroll & tap it in the emulator, then mark done.`,
      serial: activeSerial,
      targetNode: null,
      screenshotBase64,
      visibleLabels: extractVisibleLabels(nodes),
    };
  }

  const screenshotBase64 = options.skipScreenshot
    ? null
    : await captureScreenshotBase64(adbPath, activeSerial);

  return {
    ok: true,
    stage: 'ready-to-confirm',
    message: `Ready to tap "${targetNode.text || targetNode.contentDesc}" (${job.scope === 'merchant-all' ? `Apply to all ${job.txIds.length} txns` : 'Single txn'}).`,
    serial: activeSerial,
    targetNode,
    screenshotBase64,
    visibleLabels: extractVisibleLabels(nodes),
  };
}

/**
 * Closes Transaction Search cleanly back to All Transactions after a batch finishes/stops.
 */
export async function cleanupAfterBatch(adbPath, serial) {
  try {
    let nodes = await dumpUiXml(adbPath, serial);
    for (let i = 0; i < 4; i++) {
      if (isAllTransactionsScreen(nodes)) return true;
      if (isTransactionSearchScreen(nodes)) {
        const closeBtn = nodes.find((n) => n.contentDesc.toLowerCase() === 'close');
        if (closeBtn) {
          await tap(adbPath, serial, closeBtn.bounds.cx, closeBtn.bounds.cy);
        } else {
          await keyEvent(adbPath, serial, 'KEYCODE_BACK');
        }
        await sleep(550);
        nodes = await dumpUiXml(adbPath, serial);
        continue;
      }
      if (nodes.some((n) => n.resourceId === 'app.snoop:id/back_arrow')) {
        const backBtn = nodes.find((n) => n.resourceId === 'app.snoop:id/back_arrow');
        await tap(adbPath, serial, backBtn.bounds.cx, backBtn.bounds.cy);
        await sleep(550);
        nodes = await dumpUiXml(adbPath, serial);
        continue;
      }
      break;
    }
    return isAllTransactionsScreen(nodes);
  } catch {
    return false;
  }
}

/**
 * Confirms the target category in Snoop, handles Snoop's confirmation modals,
 * and navigates back to Search (when `keepSearchOpen: true`) or All Transactions.
 */
export async function confirmSnoopJob(adbPath, serial, job, targetBounds, options = {}) {
  let nodes = [];
  let cx = targetBounds?.cx;
  let cy = targetBounds?.cy;

  if (typeof cx !== 'number' || typeof cy !== 'number') {
    nodes = await dumpUiXml(adbPath, serial);
    const pickerRes = await findPickerTargetNode(adbPath, serial, nodes, job.toCategory);
    const targetNode = pickerRes.targetNode;
    nodes = pickerRes.nodes;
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
  const scopeWait = await waitForCondition(
    adbPath,
    serial,
    (list) => {
      if (findRecategoriseScopeButton(list, job.scope)) return true;
      const hasSheet = list.some((n) => /choose a category/i.test(n.text || n.contentDesc));
      if (hasSheet) return false;
      const catNode = list.find((n) => n.resourceId === 'app.snoop:id/category_name');
      return Boolean(
        catNode &&
          catNode.text.trim().toLowerCase() === String(job.toCategory ?? '').trim().toLowerCase(),
      );
    },
    { initialMs: 650, intervalMs: 400, maxAttempts: 7 },
  );
  nodes = scopeWait.nodes;

  // Check for Snoop's "Recategorise transactions" bottom sheet prompt:
  // "All transactions" / "All N transactions" vs "Just this one transaction"
  let dialogChoice = 'none';
  const scopeBtn = findRecategoriseScopeButton(nodes, job.scope);

  let backNodes = nodes;
  if (scopeBtn) {
    await tap(adbPath, serial, scopeBtn.bounds.cx, scopeBtn.bounds.cy);
    dialogChoice = scopeBtn.text || scopeBtn.contentDesc || job.scope;
    const afterScopeWait = await waitForCondition(
      adbPath,
      serial,
      (list) => !list.some((n) => /recategorise transactions/i.test(n.text || n.contentDesc)),
      { initialMs: 600, intervalMs: 400, maxAttempts: 7 },
    );
    backNodes = afterScopeWait.nodes;
  }

  // Snoop shows a second confirmation dialog ("Are you sure you want to recategorise all <Merchant> transactions?" -> "Yes, I'm sure")
  if (job.scope === 'merchant-all') {
    const finalConfirmBtn = findRecategoriseFinalConfirmButton(backNodes);
    if (finalConfirmBtn) {
      await tap(adbPath, serial, finalConfirmBtn.bounds.cx, finalConfirmBtn.bounds.cy);
      dialogChoice =
        dialogChoice !== 'none'
          ? `${dialogChoice} → ${finalConfirmBtn.text || "Yes, I'm sure"}`
          : finalConfirmBtn.text || "Yes, I'm sure";
      const afterFinalWait = await waitForCondition(
        adbPath,
        serial,
        (list) =>
          !list.some((n) =>
            /are you sure you want to recategorise/i.test(n.text || n.contentDesc),
          ),
        { initialMs: 700, intervalMs: 400, maxAttempts: 7 },
      );
      backNodes = afterFinalWait.nodes;
    }
  }

  if (
    backNodes.some((n) =>
      /recategorise transactions|are you sure you want to recategorise/i.test(n.text || n.contentDesc),
    )
  ) {
    const screenshotBase64 = await captureScreenshotBase64(adbPath, serial);
    return {
      ok: false,
      message: 'Recategorise confirmation sheet remained open in Snoop.',
      screenshotBase64,
      visibleLabels: extractVisibleLabels(backNodes),
    };
  }

  // Navigate back from detail (and Transaction search unless keepSearchOpen is requested)
  const isOnList = isAllTransactionsScreen(backNodes);
  if (!isOnList) {
    const detailBackBtn = backNodes.find((n) => n.resourceId === 'app.snoop:id/back_arrow');
    const isDetailView =
      Boolean(detailBackBtn) ||
      backNodes.some((n) => n.resourceId === 'app.snoop:id/category_card');
    if (detailBackBtn) {
      await tap(adbPath, serial, detailBackBtn.bounds.cx, detailBackBtn.bounds.cy);
      const exitedDetail = await waitForCondition(
        adbPath,
        serial,
        (list) => isTransactionSearchScreen(list) || isAllTransactionsScreen(list),
        { initialMs: 450, intervalMs: 350, maxAttempts: 5 },
      );
      backNodes = exitedDetail.nodes;
    } else if (isDetailView) {
      await keyEvent(adbPath, serial, 'KEYCODE_BACK');
      const exitedDetail = await waitForCondition(
        adbPath,
        serial,
        (list) => isTransactionSearchScreen(list) || isAllTransactionsScreen(list),
        { initialMs: 450, intervalMs: 350, maxAttempts: 5 },
      );
      backNodes = exitedDetail.nodes;
    }

    if (!options.keepSearchOpen && isTransactionSearchScreen(backNodes)) {
      const closeSearch = backNodes.find((n) => n.contentDesc.toLowerCase() === 'close');
      if (closeSearch) {
        await tap(adbPath, serial, closeSearch.bounds.cx, closeSearch.bounds.cy);
      } else {
        await keyEvent(adbPath, serial, 'KEYCODE_BACK');
      }
      await sleep(550);
    }
  }
  const screenshotBase64 = options.skipScreenshot
    ? null
    : await captureScreenshotBase64(adbPath, serial);

  return {
    ok: true,
    message:
      dialogChoice !== 'none'
        ? `Applied "${job.toCategory}" and selected "${dialogChoice}".`
        : `Applied "${job.toCategory}" to ${job.merchant}.`,
    screenshotBase64,
  };
}
