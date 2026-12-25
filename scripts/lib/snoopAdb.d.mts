export const SNOOP_PACKAGE: string;
export const DEFAULT_WINDOWS_ADB: string;
export const DEFAULT_WINDOWS_EMULATOR: string;

export interface AdbDevice {
  serial: string;
  state: string;
  model?: string;
}

export interface AdbUiBounds {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx: number;
  cy: number;
}

export interface AdbUiNode {
  text: string;
  contentDesc: string;
  resourceId: string;
  className: string;
  clickable: boolean;
  bounds: AdbUiBounds;
}

export function unescapeXml(str: string): string;
export function parseUiNodes(xml: string): AdbUiNode[];
export function resolveAdbBinary(customPath?: string): string;
export function resolveEmulatorBinary(customAdbPath?: string): string;
export function listAvds(customAdbPath?: string): Promise<string[]>;
export function isEmulatorBooting(): boolean;
export function isDeviceBootCompleted(adbPath: string, serial: string): Promise<boolean>;
export function ensureEmulatorRunning(
  adbPath: string,
  options?: { serial?: string; avdName?: string; waitTimeoutMs?: number },
): Promise<{
  ok: boolean;
  serial: string;
  started: boolean;
  avdName: string;
  error?: string;
}>;
export function listDevices(adbPath: string): Promise<AdbDevice[]>;
export function getForegroundPackage(adbPath: string, serial: string): Promise<string>;
export function isPinScreen(nodes: AdbUiNode[]): boolean;
export function isSnoopSessionErrorScreen(nodes: AdbUiNode[]): boolean;
export function findDismissibleOverlayButton(nodes: AdbUiNode[]): AdbUiNode | null;
export function restartSnoopSession(
  adbPath: string,
  serial: string,
  pin?: string,
  options?: { avdName?: string; autoStartEmulator?: boolean },
): Promise<{
  ok: boolean;
  stage: string;
  message: string;
  serial?: string;
  emulatorStarted?: boolean;
  nodes: AdbUiNode[];
  screenshotBase64: string | null;
}>;
export function launchSnoop(
  adbPath: string,
  serial: string,
  pin?: string,
  options?: { avdName?: string; autoStartEmulator?: boolean },
): Promise<{
  ok: boolean;
  stage: string;
  message: string;
  serial?: string;
  emulatorStarted?: boolean;
  nodes: AdbUiNode[];
  screenshotBase64: string | null;
}>;
export function dumpUiXml(adbPath: string, serial: string): Promise<AdbUiNode[]>;
export function captureScreenshotBase64(adbPath: string, serial: string): Promise<string | null>;
export function extractVisibleLabels(nodes: AdbUiNode[], max?: number): string[];

export function extractMonthPills(
  nodes: AdbUiNode[],
  screenMaxY?: number,
): { node: AdbUiNode; monthIndex: number; yearHint: number | null; label: string }[];

export function findActiveMonthPillIndex(
  pills: { node: AdbUiNode; monthIndex: number; yearHint: number | null; label: string }[],
  screenMaxX?: number,
): number;

export function extractVisibleDayNumbers(nodes: AdbUiNode[]): number[];
export function buildSnoopSearchQuery(merchant: string): string;
export function findRecategoriseScopeButton(nodes: AdbUiNode[], scope: string): AdbUiNode | null;
export function findRecategoriseFinalConfirmButton(nodes: AdbUiNode[]): AdbUiNode | null;
export function isAllTransactionsScreen(nodes: AdbUiNode[]): boolean;
export function isTransactionSearchScreen(nodes: AdbUiNode[]): boolean;
export function closeFastDumpDaemon(): Promise<void>;
export function cleanupAfterBatch(adbPath: string, serial: string): Promise<boolean>;

export interface PrepareJobOptions {
  avdName?: string;
  autoStartEmulator?: boolean;
  skipLaunchCheck?: boolean;
  skipScreenshot?: boolean;
  _sessionRecovered?: boolean;
}

export interface ConfirmJobOptions {
  skipScreenshot?: boolean;
  keepSearchOpen?: boolean;
}

export function findTransactionRowNode(
  nodes: AdbUiNode[],
  merchant: string,
  sampleAmount: number,
  accountName?: string,
  minY?: number,
  screenMaxY?: number,
): AdbUiNode | null;

export function prepareSnoopJob(
  adbPath: string,
  serial: string,
  job: {
    merchant: string;
    sampleDate?: string;
    sampleAmount: number;
    accountName?: string;
    fromCategory: string;
    toCategory: string;
    scope: string;
    txIds: string[];
  },
  mode?: string,
  pin?: string,
  options?: PrepareJobOptions,
): Promise<{
  ok: boolean;
  stage: string;
  message: string;
  serial?: string;
  targetNode: AdbUiNode | null;
  screenshotBase64: string | null;
  visibleLabels: string[];
}>;

export function confirmSnoopJob(
  adbPath: string,
  serial: string,
  job: {
    merchant: string;
    toCategory: string;
    scope: string;
  },
  targetBounds?: { cx: number; cy: number },
  options?: ConfirmJobOptions,
): Promise<{
  ok: boolean;
  message: string;
  screenshotBase64: string | null;
  visibleLabels?: string[];
}>;
