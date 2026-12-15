import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  Play,
  RefreshCw,
  RotateCcw,
  SkipForward,
  Smartphone,
  Sparkles,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  SnoopExecutionMode,
  SnoopJobMeta,
  SnoopSyncJob,
  SnoopSyncStatus,
  UiBounds,
} from '../types';
import { SNOOP_CATEGORIES } from '../data/fixer';
import { serializeSyncQueueJson } from '../data/snoopSync';
import { formatCurrency, getCategoryColor } from '../utils/format';

interface AdbDeviceInfo {
  serial: string;
  state: string;
  model?: string;
}

interface ServerBatchResult {
  jobId: string;
  status: SnoopSyncStatus;
  durationMs: number | null;
  message: string;
  error?: string;
}

interface ServerBatchReview {
  jobId: string;
  stage: string;
  message: string;
  targetBounds?: UiBounds | null;
  screenshotBase64?: string | null;
  visibleLabels: string[];
  ok: boolean;
}

interface ServerBatchStatus {
  runId: string | null;
  status: 'idle' | 'running' | 'awaiting-review' | 'completed' | 'stopped' | 'error';
  mode: SnoopExecutionMode;
  serial: string;
  totalJobs: number;
  completedCount: number;
  failedCount: number;
  skippedCount: number;
  remainingCount: number;
  avgJobMs: number | null;
  currentJobId: string | null;
  currentJob: { id: string; merchant: string; fromCategory: string; toCategory: string } | null;
  currentStage: string;
  currentMessage: string;
  review: ServerBatchReview | null;
  results: Record<string, ServerBatchResult>;
}

interface SnoopSyncPanelProps {
  jobs: SnoopSyncJob[];
  adbPath: string;
  onChangeAdbPath: (next: string) => void;
  onUpdateJobMeta: (jobId: string, patch: SnoopJobMeta) => void;
  onBatchUpdateJobMeta: (patches: Record<string, SnoopJobMeta>) => void;
  onChangeJobTargetCategory: (job: SnoopSyncJob, nextCategory: string) => void;
  onOpenFixer: () => void;
  privacy: boolean;
}

type QueueViewFilter = 'pending' | 'done' | 'all';

const ADB_TEST_CMD =
  '/mnt/c/Users/<username>/AppData/Local/Android/Sdk/platform-tools/adb.exe devices';
const ADB_ALIAS_CMD = `echo "alias adb='/mnt/c/Users/<username>/AppData/Local/Android/Sdk/platform-tools/adb.exe'" >> ~/.bashrc\nsource ~/.bashrc`;

export function SnoopSyncPanel({
  jobs,
  adbPath,
  onChangeAdbPath,
  onUpdateJobMeta,
  onBatchUpdateJobMeta,
  onChangeJobTargetCategory,
  onOpenFixer,
  privacy,
}: SnoopSyncPanelProps) {
  const [walkthroughOpen, setWalkthroughOpen] = useState<boolean>(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // ADB & Emulator connection state
  const [devices, setDevices] = useState<AdbDeviceInfo[]>([]);
  const [avds, setAvds] = useState<string[]>([]);
  const [selectedAvd, setSelectedAvd] = useState<string>('');
  const [selectedSerial, setSelectedSerial] = useState<string>('emulator-5554');
  const [emulatorOnline, setEmulatorOnline] = useState<boolean>(false);
  const [checkingConnection, setCheckingConnection] = useState<boolean>(false);
  const [startingEmulator, setStartingEmulator] = useState<boolean>(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [launchingSnoop, setLaunchingSnoop] = useState<boolean>(false);
  const [hasEnvPin, setHasEnvPin] = useState<boolean>(false);
  const [snoopPin, setSnoopPin] = useState<string>(() => {
    try {
      return sessionStorage.getItem('budgeter.snoopPin') ?? '';
    } catch {
      return '';
    }
  });

  // Screen inspector state
  const [inspectOpen, setInspectOpen] = useState<boolean>(false);
  const [inspecting, setInspecting] = useState<boolean>(false);
  const [inspectResult, setInspectResult] = useState<{
    screenshotBase64: string | null;
    visibleLabels: string[];
    nodeCount: number;
    message?: string;
    error?: string;
  } | null>(null);

  // Queue & Background Batch execution state (driven by Vite /api/adb/batch/*)
  const [viewFilter, setViewFilter] = useState<QueueViewFilter>('pending');
  const [mode, setMode] = useState<SnoopExecutionMode>('review');
  const [selectedJobIds, setSelectedJobIds] = useState<Set<string>>(() => new Set());
  const [batchStatus, setBatchStatus] = useState<ServerBatchStatus | null>(null);
  const [dismissedRunId, setDismissedRunId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<boolean>(false);
  const jobsRef = useRef<SnoopSyncJob[]>(jobs);
  jobsRef.current = jobs;

  const pendingJobs = useMemo(
    () => jobs.filter((j) => j.status !== 'done' && j.status !== 'skipped'),
    [jobs],
  );
  const doneJobs = useMemo(
    () => jobs.filter((j) => j.status === 'done' || j.status === 'skipped'),
    [jobs],
  );
  const visibleJobs = useMemo(() => {
    if (viewFilter === 'pending') return pendingJobs;
    if (viewFilter === 'done') return doneJobs;
    return jobs;
  }, [jobs, pendingJobs, doneJobs, viewFilter]);

  const totalTxCovered = useMemo(
    () => pendingJobs.reduce((acc, j) => acc + j.txIds.length, 0),
    [pendingJobs],
  );

  // Keep selection synced with newly-added pending jobs
  useEffect(() => {
    setSelectedJobIds((prev) => {
      const validIds = new Set(pendingJobs.map((j) => j.id));
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
      }
      if (next.size === 0 && pendingJobs.length > 0) {
        for (const j of pendingJobs) next.add(j.id);
      }
      return next;
    });
  }, [pendingJobs]);

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
  };

  const checkConnection = useCallback(async () => {
    setCheckingConnection(true);
    setConnectionError(null);
    try {
      const qs = adbPath.trim() ? `?adbPath=${encodeURIComponent(adbPath.trim())}` : '';
      const res = await fetch(`/api/adb/status${qs}`);
      const data = (await res.json()) as {
        adbPath?: string;
        devices?: AdbDeviceInfo[];
        avds?: string[];
        emulatorOnline?: boolean;
        emulatorBooting?: boolean;
        hasEnvPin?: boolean;
        error?: string;
      };
      const devs = data.devices ?? [];
      setDevices(devs);
      const foundAvds = data.avds ?? [];
      setAvds(foundAvds);
      setSelectedAvd((curr) => (curr && foundAvds.includes(curr) ? curr : foundAvds[0] ?? ''));
      const online = Boolean(data.emulatorOnline);
      setEmulatorOnline(online);
      setStartingEmulator(Boolean(data.emulatorBooting));
      setHasEnvPin(Boolean(data.hasEnvPin));
      if (online) {
        setWalkthroughOpen(false);
        const firstOnline = devs.find((d) => d.state === 'device');
        if (firstOnline) setSelectedSerial(firstOnline.serial);
      }
      if (data.error) setConnectionError(data.error);
    } catch (err) {
      setConnectionError(err instanceof Error ? err.message : 'Failed to reach ADB endpoint');
      setEmulatorOnline(false);
    } finally {
      setCheckingConnection(false);
    }
  }, [adbPath]);

  useEffect(() => {
    void checkConnection();
  }, [checkConnection]);

  const handlePinChange = (next: string) => {
    const clean = next.replace(/\D/g, '').slice(0, 8);
    setSnoopPin(clean);
    try {
      if (clean) sessionStorage.setItem('budgeter.snoopPin', clean);
      else sessionStorage.removeItem('budgeter.snoopPin');
    } catch {
      // ignore storage errors
    }
  };

  const handleStartEmulator = async () => {
    setStartingEmulator(true);
    setConnectionError(null);
    try {
      const res = await fetch('/api/adb/start-emulator', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adbPath,
          serial: selectedSerial,
          avdName: selectedAvd || undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        serial?: string;
        error?: string;
      };
      if (data.ok && data.serial) {
        setSelectedSerial(data.serial);
        setEmulatorOnline(true);
        setWalkthroughOpen(false);
        await checkConnection();
      } else if (data.error) {
        setConnectionError(data.error);
      }
    } catch (err) {
      setConnectionError(err instanceof Error ? err.message : 'Failed to start emulator');
    } finally {
      setStartingEmulator(false);
    }
  };

  const handleLaunchSnoop = async () => {
    setLaunchingSnoop(true);
    setInspectOpen(true);
    setConnectionError(null);
    try {
      const res = await fetch('/api/adb/launch-snoop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adbPath,
          serial: selectedSerial,
          pin: snoopPin,
          avdName: selectedAvd || undefined,
          autoStartEmulator: true,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        stage?: string;
        message?: string;
        serial?: string;
        emulatorStarted?: boolean;
        screenshotBase64?: string | null;
        visibleLabels?: string[];
        nodeCount?: number;
      };
      if (data.serial && data.stage !== 'emulator') {
        setSelectedSerial(data.serial);
        setEmulatorOnline(true);
        setWalkthroughOpen(false);
      }
      setInspectResult({
        screenshotBase64: data.screenshotBase64 ?? null,
        visibleLabels: data.visibleLabels ?? [],
        nodeCount: data.nodeCount ?? 0,
        message: data.ok ? data.message : undefined,
        error: data.ok === false ? data.message : undefined,
      });
    } catch (err) {
      setInspectResult({
        screenshotBase64: null,
        visibleLabels: [],
        nodeCount: 0,
        error: err instanceof Error ? err.message : 'Failed to launch Snoop',
      });
    } finally {
      setLaunchingSnoop(false);
    }
  };

  const handleInspectScreen = async () => {
    setInspectOpen(true);
    setInspecting(true);
    try {
      const res = await fetch('/api/adb/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adbPath, serial: selectedSerial }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        screenshotBase64?: string | null;
        visibleLabels?: string[];
        nodeCount?: number;
        error?: string;
      };
      setInspectResult({
        screenshotBase64: data.screenshotBase64 ?? null,
        visibleLabels: data.visibleLabels ?? [],
        nodeCount: data.nodeCount ?? 0,
        error: data.ok === false ? data.error : undefined,
      });
    } catch (err) {
      setInspectResult({
        screenshotBase64: null,
        visibleLabels: [],
        nodeCount: 0,
        error: err instanceof Error ? err.message : 'Inspect failed',
      });
    } finally {
      setInspecting(false);
    }
  };

  const applyServerBatchState = useCallback(
    (next: ServerBatchStatus) => {
      setBatchStatus(next);
      if (next.serial && next.status !== 'idle') {
        setSelectedSerial(next.serial);
      }

      const patches: Record<string, SnoopJobMeta> = {};
      for (const [jobId, res] of Object.entries(next.results ?? {})) {
        const existing = jobsRef.current.find((j) => j.id === jobId);
        if (!existing) continue;
        const nextErr = res.error ?? undefined;
        if (existing.status !== res.status || existing.lastError !== nextErr) {
          patches[jobId] = { status: res.status, lastError: nextErr };
        }
      }
      if (Object.keys(patches).length > 0) {
        onBatchUpdateJobMeta(patches);
      }
    },
    [onBatchUpdateJobMeta],
  );

  const pollBatchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/adb/batch/status');
      if (!res.ok) return;
      const data = (await res.json()) as ServerBatchStatus;
      applyServerBatchState(data);
    } catch {
      // ignore transient poll failures
    }
  }, [applyServerBatchState]);

  useEffect(() => {
    void pollBatchStatus();
  }, [pollBatchStatus]);

  const isBatchRunning =
    batchStatus?.status === 'running' || batchStatus?.status === 'awaiting-review';

  useEffect(() => {
    if (!isBatchRunning) return;
    const timer = setInterval(() => {
      void pollBatchStatus();
    }, 1200);
    return () => clearInterval(timer);
  }, [isBatchRunning, pollBatchStatus]);

  const handleStartBatch = async (singleJobId?: string) => {
    const ids = singleJobId
      ? [singleJobId]
      : pendingJobs.filter((j) => selectedJobIds.has(j.id)).map((j) => j.id);
    const batchJobs = ids
      .map((id) => jobs.find((j) => j.id === id))
      .filter((j): j is SnoopSyncJob => Boolean(j));
    if (batchJobs.length === 0) return;

    setDismissedRunId(null);
    setConnectionError(null);
    setBusyAction(true);
    try {
      const res = await fetch('/api/adb/batch/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobs: batchJobs,
          mode,
          adbPath,
          serial: selectedSerial,
          avdName: selectedAvd || undefined,
          pin: snoopPin,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        state?: ServerBatchStatus;
      };
      if (data.state) {
        applyServerBatchState(data.state);
      }
      if (data.ok === false && data.error) {
        setConnectionError(data.error);
      }
    } catch (err) {
      setConnectionError(err instanceof Error ? err.message : 'Failed to start background batch');
    } finally {
      setBusyAction(false);
    }
  };

  const sendBatchAction = async (
    type: 'confirm' | 'mark-done' | 'skip' | 'retry',
    includePin = false,
  ) => {
    setBusyAction(true);
    try {
      const res = await fetch('/api/adb/batch/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type,
          pin: includePin ? snoopPin : undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        state?: ServerBatchStatus;
      };
      if (data.state) {
        applyServerBatchState(data.state);
      }
      if (data.ok === false && data.error) {
        setConnectionError(data.error);
      }
    } catch (err) {
      setConnectionError(err instanceof Error ? err.message : 'Batch action failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleStopBatch = async () => {
    setBusyAction(true);
    try {
      const res = await fetch('/api/adb/batch/stop', { method: 'POST' });
      const data = (await res.json()) as { state?: ServerBatchStatus };
      if (data.state) {
        applyServerBatchState(data.state);
      }
    } catch {
      // ignore stop errors
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmReview = () => void sendBatchAction('confirm');

  const handleMarkReviewedStatus = (status: SnoopSyncStatus) =>
    void sendBatchAction(status === 'skipped' ? 'skip' : 'mark-done');

  const handleRetryReview = () => void sendBatchAction('retry', true);

  const handleDownloadQueueJson = () => {
    const content = serializeSyncQueueJson(pendingJobs);
    const blob = new Blob([content], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `snoop-sync-queue-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleClearDone = () => {
    const patches: Record<string, SnoopJobMeta> = {};
    for (const j of doneJobs) {
      patches[j.id] = { status: 'queued', lastError: undefined };
    }
    onBatchUpdateJobMeta(patches);
  };

  const reviewState = batchStatus?.status === 'awaiting-review' ? batchStatus.review : null;
  const activeReviewJob = reviewState
    ? jobs.find((j) => j.id === reviewState.jobId) ?? null
    : null;
  const showBatchBanner =
    Boolean(batchStatus) &&
    batchStatus!.status !== 'idle' &&
    batchStatus!.runId !== dismissedRunId &&
    (batchStatus!.status === 'running' ||
      batchStatus!.status === 'completed' ||
      batchStatus!.status === 'stopped' ||
      batchStatus!.status === 'error');
  const etaSeconds =
    batchStatus?.avgJobMs && batchStatus.remainingCount > 0
      ? Math.max(1, Math.round((batchStatus.avgJobMs * batchStatus.remainingCount) / 1000))
      : null;

  const selectedPendingCount = pendingJobs.filter((j) => selectedJobIds.has(j.id)).length;

  return (
    <div className="space-y-6">
      {/* 1. Collapsible Windows + WSL Emulator Setup Walkthrough */}
      <div className="rounded-xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70">
        <button
          onClick={() => setWalkthroughOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
        >
          <div className="flex items-center gap-2.5">
            <div className="rounded-lg bg-indigo-500/10 p-2 text-indigo-500">
              <Smartphone className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Android Emulator Walkthrough (Windows + WSL)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                4-step setup to run Snoop locally in Android Studio and bridge WSL via Windows{' '}
                <code>adb.exe</code>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                emulatorOnline
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {emulatorOnline ? `${selectedSerial} connected` : 'Setup guide'}
            </span>
            {walkthroughOpen ? (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronRight className="h-4 w-4 text-slate-400" />
            )}
          </div>
        </button>

        {walkthroughOpen && (
          <div className="grid grid-cols-1 gap-4 border-t border-slate-200/80 p-5 dark:border-slate-800/80 md:grid-cols-2">
            {/* Step 1 */}
            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-[11px] font-bold text-white">
                  1
                </span>
                Enable Windows Hypervisor (WHPX)
              </div>
              <ol className="mt-2.5 list-inside list-decimal space-y-1 text-xs text-slate-600 dark:text-slate-300">
                <li>
                  Press <strong>Win + R</strong>, type <code>optionalfeatures</code>, and press{' '}
                  <strong>Enter</strong>.
                </li>
                <li>
                  Tick <strong>Windows Hypervisor Platform</strong> and click <strong>OK</strong>{' '}
                  (restart if prompted).
                </li>
              </ol>
              <p className="mt-2.5 rounded bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                <strong>Verification:</strong> After restarting,{' '}
                <em>Windows Hypervisor Platform</em> remains ticked in the features list.
              </p>
            </div>

            {/* Step 2 */}
            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-[11px] font-bold text-white">
                  2
                </span>
                Create the Google Play Emulator on Windows
              </div>
              <ol className="mt-2.5 list-inside list-decimal space-y-1 text-xs text-slate-600 dark:text-slate-300">
                <li>
                  Install <strong>Android Studio</strong> on Windows and open{' '}
                  <strong>More Actions &gt; Virtual Device Manager</strong>.
                </li>
                <li>
                  Click <strong>+</strong>, pick <strong>Medium Phone</strong> (with the{' '}
                  <strong>Play Store</strong> icon), and choose <strong>API 35 with Google Play</strong>{' '}
                  (avoid plain AOSP).
                </li>
                <li>
                  Click <strong>Finish</strong>, then hit <strong>Play</strong> to boot the virtual
                  phone.
                </li>
              </ol>
              <p className="mt-2.5 rounded bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                <strong>Verification:</strong> The emulator boots to the home screen and shows the
                Google Play Store app.
              </p>
            </div>

            {/* Step 3 */}
            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-[11px] font-bold text-white">
                  3
                </span>
                Test Snoop Early
              </div>
              <ol className="mt-2.5 list-inside list-decimal space-y-1 text-xs text-slate-600 dark:text-slate-300">
                <li>
                  Open the <strong>Play Store</strong> inside the emulator, sign into a Google
                  account, and install <strong>Snoop</strong>.
                </li>
                <li>Open Snoop, sign in, and navigate to the Transactions feed.</li>
              </ol>
              <p className="mt-2.5 rounded bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                <strong>Verification:</strong> Snoop loads your account normally with no security or
                Play Integrity block.
              </p>
            </div>

            {/* Step 4 */}
            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-[11px] font-bold text-white">
                  4
                </span>
                Connect WSL to <code>emulator-5554</code>
              </div>
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                Invoke Windows&apos; <code>adb.exe</code> directly from WSL to avoid server-version
                mismatches:
              </p>
              <div className="mt-2 space-y-2">
                <div className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 dark:border-slate-700">
                  <span className="truncate">{ADB_TEST_CMD}</span>
                  <button
                    onClick={() => copyText('adb-test', ADB_TEST_CMD)}
                    className="shrink-0 rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
                    title="Copy command"
                  >
                    {copiedKey === 'adb-test' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
                <div className="flex items-start justify-between gap-2 rounded border border-slate-200 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 dark:border-slate-700">
                  <pre className="overflow-x-auto whitespace-pre-wrap break-all">{ADB_ALIAS_CMD}</pre>
                  <button
                    onClick={() => copyText('adb-alias', ADB_ALIAS_CMD)}
                    className="shrink-0 rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
                    title="Copy alias snippet"
                  >
                    {copiedKey === 'adb-alias' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
              <p className="mt-2 rounded bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                <strong>Verification:</strong> Running <code>adb devices</code> outputs{' '}
                <code>emulator-5554 device</code>.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* 2. Emulator Connection & Diagnostics Bar */}
      <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-1 flex-wrap items-end gap-3">
            <div className="min-w-[260px] flex-1">
              <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Windows ADB Path (WSL)
              </label>
              <input
                type="text"
                value={adbPath}
                onChange={(e) => onChangeAdbPath(e.target.value)}
                placeholder="/mnt/c/Users/<username>/AppData/Local/Android/Sdk/platform-tools/adb.exe"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-800 focus:border-emerald-500 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
              />
            </div>

            <div className="w-44">
              <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Target Device
              </label>
              <select
                aria-label="Target ADB device"
                value={selectedSerial}
                onChange={(e) => setSelectedSerial(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-emerald-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
              >
                {devices.length === 0 ? (
                  <option value="emulator-5554">emulator-5554</option>
                ) : (
                  devices.map((d) => (
                    <option key={d.serial} value={d.serial}>
                      {d.serial} ({d.state})
                    </option>
                  ))
                )}
              </select>
            </div>

            {avds.length > 0 && (
              <div className="w-52">
                <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Android AVD
                </label>
                <select
                  aria-label="Android Virtual Device"
                  value={selectedAvd}
                  onChange={(e) => setSelectedAvd(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-emerald-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
                >
                  {avds.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="w-40">
              <div className="mb-1 flex items-center justify-between gap-1">
                <label className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {hasEnvPin ? 'Snoop PIN' : 'Snoop PIN (session)'}
                </label>
                {hasEnvPin && (
                  <span
                    className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-emerald-600 dark:text-emerald-400"
                    title="Loaded from SNOOP_PIN in .env.local unless overridden here"
                  >
                    .env.local
                  </span>
                )}
              </div>
              <input
                type="password"
                inputMode="numeric"
                maxLength={8}
                autoComplete="off"
                value={snoopPin}
                onChange={(e) => handlePinChange(e.target.value)}
                placeholder={hasEnvPin ? 'From .env.local' : 'Enter 5-digit PIN'}
                title={
                  hasEnvPin
                    ? 'SNOOP_PIN from .env.local is used automatically; type here to override for this session'
                    : '5-digit Snoop PIN (stored in sessionStorage only — passed to emulator to unlock Snoop)'
                }
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-emerald-500 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                emulatorOnline
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  emulatorOnline ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              {emulatorOnline
                ? `${selectedSerial} online`
                : startingEmulator
                  ? 'Booting emulator…'
                  : avds.length > 0
                    ? 'Offline (auto-starts on Run)'
                    : 'Emulator not detected'}
            </span>

            <button
              onClick={() => void checkConnection()}
              disabled={checkingConnection}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingConnection ? 'animate-spin' : ''}`} />
              Test Connection
            </button>

            {!emulatorOnline && avds.length > 0 && (
              <button
                onClick={() => void handleStartEmulator()}
                disabled={startingEmulator}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-600 hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40 dark:text-emerald-400"
                title={`Boot ${selectedAvd || 'emulator'} in the background`}
              >
                <Play className="h-3.5 w-3.5" />
                {startingEmulator ? 'Booting…' : 'Start Emulator'}
              </button>
            )}

            <button
              onClick={() => void handleLaunchSnoop()}
              disabled={(!emulatorOnline && avds.length === 0) || launchingSnoop}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
              title="Auto-start emulator if needed, open Snoop, and unlock with session PIN"
            >
              <Smartphone className="h-3.5 w-3.5" />
              {launchingSnoop ? 'Opening…' : 'Open Snoop'}
            </button>

            <button
              onClick={() => void handleInspectScreen()}
              disabled={!emulatorOnline || inspecting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-1.5 text-xs font-medium text-indigo-600 hover:bg-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-40 dark:text-indigo-400"
            >
              <Eye className="h-3.5 w-3.5" />
              {inspecting ? 'Inspecting…' : 'Inspect Snoop Screen'}
            </button>
          </div>
        </div>

        {connectionError && (
          <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
            ADB check note: {connectionError}
          </p>
        )}

        {/* Screen Inspector Drawer */}
        {inspectOpen && inspectResult && (
          <div className="mt-4 grid grid-cols-1 gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950 md:grid-cols-12">
            <div className="md:col-span-4">
              <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200">
                <span>Live Emulator Capture</span>
                <button
                  onClick={() => setInspectOpen(false)}
                  className="text-[11px] text-slate-400 hover:text-slate-600"
                >
                  Close
                </button>
              </div>
              {inspectResult.screenshotBase64 ? (
                <img
                  src={`data:image/png;base64,${inspectResult.screenshotBase64}`}
                  alt="Emulator screenshot"
                  className="max-h-72 rounded-lg border border-slate-300 object-contain dark:border-slate-700"
                />
              ) : (
                <div className="rounded-lg border border-dashed border-slate-300 p-4 text-xs text-slate-500 dark:border-slate-700">
                  Screenshot unavailable (Snoop may set <code>FLAG_SECURE</code> on sensitive
                  screens — watch the Android Studio window directly).
                </div>
              )}
            </div>
            <div className="md:col-span-8">
              <div className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                Accessibility Labels Detected ({inspectResult.nodeCount} UI nodes)
              </div>
              {inspectResult.message && (
                <p className="mb-2 text-xs text-emerald-600 dark:text-emerald-400">
                  {inspectResult.message}
                </p>
              )}
              {inspectResult.error && (
                <p className="mb-2 text-xs text-rose-500">{inspectResult.error}</p>
              )}
              <div className="flex flex-wrap gap-1.5">
                {inspectResult.visibleLabels.map((lbl) => (
                  <span
                    key={lbl}
                    className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
                  >
                    {lbl}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 3a. Server-Side Background Batch Banner */}
      {showBatchBanner && batchStatus && (
        <div
          className={`rounded-xl border p-4 shadow-sm ${
            batchStatus.status === 'running'
              ? 'border-indigo-500/40 bg-indigo-500/5 dark:bg-indigo-950/20'
              : batchStatus.status === 'completed'
                ? 'border-emerald-500/40 bg-emerald-500/5 dark:bg-emerald-950/20'
                : 'border-amber-500/40 bg-amber-500/5 dark:bg-amber-950/20'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  {batchStatus.status === 'running'
                    ? 'Background Batch Running on Local Server'
                    : batchStatus.status === 'completed'
                      ? 'Background Batch Completed'
                      : batchStatus.status === 'stopped'
                        ? 'Background Batch Stopped'
                        : 'Background Batch Error'}
                </span>
                <span className="rounded-full bg-slate-200/80 px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {batchStatus.completedCount} / {batchStatus.totalJobs} done
                </span>
                {batchStatus.avgJobMs !== null && (
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                    ~{(batchStatus.avgJobMs / 1000).toFixed(1)}s/job
                    {etaSeconds !== null ? ` · ~${etaSeconds}s left` : ''}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {batchStatus.currentJob ? `${batchStatus.currentJob.merchant}: ` : ''}
                {batchStatus.currentMessage}
                {batchStatus.status === 'running' && (
                  <span className="ml-2 text-slate-400">
                    (Safe to switch tabs or close this browser tab)
                  </span>
                )}
              </p>
            </div>

            {batchStatus.status === 'running' ? (
              <button
                onClick={() => void handleStopBatch()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-rose-600"
              >
                <Square className="h-3.5 w-3.5" />
                Stop Batch
              </button>
            ) : (
              <button
                onClick={() => setDismissedRunId(batchStatus.runId)}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Dismiss
              </button>
            )}
          </div>
          {batchStatus.totalJobs > 0 && (
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className={`h-full transition-all duration-300 ${
                  batchStatus.status === 'error' ? 'bg-rose-500' : 'bg-emerald-500'
                }`}
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      ((batchStatus.completedCount +
                        batchStatus.failedCount +
                        batchStatus.skippedCount) /
                        batchStatus.totalJobs) *
                        100,
                    ),
                  )}%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* 3b. Active Human-in-the-Loop Review Card (shown when paused for review) */}
      {activeReviewJob && reviewState && (
        <div className="rounded-xl border-2 border-indigo-500/60 bg-white p-5 shadow-md dark:bg-slate-900">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                  <Sparkles className="h-3 w-3" />
                  Human Review Required · {Math.max(0, (batchStatus?.remainingCount ?? 1) - 1)}{' '}
                  remaining in batch
                </span>
                <span className="font-mono text-[11px] text-slate-400">
                  stage: {reviewState.stage}
                </span>
              </div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {activeReviewJob.merchant}:{' '}
                <span className="text-slate-500">{activeReviewJob.fromCategory}</span> →{' '}
                <span className="text-emerald-500">{activeReviewJob.toCategory}</span>
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {activeReviewJob.scope === 'merchant-all'
                  ? `Merchant-wide ("Apply to all" covers ${activeReviewJob.txIds.length} transactions)`
                  : 'Single transaction only'}{' '}
                · Sample: {activeReviewJob.sampleDate} (
                {formatCurrency(activeReviewJob.sampleAmount, privacy)}) ·{' '}
                {activeReviewJob.accountName}
              </p>
              <div
                className={`mt-2 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs ${
                  reviewState.ok
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                }`}
              >
                {reviewState.ok ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                )}
                <span>{reviewState.message}</span>
              </div>
              {!reviewState.ok && reviewState.stage === 'locked' && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={8}
                    autoComplete="off"
                    value={snoopPin}
                    onChange={(e) => handlePinChange(e.target.value)}
                    placeholder="Enter 5-digit PIN"
                    className="w-40 rounded-lg border border-amber-400/70 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-amber-500/50 dark:bg-slate-950 dark:text-slate-200"
                  />
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Session-only PIN, then click <strong>Retry Prepare</strong>
                  </span>
                </div>
              )}
            </div>

            {reviewState.screenshotBase64 && (
              <img
                src={`data:image/png;base64,${reviewState.screenshotBase64}`}
                alt="Snoop screen preview"
                className="max-h-44 rounded-lg border border-slate-200 object-contain dark:border-slate-700"
              />
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              disabled={busyAction || !reviewState.ok}
              onClick={() => void handleConfirmReview()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Check className="h-3.5 w-3.5" />
              {busyAction ? 'Applying…' : 'Confirm & Apply in Snoop'}
            </button>

            <button
              disabled={busyAction}
              onClick={() => handleMarkReviewedStatus('done')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-2 text-xs font-medium text-white hover:bg-sky-600 disabled:opacity-40"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Mark Done Manually
            </button>

            <button
              disabled={busyAction}
              onClick={handleRetryReview}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retry Prepare
            </button>

            <button
              disabled={busyAction}
              onClick={() => handleMarkReviewedStatus('skipped')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 px-3 py-2 text-xs font-medium text-amber-600 hover:bg-amber-500/10 dark:text-amber-400"
            >
              <SkipForward className="h-3.5 w-3.5" />
              Skip
            </button>

            <button
              onClick={() => void handleStopBatch()}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 py-2 text-xs font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
            >
              <Square className="h-3.5 w-3.5" />
              Stop Batch
            </button>
          </div>
        </div>
      )}

      {/* 4. Batch Queue Controls & Queue Table */}
      <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Snoop Sync Batch Queue
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {pendingJobs.length} queued job{pendingJobs.length === 1 ? '' : 's'} covering{' '}
              {totalTxCovered.toLocaleString()} transactions · multi-row merchants collapse into 1
              &ldquo;Apply to all&rdquo; action
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Execution Mode Selector */}
            <div className="flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-800">
              {(
                [
                  ['review', 'Step & Review'],
                  ['guided', 'Guided Search'],
                  ['auto', 'Auto Batch'],
                ] as [SnoopExecutionMode, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setMode(id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    mode === id
                      ? 'bg-indigo-500 text-white'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {isBatchRunning ? (
              <button
                onClick={() => void handleStopBatch()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-rose-600"
              >
                <Square className="h-3.5 w-3.5" />
                Stop Batch
              </button>
            ) : (
              <button
                disabled={(!emulatorOnline && avds.length === 0) || selectedPendingCount === 0}
                onClick={() => void handleStartBatch()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-colors hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
                title={
                  emulatorOnline
                    ? 'Execute selected jobs on the emulator with human review'
                    : avds.length > 0
                      ? `Will auto-start ${selectedAvd || 'emulator'} and run selected jobs`
                      : 'No emulator AVD found — start emulator-5554 and click Test Connection first'
                }
              >
                <Play className="h-3.5 w-3.5" />
                Run Batch ({selectedPendingCount})
              </button>
            )}

            <button
              disabled={pendingJobs.length === 0}
              onClick={handleDownloadQueueJson}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              Queue JSON
            </button>

            <button
              onClick={() =>
                copyText(
                  'cli',
                  `node scripts/snoop-sync.mjs --queue snoop-sync-queue.json --device ${selectedSerial} --mode ${mode}`,
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800"
              title="Copy standalone CLI command"
            >
              <Terminal className="h-3.5 w-3.5" />
              {copiedKey === 'cli' ? 'Copied CLI' : 'CLI Cmd'}
            </button>

            {doneJobs.length > 0 && (
              <button
                onClick={handleClearDone}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-400 dark:hover:bg-slate-800"
                title="Re-queue all done/skipped jobs"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Re-queue Done ({doneJobs.length})
              </button>
            )}
          </div>
        </div>

        {/* View filter tabs */}
        <div className="mt-4 flex items-center gap-1.5">
          {(
            [
              ['pending', `Pending (${pendingJobs.length})`],
              ['done', `Done / Skipped (${doneJobs.length})`],
              ['all', `All (${jobs.length})`],
            ] as [QueueViewFilter, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setViewFilter(id)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                viewFilter === id
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {jobs.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No Snoop fixes queued yet. Accept suggestions in <strong>Category Fixer</strong> to
              populate this batch queue.
            </p>
            <button
              onClick={onOpenFixer}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-600"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Go to Category Fixer →
            </button>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="w-8 pb-2.5 pr-2">
                    <input
                      type="checkbox"
                      aria-label="Select all pending jobs"
                      checked={
                        pendingJobs.length > 0 && selectedPendingCount === pendingJobs.length
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedJobIds(new Set(pendingJobs.map((j) => j.id)));
                        } else {
                          setSelectedJobIds(new Set());
                        }
                      }}
                      className="rounded border-slate-300 text-emerald-500 focus:ring-emerald-500"
                    />
                  </th>
                  <th className="pb-2.5 pr-3 font-medium">Merchant & Sample</th>
                  <th className="pb-2.5 pr-3 font-medium">Current → Target Snoop Category</th>
                  <th className="pb-2.5 pr-3 font-medium">Scope</th>
                  <th className="pb-2.5 pr-3 font-medium">Status</th>
                  <th className="pb-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {visibleJobs.map((job) => {
                  const isTerminal = job.status === 'done' || job.status === 'skipped';
                  const isSelected = selectedJobIds.has(job.id);
                  const isMerchantAll = job.scope === 'merchant-all';

                  return (
                    <tr
                      key={job.id}
                      className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/30"
                    >
                      <td className="py-2.5 pr-2">
                        {!isTerminal && (
                          <input
                            type="checkbox"
                            aria-label={`Select ${job.merchant}`}
                            checked={isSelected}
                            onChange={(e) => {
                              setSelectedJobIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(job.id);
                                else next.delete(job.id);
                                return next;
                              });
                            }}
                            className="rounded border-slate-300 text-emerald-500 focus:ring-emerald-500"
                          />
                        )}
                      </td>
                      <td className="max-w-[240px] py-2.5 pr-3">
                        <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                          {job.merchant}
                        </div>
                        <div className="truncate text-[11px] text-slate-400">
                          {job.sampleDate} · {formatCurrency(job.sampleAmount, privacy)} ·{' '}
                          {job.accountName}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: getCategoryColor(job.fromCategory) }}
                            />
                            {job.fromCategory}
                          </span>
                          <span className="text-slate-400">→</span>
                          <select
                            aria-label={`Target Snoop category for ${job.merchant}`}
                            value={job.toCategory}
                            onChange={(e) => onChangeJobTargetCategory(job, e.target.value)}
                            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          >
                            {SNOOP_CATEGORIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <button
                          onClick={() =>
                            onUpdateJobMeta(job.id, {
                              scope: isMerchantAll ? 'single-tx' : 'merchant-all',
                            })
                          }
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                            isMerchantAll
                              ? 'bg-indigo-500/15 text-indigo-600 hover:bg-indigo-500/25 dark:text-indigo-400'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                          title="Click to toggle between Merchant-Wide (Apply to All) and Single Transaction"
                        >
                          {isMerchantAll
                            ? `Merchant (All · ${job.txIds.length}×)`
                            : `Single Txn (${job.txIds.length})`}
                        </button>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                            job.status === 'done'
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : job.status === 'awaiting-review'
                                ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
                                : job.status === 'failed'
                                  ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                  : job.status === 'skipped'
                                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                          title={job.lastError}
                        >
                          {job.status}
                        </span>
                      </td>
                      <td className="whitespace-nowrap py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {!isTerminal ? (
                            <>
                              <button
                                disabled={(!emulatorOnline && avds.length === 0) || isBatchRunning}
                                onClick={() => handleStartBatch(job.id)}
                                className="inline-flex items-center gap-1 rounded bg-emerald-500 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-35"
                                title="Run this job in Snoop (auto-starts emulator if needed)"
                              >
                                <Play className="h-3 w-3" />
                                Run
                              </button>
                              <button
                                onClick={() => onUpdateJobMeta(job.id, { status: 'done' })}
                                className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                                title="Mark done manually"
                              >
                                Done
                              </button>
                              <button
                                onClick={() => onUpdateJobMeta(job.id, { status: 'skipped' })}
                                className="rounded px-1.5 py-1 text-[11px] text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
                                title="Skip job"
                              >
                                Skip
                              </button>
                            </>
                          ) : (
                            <button
                              onClick={() =>
                                onUpdateJobMeta(job.id, { status: 'queued', lastError: undefined })
                              }
                              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Re-queue
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
