export interface SnoopBatchJobInput {
  id: string;
  merchant: string;
  sampleDate?: string;
  sampleAmount: number;
  accountName?: string;
  fromCategory: string;
  toCategory: string;
  scope: string;
  txIds: string[];
}

export interface SnoopBatchReview {
  jobId: string;
  stage: string;
  message: string;
  targetBounds: { cx: number; cy: number; x1?: number; y1?: number; x2?: number; y2?: number } | null;
  screenshotBase64: string | null;
  visibleLabels: string[];
  ok: boolean;
}

export interface SnoopBatchJobResult {
  jobId: string;
  status: string;
  durationMs: number | null;
  message: string;
  error?: string;
}

export interface SnoopBatchState {
  runId: string | null;
  status: 'idle' | 'running' | 'awaiting-review' | 'completed' | 'stopped' | 'error';
  mode: string;
  serial: string;
  adbPath: string;
  avdName: string;
  startedAt: number | null;
  updatedAt: number | null;
  finishedAt: number | null;
  totalJobs: number;
  completedCount: number;
  failedCount: number;
  skippedCount: number;
  remainingCount: number;
  avgJobMs: number | null;
  currentJobId: string | null;
  currentJob: SnoopBatchJobInput | null;
  currentStage: string;
  currentMessage: string;
  review: SnoopBatchReview | null;
  results: Record<string, SnoopBatchJobResult>;
}

export function createSnoopBatchRunner(customDeps?: Record<string, unknown>): {
  start: (params: {
    jobs: SnoopBatchJobInput[];
    mode?: string;
    adbPath?: string;
    serial?: string;
    avdName?: string;
    pin?: string;
  }) => { ok: boolean; error?: string; state: SnoopBatchState };
  action: (params: { type: 'confirm' | 'mark-done' | 'skip' | 'retry'; pin?: string }) => {
    ok: boolean;
    error?: string;
    state: SnoopBatchState;
  };
  stop: () => { ok: boolean; state: SnoopBatchState };
  getStatus: () => SnoopBatchState;
  waitForRun: () => Promise<void> | null;
};
