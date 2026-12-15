import {
  captureScreenshotBase64,
  cleanupAfterBatch,
  confirmSnoopJob,
  launchSnoop,
  prepareSnoopJob,
  resolveAdbBinary,
} from './snoopAdb.mjs';

const DEFAULT_DEPS = {
  resolveAdbBinary,
  launchSnoop,
  prepareSnoopJob,
  confirmSnoopJob,
  cleanupAfterBatch,
  captureScreenshotBase64,
};

function createIdleState() {
  return {
    runId: null,
    status: 'idle', // 'idle' | 'running' | 'awaiting-review' | 'completed' | 'stopped' | 'error'
    mode: 'review',
    serial: 'emulator-5554',
    adbPath: '',
    avdName: '',
    startedAt: null,
    updatedAt: null,
    finishedAt: null,
    totalJobs: 0,
    completedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    remainingCount: 0,
    avgJobMs: null,
    currentJobId: null,
    currentJob: null,
    currentStage: '',
    currentMessage: '',
    review: null,
    results: {},
  };
}

/**
 * Creates a server-side background batch runner so Snoop sync queues execute cleanly
 * in Node even when the user switches tabs or closes the browser.
 */
export function createSnoopBatchRunner(customDeps = {}) {
  const deps = { ...DEFAULT_DEPS, ...customDeps };
  let state = createIdleState();
  let runSeq = 0;
  let stopRequested = false;
  let effectivePin = '';
  let activeJobs = [];
  let completedDurations = [];
  let activeRunPromise = null;
  let pendingDecision = null; // { jobId, resolve }

  const touch = () => {
    state.updatedAt = Date.now();
  };

  const recalcCounts = () => {
    let done = 0;
    let failed = 0;
    let skipped = 0;
    for (const r of Object.values(state.results)) {
      if (r.status === 'done') done += 1;
      else if (r.status === 'failed') failed += 1;
      else if (r.status === 'skipped') skipped += 1;
    }
    state.completedCount = done;
    state.failedCount = failed;
    state.skippedCount = skipped;
    state.remainingCount = Math.max(0, state.totalJobs - done - failed - skipped);
    if (completedDurations.length > 0) {
      const sum = completedDurations.reduce((a, b) => a + b, 0);
      state.avgJobMs = Math.round(sum / completedDurations.length);
    }
  };

  const getStatus = () => ({
    ...state,
    review: state.review ? { ...state.review } : null,
    results: { ...state.results },
  });

  const waitForDecision = (jobId) =>
    new Promise((resolve) => {
      pendingDecision = { jobId, resolve };
    });

  const recordTerminal = (jobId, status, extra = {}) => {
    state.results[jobId] = {
      jobId,
      status,
      durationMs: extra.durationMs ?? null,
      message: extra.message ?? '',
      error: extra.error,
    };
    recalcCounts();
    touch();
  };

  const executeRun = async (runId) => {
    let activeSerial = state.serial;
    const adbPath = state.adbPath;

    try {
      state.currentStage = 'launch';
      state.currentMessage = 'Ensuring emulator is booted and Snoop is unlocked…';
      touch();

      const launchRes = await deps.launchSnoop(adbPath, activeSerial, effectivePin, {
        avdName: state.avdName || undefined,
        autoStartEmulator: true,
      });

      if (stopRequested || state.runId !== runId) return;

      activeSerial = launchRes.serial || activeSerial;
      state.serial = activeSerial;

      if (!launchRes.ok) {
        if (launchRes.stage === 'locked' && activeJobs.length > 0) {
          // Pause on first job for PIN entry rather than failing the whole batch
          const firstJob = activeJobs[0];
          state.status = 'awaiting-review';
          state.currentJobId = firstJob.id;
          state.currentJob = firstJob;
          state.currentStage = 'locked';
          state.currentMessage = launchRes.message;
          state.review = {
            jobId: firstJob.id,
            stage: 'locked',
            message: launchRes.message,
            targetBounds: null,
            screenshotBase64: launchRes.screenshotBase64 ?? null,
            visibleLabels: [],
            ok: false,
          };
          touch();

          const decision = await waitForDecision(firstJob.id);
          state.review = null;
          if (stopRequested || state.runId !== runId || decision?.type === 'stop') {
            return;
          }
          if (decision?.type === 'skip') {
            recordTerminal(firstJob.id, 'skipped', { message: 'Skipped by user.' });
            activeJobs = activeJobs.slice(1);
          } else if (decision?.type === 'mark-done') {
            recordTerminal(firstJob.id, 'done', { message: 'Marked done manually.' });
            activeJobs = activeJobs.slice(1);
          }
          // 'retry' falls through into loop with updated effectivePin
        } else {
          state.status = 'error';
          state.currentStage = launchRes.stage || 'emulator';
          state.currentMessage = launchRes.message || 'Failed to launch Snoop.';
          state.finishedAt = Date.now();
          touch();
          return;
        }
      }

      for (let idx = 0; idx < activeJobs.length; idx++) {
        if (stopRequested || state.runId !== runId) break;

        const job = activeJobs[idx];
        const jobStart = Date.now();
        const isLast = idx === activeJobs.length - 1;
        state.status = 'running';
        state.currentJobId = job.id;
        state.currentJob = job;
        state.currentStage = 'prepare';
        state.currentMessage = `Finding ${job.merchant} in Snoop…`;
        state.review = null;
        state.results[job.id] = { jobId: job.id, status: 'running', durationMs: null, message: '' };
        touch();

        let retryThisJob = true;
        while (retryThisJob) {
          retryThisJob = false;
          if (stopRequested || state.runId !== runId) break;

          const prep = await deps.prepareSnoopJob(adbPath, activeSerial, job, state.mode, effectivePin, {
            avdName: state.avdName || undefined,
            autoStartEmulator: true,
            skipLaunchCheck: idx > 0,
            skipScreenshot: state.mode === 'auto',
          });

          if (stopRequested || state.runId !== runId) break;
          if (prep.serial && prep.stage !== 'emulator') {
            activeSerial = prep.serial;
            state.serial = activeSerial;
          }

          if (state.mode === 'auto' && prep.ok && prep.targetNode?.bounds) {
            state.currentStage = 'confirm';
            state.currentMessage = `Applying "${job.toCategory}" to ${job.merchant}…`;
            touch();

            const conf = await deps.confirmSnoopJob(
              adbPath,
              activeSerial,
              job,
              prep.targetNode.bounds,
              { skipScreenshot: true, keepSearchOpen: !isLast },
            );

            if (stopRequested || state.runId !== runId) break;

            if (conf.ok) {
              const durationMs = Date.now() - jobStart;
              completedDurations.push(durationMs);
              state.currentMessage = conf.message;
              recordTerminal(job.id, 'done', { durationMs, message: conf.message });
              break;
            }

            // Auto confirm paused on ambiguity — capture screenshot & request human review
            let shot = conf.screenshotBase64 ?? prep.screenshotBase64 ?? null;
            if (!shot && deps.captureScreenshotBase64) {
              shot = await deps.captureScreenshotBase64(adbPath, activeSerial);
            }
            state.status = 'awaiting-review';
            state.currentStage = 'confirm-paused';
            state.currentMessage = conf.message;
            state.review = {
              jobId: job.id,
              stage: 'confirm-paused',
              message: conf.message,
              targetBounds: prep.targetNode.bounds,
              screenshotBase64: shot,
              visibleLabels: conf.visibleLabels ?? prep.visibleLabels ?? [],
              ok: false,
            };
          } else {
            // Human review required (review mode, guided mode, or prepare ambiguity/lock)
            let shot = prep.screenshotBase64 ?? null;
            if (!shot && deps.captureScreenshotBase64) {
              shot = await deps.captureScreenshotBase64(adbPath, activeSerial);
            }
            state.status = 'awaiting-review';
            state.currentStage = prep.stage;
            state.currentMessage = prep.message;
            state.review = {
              jobId: job.id,
              stage: prep.stage,
              message: prep.message,
              targetBounds: prep.targetNode?.bounds ?? null,
              screenshotBase64: shot,
              visibleLabels: prep.visibleLabels ?? [],
              ok: prep.ok,
            };
          }

          state.results[job.id] = {
            jobId: job.id,
            status: 'awaiting-review',
            durationMs: null,
            message: state.currentMessage,
            error: state.review?.ok ? undefined : state.currentMessage,
          };
          touch();

          // Wait for human action from frontend
          while (state.status === 'awaiting-review' && !stopRequested && state.runId === runId) {
            const decision = await waitForDecision(job.id);
            if (stopRequested || state.runId !== runId || decision?.type === 'stop') {
              break;
            }

            if (decision?.type === 'skip') {
              state.review = null;
              recordTerminal(job.id, 'skipped', { message: 'Skipped by user.' });
              break;
            }

            if (decision?.type === 'mark-done') {
              const durationMs = Date.now() - jobStart;
              completedDurations.push(durationMs);
              state.review = null;
              recordTerminal(job.id, 'done', { durationMs, message: 'Marked done manually.' });
              break;
            }

            if (decision?.type === 'retry') {
              state.review = null;
              state.status = 'running';
              retryThisJob = true;
              break;
            }

            if (decision?.type === 'confirm') {
              state.status = 'running';
              state.currentStage = 'confirm';
              state.currentMessage = `Applying "${job.toCategory}" to ${job.merchant}…`;
              touch();

              const bounds = state.review?.targetBounds ?? undefined;
              const conf = await deps.confirmSnoopJob(adbPath, activeSerial, job, bounds, {
                skipScreenshot: false,
                keepSearchOpen: !isLast,
              });

              if (stopRequested || state.runId !== runId) break;

              if (conf.ok) {
                const durationMs = Date.now() - jobStart;
                completedDurations.push(durationMs);
                state.review = null;
                state.currentMessage = conf.message;
                recordTerminal(job.id, 'done', { durationMs, message: conf.message });
                break;
              }

              // Remain paused in awaiting-review with confirm error
              state.status = 'awaiting-review';
              state.currentStage = 'confirm-paused';
              state.currentMessage = conf.message;
              state.review = {
                jobId: job.id,
                stage: 'confirm-paused',
                message: conf.message,
                targetBounds: bounds ?? null,
                screenshotBase64: conf.screenshotBase64 ?? state.review?.screenshotBase64 ?? null,
                visibleLabels: conf.visibleLabels ?? state.review?.visibleLabels ?? [],
                ok: false,
              };
              touch();
            }
          }
        }
      }

      if (stopRequested) {
        state.status = 'stopped';
        state.currentMessage = 'Batch stopped by user.';
      } else if (state.runId === runId && state.status !== 'error') {
        state.status = 'completed';
        state.currentStage = 'done';
        state.currentMessage = `Completed ${state.completedCount}/${state.totalJobs} job${state.totalJobs === 1 ? '' : 's'}.`;
      }
    } catch (err) {
      if (!stopRequested && state.runId === runId) {
        state.status = 'error';
        state.currentStage = 'error';
        state.currentMessage = err instanceof Error ? err.message : 'Batch execution error';
      }
    } finally {
      if (state.runId === runId) {
        try {
          await deps.cleanupAfterBatch(adbPath, activeSerial);
        } catch {
          // best-effort UI cleanup back to All Transactions
        }
        state.currentJobId = null;
        state.currentJob = null;
        state.review = null;
        state.finishedAt = Date.now();
        recalcCounts();
        touch();
      }
    }
  };

  const start = ({ jobs, mode = 'review', adbPath = '', serial = 'emulator-5554', avdName = '', pin = '' }) => {
    if (state.status === 'running' || state.status === 'awaiting-review') {
      return { ok: false, error: 'A background batch is already active. Stop it before starting another.', state: getStatus() };
    }
    if (!Array.isArray(jobs) || jobs.length === 0) {
      return { ok: false, error: 'No jobs queued.', state: getStatus() };
    }

    runSeq += 1;
    const runId = `batch-${Date.now()}-${runSeq}`;
    stopRequested = false;
    pendingDecision = null;
    effectivePin = String(pin ?? '').trim();
    activeJobs = jobs.map((j) => ({ ...j }));
    completedDurations = [];

    state = {
      ...createIdleState(),
      runId,
      status: 'running',
      mode,
      serial: String(serial || 'emulator-5554').trim() || 'emulator-5554',
      adbPath: deps.resolveAdbBinary(adbPath),
      avdName: String(avdName || '').trim(),
      startedAt: Date.now(),
      updatedAt: Date.now(),
      totalJobs: activeJobs.length,
      remainingCount: activeJobs.length,
      currentStage: 'queued',
      currentMessage: `Queued ${activeJobs.length} job${activeJobs.length === 1 ? '' : 's'} (${mode} mode)…`,
    };

    activeRunPromise = executeRun(runId);
    return { ok: true, state: getStatus() };
  };

  const action = ({ type, pin } = {}) => {
    if (state.status !== 'awaiting-review' || !pendingDecision) {
      return { ok: false, error: 'No paused review job to act on.', state: getStatus() };
    }
    if (typeof pin === 'string' && pin.trim()) {
      effectivePin = pin.trim();
    }
    const { resolve } = pendingDecision;
    pendingDecision = null;
    resolve({ type });
    return { ok: true, state: getStatus() };
  };

  const stop = () => {
    if (state.status !== 'running' && state.status !== 'awaiting-review') {
      return { ok: true, state: getStatus() };
    }
    stopRequested = true;
    state.status = 'stopped';
    state.currentMessage = 'Stopping batch…';
    if (state.currentJobId && state.results[state.currentJobId]?.status !== 'done') {
      state.results[state.currentJobId] = {
        jobId: state.currentJobId,
        status: 'queued',
        durationMs: null,
        message: 'Stopped before completion.',
      };
    }
    state.review = null;
    touch();
    if (pendingDecision) {
      const { resolve } = pendingDecision;
      pendingDecision = null;
      resolve({ type: 'stop' });
    }
    return { ok: true, state: getStatus() };
  };

  return {
    start,
    action,
    stop,
    getStatus,
    waitForRun: () => activeRunPromise,
  };
}
