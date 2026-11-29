import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckCheck,
  Download,
  KeyRound,
  RotateCcw,
  Smartphone,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import type { CategorySuggestion, MonthHygieneStat, Transaction } from '../types';
import {
  buildHistoricalSuggestions,
  buildMerchantTaxonomy,
  computeMonthHygiene,
  serializeSnoopCsv,
  SNOOP_CATEGORIES,
} from '../data/fixer';
import { formatCurrency, getCategoryColor } from '../utils/format';

interface CategoryFixerPanelProps {
  transactions: Transaction[];
  overrides: Record<string, string>;
  onApplyOverride: (txId: string, category: string) => void;
  onApplyBatchOverrides: (batch: Record<string, string>) => void;
  onResetOverrides: () => void;
  onOpenSnoopSync?: () => void;
  privacy: boolean;
}

type QueueFilter = 'all-issues' | 'general-only' | 'history-matches' | 'needs-ai';
type ConfidenceFilter = 'all' | '100' | 'high' | 'low' | 'none';
type SortKey = 'confidence' | 'date' | 'merchant' | 'amount' | 'current';
type GeminiModel = 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite';

const BATCH_SIZE = 35;

export function CategoryFixerPanel({
  transactions,
  overrides,
  onApplyOverride,
  onApplyBatchOverrides,
  onResetOverrides,
  onOpenSnoopSync,
  privacy,
}: CategoryFixerPanelProps) {
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all-issues');
  const [confidenceFilter, setConfidenceFilter] = useState<ConfidenceFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('confidence');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [visibleLimit, setVisibleLimit] = useState<number>(50);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());
  const [aiSuggestions, setAiSuggestions] = useState<Map<string, CategorySuggestion>>(
    () => new Map(),
  );
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});

  // Gemini API config & run state
  const [serverKeyConfigured, setServerKeyConfigured] = useState<boolean>(false);
  const [sessionApiKey, setSessionApiKey] = useState<string>(() => {
    try {
      return sessionStorage.getItem('budgeter.geminiKey') ?? '';
    } catch {
      return '';
    }
  });
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [model, setModel] = useState<GeminiModel>('gemini-4-hydrogen');
  const [isRunningAi, setIsRunningAi] = useState(false);
  const [aiProgress, setAiProgress] = useState<{ done: number; total: number } | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    fetch('/api/gemini-status')
      .then((r) => (r.ok ? r.json() : { configured: false }))
      .then((d: { configured?: boolean }) => setServerKeyConfigured(Boolean(d.configured)))
      .catch(() => setServerKeyConfigured(false));
  }, []);

  const { rules, categoryExamples } = useMemo(
    () => buildMerchantTaxonomy(transactions),
    [transactions],
  );

  const monthHygiene = useMemo<MonthHygieneStat[]>(
    () => computeMonthHygiene(transactions, rules),
    [transactions, rules],
  );

  const historicalSuggestions = useMemo(
    () => buildHistoricalSuggestions(transactions, true),
    [transactions],
  );

  // Merge Tier-1 (history) and Tier-2 (Gemini) suggestions
  const mergedSuggestions = useMemo(() => {
    const map = new Map<string, CategorySuggestion>(historicalSuggestions);
    for (const [id, sug] of aiSuggestions.entries()) {
      map.set(id, sug);
    }
    return map;
  }, [historicalSuggestions, aiSuggestions]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'merchant' || key === 'current' ? 'asc' : 'desc');
    }
  };

  // Build candidate rows for the active month & queue filter
  const baseQueueRows = useMemo(() => {
    const list: { tx: Transaction; suggestion?: CategorySuggestion }[] = [];

    for (const tx of transactions) {
      if (tx.isTransfer) continue;
      if (dismissedIds.has(tx.id)) continue;
      if (selectedMonth !== 'ALL' && tx.yearMonth !== selectedMonth) continue;

      const isGeneral = tx.category === 'General' || tx.category === 'Uncategorised';
      const sug = mergedSuggestions.get(tx.id);
      const hasActionableSuggestion = sug && sug.suggestedCategory !== tx.category;

      if (queueFilter === 'general-only') {
        if (isGeneral) list.push({ tx, suggestion: hasActionableSuggestion ? sug : undefined });
      } else if (queueFilter === 'history-matches') {
        if (hasActionableSuggestion && sug.source === 'history') {
          list.push({ tx, suggestion: sug });
        }
      } else if (queueFilter === 'needs-ai') {
        if (isGeneral && !hasActionableSuggestion) {
          list.push({ tx });
        }
      } else {
        // all-issues: anything in General OR anything with an actionable suggestion
        if (isGeneral || hasActionableSuggestion) {
          list.push({ tx, suggestion: hasActionableSuggestion ? sug : undefined });
        }
      }
    }

    return list;
  }, [transactions, dismissedIds, selectedMonth, queueFilter, mergedSuggestions]);

  // Apply fidelity filter and user-selected sort
  const queueRows = useMemo(() => {
    const filtered = baseQueueRows.filter(({ suggestion }) => {
      if (confidenceFilter === 'all') return true;
      if (confidenceFilter === '100') return Boolean(suggestion && suggestion.confidence >= 0.999);
      if (confidenceFilter === 'high') {
        return Boolean(
          suggestion && suggestion.confidence >= 0.85 && suggestion.confidence < 0.999,
        );
      }
      if (confidenceFilter === 'low') return Boolean(suggestion && suggestion.confidence < 0.85);
      return !suggestion;
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'date') {
        cmp = a.tx.date.localeCompare(b.tx.date);
      } else if (sortKey === 'merchant') {
        cmp = a.tx.merchant.localeCompare(b.tx.merchant, undefined, { sensitivity: 'base' });
      } else if (sortKey === 'amount') {
        cmp = Math.abs(a.tx.amount) - Math.abs(b.tx.amount);
      } else if (sortKey === 'current') {
        cmp = a.tx.category.localeCompare(b.tx.category, undefined, { sensitivity: 'base' });
      } else {
        const aConf = a.suggestion ? a.suggestion.confidence : -1;
        const bConf = b.suggestion ? b.suggestion.confidence : -1;
        cmp = aConf - bConf;
      }
      if (cmp !== 0) return cmp * dir;
      // Tie-breaker: newest date first
      return a.tx.date < b.tx.date ? 1 : a.tx.date > b.tx.date ? -1 : 0;
    });
  }, [baseQueueRows, confidenceFilter, sortKey, sortDir]);

  const uncleanedMonthsCount = useMemo(
    () => monthHygiene.filter((m) => m.status === 'uncleaned').length,
    [monthHygiene],
  );

  const highConfidenceSuggestions = useMemo(
    () =>
      queueRows.filter(
        (r) =>
          r.suggestion &&
          r.suggestion.confidence >= 0.85 &&
          r.suggestion.suggestedCategory !== r.tx.category,
      ),
    [queueRows],
  );

  const unresolvedGeneralRows = useMemo(
    () =>
      baseQueueRows.filter(
        (r) =>
          (r.tx.category === 'General' || r.tx.category === 'Uncategorised') &&
          !r.suggestion,
      ),
    [baseQueueRows],
  );

  const handleSaveSessionKey = (val: string) => {
    setSessionApiKey(val);
    try {
      if (val) sessionStorage.setItem('budgeter.geminiKey', val);
      else sessionStorage.removeItem('budgeter.geminiKey');
    } catch {
      // ignore storage errors
    }
  };

  const handleRunGemini = async (maxItems = BATCH_SIZE) => {
    const targets = unresolvedGeneralRows.slice(0, maxItems).map((r) => r.tx);
    if (targets.length === 0) return;

    setAiError(null);
    setIsRunningAi(true);
    setAiProgress({ done: 0, total: targets.length });
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      for (let i = 0; i < targets.length; i += BATCH_SIZE) {
        if (controller.signal.aborted) break;
        const batch = targets.slice(i, i + BATCH_SIZE);
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (sessionApiKey.trim()) {
          headers['x-gemini-api-key'] = sessionApiKey.trim();
        }

        const res = await fetch('/api/gemini-suggest', {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            model,
            categories: [...SNOOP_CATEGORIES],
            categoryExamples,
            transactions: batch.map((t) => ({
              id: t.id,
              date: t.date,
              merchant: t.merchant,
              description: t.description,
              amount: t.amount,
              accountProvider: t.accountProvider,
              currentCategory: t.category,
            })),
          }),
        });

        const data = (await res.json()) as {
          error?: string;
          suggestions?: {
            txId: string;
            suggestedCategory: string;
            confidence: number;
            reason: string;
          }[];
        };

        if (!res.ok) {
          throw new Error(data.error || `Request failed (${res.status})`);
        }

        if (Array.isArray(data.suggestions)) {
          setAiSuggestions((prev) => {
            const next = new Map(prev);
            for (const s of data.suggestions!) {
              if (s.txId && s.suggestedCategory) {
                next.set(s.txId, {
                  txId: s.txId,
                  suggestedCategory: s.suggestedCategory,
                  confidence: Math.max(0, Math.min(1, Number(s.confidence) || 0.7)),
                  source: 'gemini',
                  reason: s.reason || 'Inferred by Gemini',
                });
              }
            }
            return next;
          });
        }

        setAiProgress({ done: Math.min(i + batch.length, targets.length), total: targets.length });
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setAiError(err instanceof Error ? err.message : 'Gemini inference failed');
      }
    } finally {
      setIsRunningAi(false);
      abortRef.current = null;
    }
  };

  const handleStopGemini = () => {
    abortRef.current?.abort();
  };

  const handleAcceptAllHighConfidence = () => {
    const batch: Record<string, string> = {};
    for (const r of highConfidenceSuggestions) {
      const targetCat = draftEdits[r.tx.id] ?? r.suggestion!.suggestedCategory;
      if (targetCat && targetCat !== r.tx.category) {
        batch[r.tx.id] = targetCat;
      }
    }
    if (Object.keys(batch).length > 0) {
      onApplyBatchOverrides(batch);
    }
  };

  const handleApplyToAllMerchantGeneral = (merchant: string, category: string) => {
    const key = merchant.toLowerCase();
    const batch: Record<string, string> = {};
    for (const tx of transactions) {
      if (
        tx.merchant.toLowerCase() === key &&
        (tx.category === 'General' || tx.category === 'Uncategorised')
      ) {
        batch[tx.id] = category;
      }
    }
    if (Object.keys(batch).length > 0) {
      onApplyBatchOverrides(batch);
    }
  };

  const handleExportCleaned = () => {
    const csv = serializeSnoopCsv(transactions);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `snoop-cleaned-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const overrideCount = Object.keys(overrides).length;
  const hasKey = serverKeyConfigured || sessionApiKey.trim().length > 0;

  return (
    <div className="space-y-6">
      {/* Month Hygiene Radar */}
      <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Snoop Month Hygiene Radar
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {uncleanedMonthsCount} uncleaned month{uncleanedMonthsCount === 1 ? '' : 's'} detected
              (≥6% General) · click any month to focus its fix queue
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500/80" /> Clean (&lt;2.5%)
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-500/80" /> Review (2.5–6%)
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-rose-500/80" /> Uncleaned (≥6%)
            </span>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5">
          <button
            onClick={() => setSelectedMonth('ALL')}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              selectedMonth === 'ALL'
                ? 'border-emerald-500 bg-emerald-500 text-white'
                : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            All Months
          </button>
          {monthHygiene.slice(0, 24).map((m) => {
            const active = selectedMonth === m.yearMonth;
            const statusClasses =
              m.status === 'uncleaned'
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                : m.status === 'needs-review'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400';

            return (
              <button
                key={m.yearMonth}
                onClick={() => setSelectedMonth(active ? 'ALL' : m.yearMonth)}
                title={`${m.yearMonth}: ${m.generalCount} General (${m.generalPct}%), ${m.mismatchCount} merchant outliers`}
                className={`rounded-lg border px-2 py-1 text-[11px] font-medium tabular-nums transition-all ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-950'
                    : statusClasses
                }`}
              >
                {m.yearMonth}{' '}
                <span className="opacity-80">
                  ({m.generalCount})
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Action Bar: Local History + Gemini Inference + Export */}
      <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Queue Filters */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all-issues', 'All Issues'],
                ['general-only', 'General Only'],
                ['history-matches', 'History Matches'],
                ['needs-ai', `Needs Gemini (${unresolvedGeneralRows.length})`],
              ] as [QueueFilter, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setQueueFilter(id)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  queueFilter === id
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                {label}
              </button>
            ))}

            <select
              aria-label="Filter by suggestion fidelity"
              value={confidenceFilter}
              onChange={(e) => setConfidenceFilter(e.target.value as ConfidenceFilter)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="all">All Fidelity</option>
              <option value="100">100% Only</option>
              <option value="high">High (85–99%)</option>
              <option value="low">Low (&lt;85%)</option>
              <option value="none">Unscored</option>
            </select>
          </div>

          {/* Right Controls: Gemini + Bulk Accept + Export */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Gemini model"
              value={model}
              onChange={(e) => setModel(e.target.value as GeminiModel)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="gemini-4-hydrogen">gemini-4-hydrogen (Balanced)</option>
              <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Fastest)</option>
            </select>

            <button
              onClick={() => setShowKeyInput((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                hasKey
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
              }`}
              title="Configure Gemini API key (server .env.local or browser session)"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {serverKeyConfigured
                ? 'Env Key Ready'
                : sessionApiKey
                  ? 'Session Key Set'
                  : 'Set Gemini Key'}
            </button>

            {isRunningAi ? (
              <button
                onClick={handleStopGemini}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-rose-600"
              >
                <Square className="h-3.5 w-3.5" />
                Stop ({aiProgress?.done ?? 0}/{aiProgress?.total ?? 0})
              </button>
            ) : (
              <button
                disabled={unresolvedGeneralRows.length === 0}
                onClick={() => handleRunGemini(BATCH_SIZE)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-colors hover:bg-indigo-600 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Suggest with Gemini ({Math.min(BATCH_SIZE, unresolvedGeneralRows.length)})
              </button>
            )}

            <button
              disabled={highConfidenceSuggestions.length === 0}
              onClick={handleAcceptAllHighConfidence}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-colors hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Accept ≥85% ({highConfidenceSuggestions.length})
            </button>

            <button
              onClick={handleExportCleaned}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              Export Cleaned CSV
            </button>

            {overrideCount > 0 && onOpenSnoopSync && (
              <button
                onClick={onOpenSnoopSync}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-slate-200"
              >
                <Smartphone className="h-3.5 w-3.5" />
                Sync to Snoop ({overrideCount})
              </button>
            )}

            {overrideCount > 0 && (
              <button
                onClick={onResetOverrides}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                title="Revert all accepted category overrides"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset ({overrideCount})
              </button>
            )}
          </div>
        </div>

        {/* Optional Session API Key Input Drawer */}
        {showKeyInput && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
            <span className="text-slate-600 dark:text-slate-400">
              Paste a Gemini API key (stored in <code>sessionStorage</code> only, or set{' '}
              <code>GEMINI_API_KEY</code> in <code>.env.local</code>):
            </span>
            <input
              type="password"
              value={sessionApiKey}
              onChange={(e) => handleSaveSessionKey(e.target.value)}
              placeholder="AIza..."
              className="w-64 rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            <span className="text-[11px] text-slate-400">
              Requests use <code>store: false</code> so transactions are never stored server-side.
            </span>
          </div>
        )}

        {aiError && (
          <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
            {aiError}
          </div>
        )}

        {/* Suggestions Review Table */}
        <div className="mt-4 overflow-x-auto">
          <table className="w-full table-auto text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                {(
                  [
                    ['date', 'Date', ''],
                    ['merchant', 'Merchant', ''],
                    ['amount', 'Amount', 'justify-end'],
                    ['current', 'Current', ''],
                  ] as [SortKey, string, string][]
                ).map(([key, label, alignClass]) => {
                  const active = sortKey === key;
                  const SortIcon = !active
                    ? ArrowUpDown
                    : sortDir === 'asc'
                      ? ArrowUp
                      : ArrowDown;
                  return (
                    <th key={key} className="pb-2.5 pr-2 font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort(key)}
                        className={`inline-flex w-full items-center gap-1 transition-colors hover:text-slate-900 dark:hover:text-white ${alignClass} ${
                          active ? 'text-emerald-600 dark:text-emerald-400' : ''
                        }`}
                      >
                        <span>{label}</span>
                        <SortIcon className="h-3 w-3 shrink-0 opacity-75" />
                      </button>
                    </th>
                  );
                })}
                <th className="pb-2.5 pr-2 font-medium">Suggested</th>
                <th className="pb-2.5 pr-2 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('confidence')}
                    className={`inline-flex items-center gap-1 transition-colors hover:text-slate-900 dark:hover:text-white ${
                      sortKey === 'confidence' ? 'text-emerald-600 dark:text-emerald-400' : ''
                    }`}
                  >
                    <span>Source &amp; Reason</span>
                    {sortKey !== 'confidence' ? (
                      <ArrowUpDown className="h-3 w-3 shrink-0 opacity-75" />
                    ) : sortDir === 'asc' ? (
                      <ArrowUp className="h-3 w-3 shrink-0 opacity-75" />
                    ) : (
                      <ArrowDown className="h-3 w-3 shrink-0 opacity-75" />
                    )}
                  </button>
                </th>
                <th className="pb-2.5 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {queueRows.slice(0, visibleLimit).map(({ tx, suggestion }) => {
                const chosenCat =
                  draftEdits[tx.id] ?? suggestion?.suggestedCategory ?? tx.category;
                const canApply = chosenCat !== tx.category;

                return (
                  <tr
                    key={tx.id}
                    className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/30"
                  >
                    <td className="whitespace-nowrap py-2 pr-2 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {tx.date}
                    </td>
                    <td className="max-w-[175px] py-2 pr-2">
                      <div className="truncate font-medium text-slate-900 dark:text-slate-100" title={tx.merchant}>
                        {tx.merchant}
                      </div>
                      <div className="truncate text-[11px] text-slate-400" title={`${tx.description} · ${tx.accountName}`}>
                        {tx.description}
                      </div>
                    </td>
                    <td className="whitespace-nowrap py-2 pr-2 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {tx.amount > 0 ? '+' : ''}
                      {formatCurrency(tx.amount, privacy)}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: getCategoryColor(tx.category) }}
                        />
                        {tx.category}
                      </span>
                    </td>
                    <td className="whitespace-nowrap py-2 pr-2">
                      <select
                        aria-label={`Suggested category for ${tx.merchant}`}
                        value={chosenCat}
                        onChange={(e) =>
                          setDraftEdits((d) => ({ ...d, [tx.id]: e.target.value }))
                        }
                        className="max-w-[132px] rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[11px] font-medium text-slate-800 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {SNOOP_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="max-w-[200px] py-2 pr-2">
                      {suggestion ? (
                        <div className="flex items-start gap-1.5">
                          <span
                            className={`mt-0.5 inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-semibold ${
                              suggestion.source === 'gemini'
                                ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
                                : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {suggestion.source === 'gemini' ? (
                              <Sparkles className="h-2.5 w-2.5" />
                            ) : (
                              <Wand2 className="h-2.5 w-2.5" />
                            )}
                            {Math.round(suggestion.confidence * 100)}%
                          </span>
                          <span className="line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400" title={suggestion.reason}>
                            {suggestion.reason}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[11px] italic text-slate-400">
                          Ready for Gemini or manual pick
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-2 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          disabled={!canApply}
                          onClick={() => onApplyOverride(tx.id, chosenCat)}
                          className="inline-flex items-center gap-0.5 rounded-md bg-emerald-500 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-35"
                          title="Apply to this transaction"
                        >
                          <Check className="h-3 w-3" />
                          Apply
                        </button>
                        {canApply && tx.category === 'General' && (
                          <button
                            onClick={() => handleApplyToAllMerchantGeneral(tx.merchant, chosenCat)}
                            className="rounded-md border border-emerald-500/40 px-1.5 py-1 text-[11px] font-medium text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400"
                            title={`Apply ${chosenCat} to all General transactions from ${tx.merchant}`}
                          >
                            All
                          </button>
                        )}
                        <button
                          onClick={() =>
                            setDismissedIds((prev) => new Set(prev).add(tx.id))
                          }
                          className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
                          title="Dismiss from queue"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {queueRows.length === 0 && (
            <div className="py-10 text-center text-sm text-slate-500">
              All clear! No uncategorized or mismatched transactions in this view.
            </div>
          )}
          {queueRows.length > visibleLimit && (
            <div className="mt-3 flex items-center justify-center gap-3 text-xs text-slate-400">
              <span>
                Showing {visibleLimit} of {queueRows.length.toLocaleString()} items
              </span>
              <button
                onClick={() => setVisibleLimit((n) => n + 50)}
                className="rounded-md border border-slate-200 px-2.5 py-1 font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Show 50 more
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
