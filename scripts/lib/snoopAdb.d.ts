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

export function resolveAdbBinary(customPath?: string): string;
export function listDevices(adbPath: string): Promise<AdbDevice[]>;
export function dumpUiXml(adbPath: string, serial: string): Promise<AdbUiNode[]>;
export function captureScreenshotBase64(adbPath: string, serial: string): Promise<string | null>;
export function extractVisibleLabels(nodes: AdbUiNode[], max?: number): string[];

export function prepareSnoopJob(
  adbPath: string,
  serial: string,
  job: {
    merchant: string;
    sampleAmount: number;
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
