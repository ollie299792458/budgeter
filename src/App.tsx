import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CreditCard,
  Flame,
  GitFork,
  LayoutDashboard,
  ListFilter,
  Smartphone,
  Sparkles,
  Store,
  Upload,
} from 'lucide-react';
import { parseTransactionsCsv } from './data/parser';
import {
  computeAccountBreakdown,
  computeCategorySummaries,
  computeDailySpendHeatmap,
  computeKpis,
  computeMerchantStats,
  computeSankeyData,
  computeTimeFlow,
  computeYoYByCategory,
  detectRecurring,
  filterTransactions,
  resolveDateRange,
  resolveGranularity,
} from './data/analytics';
import { applyCategoryOverrides } from './data/fixer';
import { buildSyncQueueFromOverrides } from './data/snoopSync';
import type {
  FilterState,
  NavTab,
  SnoopJobMeta,
  TimeGranularity,
  Transaction,
} from './types';
import { FilterBar } from './components/FilterBar';
import { KpiStrip } from './components/KpiStrip';
import { CashflowChart } from './components/charts/CashflowChart';
import { CategoryDonutChart } from './components/charts/CategoryDonutChart';
import { SankeyChart } from './components/charts/SankeyChart';
import { YoYChart } from './components/charts/YoYChart';
import { CalendarHeatmapChart } from './components/charts/CalendarHeatmapChart';
import { MerchantScatterChart } from './components/charts/MerchantScatterChart';
import { AccountsChart } from './components/charts/AccountsChart';
import { RecurringPanel } from './components/RecurringPanel';
import { CategoryFixerPanel } from './components/CategoryFixerPanel';
import { SnoopSyncPanel } from './components/SnoopSyncPanel';
import { MonzoPotsPanel } from './components/MonzoPotsPanel';
import { TransactionTable } from './components/TransactionTable';
import { formatCurrency, getCategoryColor } from './utils/format';

const INITIAL_FILTERS: FilterState = {
  datePreset: 'all',
  startDate: '',
  endDate: '',
  categories: [],
  providers: [],
  accounts: [],
  excludeTransfers: true,
  excludePending: true,
  searchQuery: '',
};

const TABS: { id: NavTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'sankey', label: 'Cashflow Sankey', icon: GitFork },
  { id: 'trends', label: 'Trends & Heatmap', icon: Flame },
  { id: 'merchants', label: 'Merchants & Subscriptions', icon: Store },
  { id: 'accounts', label: 'Accounts & Cards', icon: CreditCard },
  { id: 'fixer', label: 'Category Fixer', icon: Sparkles },
  { id: 'snoop-sync', label: 'Snoop Sync', icon: Smartphone },
  { id: 'transactions', label: 'Transactions', icon: ListFilter },
];

const OVERRIDES_STORAGE_KEY = 'budgeter.categoryOverrides.v1';
const POT_ALIASES_STORAGE_KEY = 'budgeter.potAliases.v1';
const SNOOP_SYNC_META_KEY = 'budgeter.snoopSyncMeta.v1';
const ADB_PATH_STORAGE_KEY = 'budgeter.adbPath.v1';
const DEFAULT_ADB_PATH =
  '/mnt/c/Users/<username>/AppData/Local/Android/Sdk/platform-tools/adb.exe';

const DEFAULT_POT_ALIASES: Record<string, string> = {
  pot_0000000000000000000001: 'Bills Pot (pre-Mar 2026)',
};

export function App() {
  const [rawTransactions, setRawTransactions] = useState<Transaction[]>([]);
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [filters, setFilters] = useState<FilterState>(INITIAL_FILTERS);
  const [privacy, setPrivacy] = useState(false);
  const [dark, setDark] = useState(true);
  const [categoryOverrides, setCategoryOverrides] = useState<Record<string, string>>(() => {
    try {
      const saved = localStorage.getItem(OVERRIDES_STORAGE_KEY);
      return saved ? (JSON.parse(saved) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(categoryOverrides));
    } catch {
      // ignore storage quota errors
    }
  }, [categoryOverrides]);

  const [potAliases, setPotAliases] = useState<Record<string, string>>(() => {
    try {
      const saved = localStorage.getItem(POT_ALIASES_STORAGE_KEY);
      return saved
        ? { ...DEFAULT_POT_ALIASES, ...(JSON.parse(saved) as Record<string, string>) }
        : DEFAULT_POT_ALIASES;
    } catch {
      return DEFAULT_POT_ALIASES;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(POT_ALIASES_STORAGE_KEY, JSON.stringify(potAliases));
    } catch {
      // ignore storage quota errors
    }
  }, [potAliases]);

  const [snoopSyncMeta, setSnoopSyncMeta] = useState<Record<string, SnoopJobMeta>>(() => {
    try {
      const saved = localStorage.getItem(SNOOP_SYNC_META_KEY);
      return saved ? (JSON.parse(saved) as Record<string, SnoopJobMeta>) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(SNOOP_SYNC_META_KEY, JSON.stringify(snoopSyncMeta));
    } catch {
      // ignore storage quota errors
    }
  }, [snoopSyncMeta]);

  const [adbPath, setAdbPath] = useState<string>(() => {
    try {
      return localStorage.getItem(ADB_PATH_STORAGE_KEY) || DEFAULT_ADB_PATH;
    } catch {
      return DEFAULT_ADB_PATH;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(ADB_PATH_STORAGE_KEY, adbPath);
    } catch {
      // ignore storage quota errors
    }
  }, [adbPath]);

  // View-specific local controls
  const [granularity, setGranularity] = useState<TimeGranularity>('auto');
  const [yoyCategory, setYoyCategory] = useState<string>('ALL');
  const [yoyCumulative, setYoyCumulative] = useState<boolean>(false);
  const [heatmapYear, setHeatmapYear] = useState<number>(2026);
  const [accountGroupBy, setAccountGroupBy] = useState<'accountProvider' | 'accountName'>(
    'accountProvider',
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  const loadCsvText = useCallback((text: string, label: string) => {
    try {
      const parsed = parseTransactionsCsv(text);
      setRawTransactions(parsed);
      setSourceLabel(label);
      setError(null);
      if (parsed.length > 0) {
        setHeatmapYear(parsed[0].year);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse CSV');
    } finally {
      setLoading(false);
    }
  }, []);

  // Auto-load local data/transactions.csv in dev mode if present
  useEffect(() => {
    let cancelled = false;
    fetch('/api/local-csv')
      .then((res) => {
        if (!res.ok) throw new Error('No local CSV');
        return res.text();
      })
      .then((text) => {
        if (!cancelled) loadCsvText(text, 'data/transactions.csv (local)');
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadCsvText]);

  const handleUploadFile = useCallback(
    (file: File) => {
      setLoading(true);
      const reader = new FileReader();
      reader.onload = () => {
        loadCsvText(String(reader.result ?? ''), file.name);
      };
      reader.onerror = () => {
        setError('Could not read file');
        setLoading(false);
      };
      reader.readAsText(file);
    },
    [loadCsvText],
  );

  const effectiveTransactions = useMemo(
    () => applyCategoryOverrides(rawTransactions, categoryOverrides),
    [rawTransactions, categoryOverrides],
  );

  const availableCategories = useMemo(
    () => Array.from(new Set(effectiveTransactions.map((t) => t.category))).sort(),
    [effectiveTransactions],
  );

  const availableProviders = useMemo(
    () => Array.from(new Set(effectiveTransactions.map((t) => t.accountProvider))).sort(),
    [effectiveTransactions],
  );

  const availableYears = useMemo(
    () => Array.from(new Set(effectiveTransactions.map((t) => t.year))).sort((a, b) => b - a),
    [effectiveTransactions],
  );

  const resolvedRange = useMemo(
    () =>
      resolveDateRange(
        filters.datePreset,
        effectiveTransactions,
        filters.startDate,
        filters.endDate,
      ),
    [filters.datePreset, effectiveTransactions, filters.startDate, filters.endDate],
  );

  const filtered = useMemo(
    () => filterTransactions(effectiveTransactions, filters),
    [effectiveTransactions, filters],
  );

  const kpis = useMemo(
    () => computeKpis(filtered, resolvedRange.startDate, resolvedRange.endDate),
    [filtered, resolvedRange.startDate, resolvedRange.endDate],
  );
  const effectiveGranularity = useMemo(
    () => resolveGranularity(granularity, kpis.spanDays),
    [granularity, kpis.spanDays],
  );
  const timeFlow = useMemo(
    () =>
      computeTimeFlow(
        filtered,
        effectiveGranularity,
        resolvedRange.startDate,
        resolvedRange.endDate,
      ),
    [filtered, effectiveGranularity, resolvedRange.startDate, resolvedRange.endDate],
  );
  const categorySummaries = useMemo(() => computeCategorySummaries(filtered), [filtered]);
  const sankeyGraph = useMemo(() => computeSankeyData(filtered), [filtered]);
  const yoySeries = useMemo(
    () => computeYoYByCategory(filtered, yoyCategory),
    [filtered, yoyCategory],
  );
  const heatmapResult = useMemo(
    () => computeDailySpendHeatmap(filtered, heatmapYear),
    [filtered, heatmapYear],
  );
  const merchantStats = useMemo(() => computeMerchantStats(filtered), [filtered]);
  const recurring = useMemo(() => detectRecurring(filtered), [filtered]);
  const accountBreakdown = useMemo(
    () => computeAccountBreakdown(filtered, accountGroupBy),
    [filtered, accountGroupBy],
  );
  const snoopSyncQueue = useMemo(
    () => buildSyncQueueFromOverrides(rawTransactions, categoryOverrides, snoopSyncMeta),
    [rawTransactions, categoryOverrides, snoopSyncMeta],
  );
  const pendingSnoopSyncCount = useMemo(
    () => snoopSyncQueue.filter((j) => j.status !== 'done' && j.status !== 'skipped').length,
    [snoopSyncQueue],
  );

  const jumpToTransactionsWithSearch = useCallback((query: string) => {
    setFilters((f) => ({ ...f, searchQuery: query }));
    setActiveTab('transactions');
  }, []);

  return (
    <div
      className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleUploadFile(file);
      }}
    >
      {/* Drag-and-drop overlay */}
      {isDragging && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm">
          <div className="rounded-2xl border-2 border-dashed border-emerald-400 bg-slate-900/90 px-12 py-10 text-center">
            <Upload className="mx-auto h-10 w-10 text-emerald-400" />
            <p className="mt-3 text-lg font-semibold text-white">Drop your CSV file to load</p>
            <p className="mt-1 text-xs text-slate-400">
              Processed 100% locally in your browser — never uploaded
            </p>
          </div>
        </div>
      )}

      {/* Top Brand Header */}
      <header className="border-b border-slate-200/80 bg-white dark:border-slate-800/80 dark:bg-slate-950">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-sm">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
                Budgeter
              </h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {sourceLabel
                  ? `${sourceLabel} · ${rawTransactions.length.toLocaleString()} rows`
                  : 'Local-first personal finance telemetry'}
              </p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="flex flex-wrap items-center gap-1">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/80 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                  {tab.id === 'snoop-sync' && pendingSnoopSyncCount > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold tabular-nums ${
                        active
                          ? 'bg-emerald-500 text-white'
                          : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {pendingSnoopSyncCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Global Filter Bar */}
      {rawTransactions.length > 0 && (
        <FilterBar
          filters={filters}
          onChange={setFilters}
          availableCategories={availableCategories}
          availableProviders={availableProviders}
          availableYears={availableYears}
          privacy={privacy}
          onTogglePrivacy={() => setPrivacy((p) => !p)}
          dark={dark}
          onToggleDark={() => setDark((d) => !d)}
          onUploadFile={handleUploadFile}
          totalFiltered={filtered.length}
          totalRaw={rawTransactions.length}
        />
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6">
        {loading ? (
          <div className="flex h-80 items-center justify-center text-sm text-slate-500">
            Parsing transactions...
          </div>
        ) : rawTransactions.length === 0 ? (
          <div className="mx-auto mt-16 max-w-lg rounded-2xl border-2 border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900/60">
            <Upload className="mx-auto h-10 w-10 text-emerald-500" />
            <h2 className="mt-4 text-lg font-semibold text-slate-900 dark:text-white">
              Drop your bank transactions CSV
            </h2>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              Everything runs 100% locally in your browser. Your financial data never leaves your machine.
            </p>
            {error && <p className="mt-3 text-xs text-rose-500">{error}</p>}
            <label className="mt-6 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-emerald-600">
              <Upload className="h-4 w-4" />
              Choose CSV File
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUploadFile(f);
                }}
              />
            </label>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Always show KPI Strip */}
            <KpiStrip kpis={kpis} privacy={privacy} />

            {activeTab === 'overview' && (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70 lg:col-span-8">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                        {effectiveGranularity === 'day'
                          ? 'Daily'
                          : effectiveGranularity === 'week'
                            ? 'Weekly'
                            : 'Monthly'}{' '}
                        Cashflow Pulse
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Income vs. Spend with Net Cashflow overlay · click a bar to drill down
                      </p>
                    </div>
                    <div className="flex items-center rounded-lg border border-slate-200 p-0.5 dark:border-slate-800">
                      {(
                        [
                          ['auto', 'Auto'],
                          ['day', 'Day'],
                          ['week', 'Week'],
                          ['month', 'Month'],
                        ] as [TimeGranularity, string][]
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          onClick={() => setGranularity(id)}
                          className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                            granularity === id
                              ? 'bg-emerald-500 text-white'
                              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <CashflowChart
                    data={timeFlow}
                    granularity={effectiveGranularity}
                    dark={dark}
                    privacy={privacy}
                    onSelectBucket={(bucket, g) => {
                      if (g === 'day') {
                        setFilters((f) => ({
                          ...f,
                          datePreset: 'custom',
                          startDate: bucket,
                          endDate: bucket,
                        }));
                        setActiveTab('transactions');
                      } else if (g === 'week') {
                        const [y, m, d] = bucket.split('-').map(Number);
                        const end = new Date(Date.UTC(y, m - 1, d + 6))
                          .toISOString()
                          .slice(0, 10);
                        setFilters((f) => ({
                          ...f,
                          datePreset: 'custom',
                          startDate: bucket,
                          endDate: end,
                        }));
                      } else {
                        setFilters((f) => ({
                          ...f,
                          datePreset: 'custom',
                          startDate: `${bucket}-01`,
                          endDate: `${bucket}-31`,
                        }));
                      }
                    }}
                  />
                </div>

                <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70 lg:col-span-4">
                  <div className="mb-2">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Spend by Category
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Click any slice to filter the dashboard
                    </p>
                  </div>
                  <CategoryDonutChart
                    data={categorySummaries}
                    dark={dark}
                    privacy={privacy}
                    onSelectCategory={(cat) =>
                      setFilters((f) => ({
                        ...f,
                        categories: f.categories[0] === cat ? [] : [cat],
                      }))
                    }
                  />
                </div>

                {/* Category Breakdown Bars */}
                <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70 lg:col-span-12">
                  <h2 className="mb-4 text-sm font-semibold text-slate-900 dark:text-white">
                    Category Breakdown
                  </h2>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {categorySummaries
                      .filter((c) => c.spend > 0)
                      .map((c) => (
                        <button
                          key={c.category}
                          onClick={() =>
                            setFilters((f) => ({
                              ...f,
                              categories: f.categories[0] === c.category ? [] : [c.category],
                            }))
                          }
                          className="group rounded-lg border border-slate-200/70 p-3 text-left transition-colors hover:border-emerald-500/50 dark:border-slate-800/80"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                              <span
                                className="h-2.5 w-2.5 rounded-full"
                                style={{ backgroundColor: getCategoryColor(c.category) }}
                              />
                              {c.category}
                            </span>
                            <span className="font-semibold tabular-nums text-slate-900 dark:text-white">
                              {formatCurrency(c.spend, privacy, true)}
                            </span>
                          </div>
                          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${Math.max(2, c.share)}%`,
                                backgroundColor: getCategoryColor(c.category),
                              }}
                            />
                          </div>
                          <div className="mt-1.5 flex justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            <span>{c.share.toFixed(1)}% of spend</span>
                            <span>{c.count.toLocaleString()} txns</span>
                          </div>
                        </button>
                      ))}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'sankey' && (
              <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70">
                <div className="mb-3">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Money Flow Sankey Diagram
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Cashflow Pool → Top Categories → Top Merchants · click a category or merchant node to inspect
                  </p>
                </div>
                <SankeyChart
                  graph={sankeyGraph}
                  dark={dark}
                  privacy={privacy}
                  onSelectNode={(name, depth) => {
                    if (depth === 1 && availableCategories.includes(name)) {
                      setFilters((f) => ({ ...f, categories: [name] }));
                    } else if (depth === 2 && !name.startsWith('Other ')) {
                      jumpToTransactionsWithSearch(name.replace(/\s+\([^)]+\)$/, ''));
                    }
                  }}
                />
              </div>
            )}

            {activeTab === 'trends' && (
              <div className="space-y-6">
                <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Year-over-Year Comparison
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Compare monthly or cumulative YTD spend across all {yoySeries.length} years
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={yoyCategory}
                        onChange={(e) => setYoyCategory(e.target.value)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
                      >
                        <option value="ALL">All Spend</option>
                        {availableCategories
                          .filter((c) => c !== 'Income' && c !== 'Internal Transfers')
                          .map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                      </select>
                      <div className="flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-800">
                        <button
                          onClick={() => setYoyCumulative(false)}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                            !yoyCumulative
                              ? 'bg-emerald-500 text-white'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          Monthly
                        </button>
                        <button
                          onClick={() => setYoyCumulative(true)}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                            yoyCumulative
                              ? 'bg-emerald-500 text-white'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          Cumulative YTD
                        </button>
                      </div>
                    </div>
                  </div>
                  <YoYChart
                    series={yoySeries}
                    cumulative={yoyCumulative}
                    dark={dark}
                    privacy={privacy}
                  />
                </div>

                <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Daily Spend Calendar Heatmap ({heatmapYear})
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {heatmapResult.noSpendDays} no-spend days ·{' '}
                        {heatmapResult.peakDay
                          ? `Peak: ${heatmapResult.peakDay.date} (${formatCurrency(heatmapResult.peakDay.amount, privacy)})`
                          : 'No spend'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 rounded-lg border border-slate-200 p-0.5 dark:border-slate-800">
                      {availableYears.map((y) => (
                        <button
                          key={y}
                          onClick={() => setHeatmapYear(y)}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                            heatmapYear === y
                              ? 'bg-emerald-500 text-white'
                              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                          }`}
                        >
                          {y}
                        </button>
                      ))}
                    </div>
                  </div>
                  <CalendarHeatmapChart
                    result={heatmapResult}
                    dark={dark}
                    privacy={privacy}
                    onSelectDate={(date) => {
                      setFilters((f) => ({
                        ...f,
                        datePreset: 'custom',
                        startDate: date,
                        endDate: date,
                      }));
                      setActiveTab('transactions');
                    }}
                  />
                </div>
              </div>
            )}

            {activeTab === 'merchants' && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                  <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70 lg:col-span-7">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Merchant Habit Map (Frequency vs. Avg Ticket)
                    </h2>
                    <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
                      Bubble size = total spend · bottom-right = daily habits, top-left = big-ticket purchases
                    </p>
                    <MerchantScatterChart
                      merchants={merchantStats}
                      dark={dark}
                      privacy={privacy}
                      onSelectMerchant={jumpToTransactionsWithSearch}
                    />
                  </div>

                  <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70 lg:col-span-5">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Top Merchants by Spend
                    </h2>
                    <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
                      Click any merchant to inspect its transactions
                    </p>
                    <div className="max-h-[360px] space-y-2 overflow-y-auto pr-1">
                      {merchantStats.slice(0, 20).map((m, idx) => (
                        <button
                          key={m.merchant}
                          onClick={() => jumpToTransactionsWithSearch(m.merchant)}
                          className="flex w-full items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-left text-xs transition-colors hover:bg-slate-50 dark:border-slate-800/60 dark:hover:bg-slate-800/50"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="w-5 font-mono text-[11px] text-slate-400">
                              {idx + 1}.
                            </span>
                            <div className="min-w-0">
                              <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                                {m.merchant}
                              </div>
                              <div className="text-[11px] text-slate-400">
                                {m.category} · {m.count}× (avg {formatCurrency(m.avgTicket, privacy)})
                              </div>
                            </div>
                          </div>
                          <span className="ml-3 shrink-0 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                            {formatCurrency(m.totalSpend, privacy, true)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <RecurringPanel
                  items={recurring}
                  privacy={privacy}
                  onInspectMerchant={jumpToTransactionsWithSearch}
                />
              </div>
            )}

            {activeTab === 'accounts' && (
              <div className="space-y-6">
                <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Spend by {accountGroupBy === 'accountProvider' ? 'Provider' : 'Account'} Over Time
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Track card and bank usage across {accountBreakdown.totals.length}{' '}
                        {accountGroupBy === 'accountProvider' ? 'providers' : 'accounts'}
                      </p>
                    </div>
                    <div className="flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-800">
                      <button
                        onClick={() => setAccountGroupBy('accountProvider')}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                          accountGroupBy === 'accountProvider'
                            ? 'bg-emerald-500 text-white'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        By Provider
                      </button>
                      <button
                        onClick={() => setAccountGroupBy('accountName')}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                          accountGroupBy === 'accountName'
                            ? 'bg-emerald-500 text-white'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        By Account
                      </button>
                    </div>
                  </div>
                  <AccountsChart data={accountBreakdown} dark={dark} privacy={privacy} />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {accountBreakdown.totals.map((t) => (
                    <div
                      key={t.name}
                      className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70"
                    >
                      <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                        {t.name}
                      </div>
                      <div className="mt-1 text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatCurrency(t.spend, privacy, true)}
                      </div>
                      <div className="mt-1 flex justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>{t.share.toFixed(1)}% share</span>
                        <span>{t.count.toLocaleString()} txns</span>
                      </div>
                    </div>
                  ))}
                </div>

                <MonzoPotsPanel
                  transactions={effectiveTransactions}
                  potAliases={potAliases}
                  onRenamePot={(potId, alias) =>
                    setPotAliases((prev) => ({ ...prev, [potId]: alias }))
                  }
                  onFixMiscategorizedPots={(batch) =>
                    setCategoryOverrides((prev) => ({ ...prev, ...batch }))
                  }
                  dark={dark}
                  privacy={privacy}
                />
              </div>
            )}

            {activeTab === 'fixer' && (
              <CategoryFixerPanel
                transactions={effectiveTransactions}
                overrides={categoryOverrides}
                onApplyOverride={(txId, category) =>
                  setCategoryOverrides((prev) => ({ ...prev, [txId]: category }))
                }
                onApplyBatchOverrides={(batch) =>
                  setCategoryOverrides((prev) => ({ ...prev, ...batch }))
                }
                onResetOverrides={() => {
                  setCategoryOverrides({});
                  setSnoopSyncMeta({});
                }}
                onOpenSnoopSync={() => setActiveTab('snoop-sync')}
                privacy={privacy}
              />
            )}

            {activeTab === 'snoop-sync' && (
              <SnoopSyncPanel
                jobs={snoopSyncQueue}
                adbPath={adbPath}
                onChangeAdbPath={setAdbPath}
                onUpdateJobMeta={(jobId, patch) =>
                  setSnoopSyncMeta((prev) => ({
                    ...prev,
                    [jobId]: { ...prev[jobId], ...patch },
                  }))
                }
                onBatchUpdateJobMeta={(patches) =>
                  setSnoopSyncMeta((prev) => {
                    const next = { ...prev };
                    for (const [id, patch] of Object.entries(patches)) {
                      next[id] = { ...next[id], ...patch };
                    }
                    return next;
                  })
                }
                onChangeJobTargetCategory={(job, nextCategory) => {
                  setCategoryOverrides((prev) => {
                    const next = { ...prev };
                    for (const txId of job.txIds) {
                      next[txId] = nextCategory;
                    }
                    return next;
                  });
                }}
                onOpenFixer={() => setActiveTab('fixer')}
                privacy={privacy}
              />
            )}

            {activeTab === 'transactions' && (
              <TransactionTable
                transactions={filtered}
                searchQuery={filters.searchQuery}
                onSearchChange={(q) => setFilters((f) => ({ ...f, searchQuery: q }))}
                privacy={privacy}
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
}
export default App;
