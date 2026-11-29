export const DEFAULT_WINDOWS_ADB: string;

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
export function listDevices(adbPath: string): Promise<AdbDevice[]>;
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
): Promise<{
  ok: boolean;
  stage: string;
  message: string;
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
): Promise<{
  ok: boolean;
  message: string;
  screenshotBase64: string | null;
  visibleLabels?: string[];
}>;
