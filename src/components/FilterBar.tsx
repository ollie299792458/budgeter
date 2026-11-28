import {
  ArrowLeftRight,
  Clock,
  Eye,
  EyeOff,
  Filter,
  Moon,
  RotateCcw,
  Sun,
  Upload,
} from 'lucide-react';
import type { DatePreset, FilterState } from '../types';

interface FilterBarProps {
  filters: FilterState;
  onChange: (next: FilterState) => void;
  availableCategories: string[];
  availableProviders: string[];
  availableYears: number[];
  privacy: boolean;
  onTogglePrivacy: () => void;
  dark: boolean;
  onToggleDark: () => void;
  onUploadFile: (file: File) => void;
  totalFiltered: number;
  totalRaw: number;
}

export function FilterBar({
  filters,
  onChange,
  availableCategories,
  availableProviders,
  availableYears,
  privacy,
  onTogglePrivacy,
  dark,
  onToggleDark,
  onUploadFile,
  totalFiltered,
  totalRaw,
}: FilterBarProps) {
  const presets: { id: DatePreset; label: string }[] = [
    { id: 'last1w', label: '1W' },
    { id: 'last2w', label: '2W' },
    { id: 'last1m', label: '1M' },
    { id: 'thisMonth', label: 'MTD' },
    { id: 'last3m', label: '3M' },
    { id: 'last6m', label: '6M' },
    { id: 'last12m', label: '12M' },
    { id: 'all', label: 'All' },
  ];

  const isYearPreset = /^\d{4}$/.test(filters.datePreset);

  const hasActiveFilters =
    filters.datePreset !== 'all' ||
    filters.categories.length > 0 ||
    filters.providers.length > 0 ||
    filters.accounts.length > 0 ||
    filters.searchQuery.trim() !== '' ||
    !filters.excludeTransfers ||
    !filters.excludePending;

  const resetFilters = () => {
    onChange({
      datePreset: 'all',
      startDate: '',
      endDate: '',
      categories: [],
      providers: [],
      accounts: [],
      excludeTransfers: true,
      excludePending: true,
      searchQuery: '',
    });
  };

  return (
    <div className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur-md dark:border-slate-800/80 dark:bg-slate-950/85">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Left: Date presets & selectors */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 dark:border-slate-800 dark:bg-slate-900">
            {presets.map((p) => (
              <button
                key={p.id}
                onClick={() => onChange({ ...filters, datePreset: p.id })}
                className={`rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                  filters.datePreset === p.id
                    ? 'bg-emerald-500 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Year selector */}
          <select
            aria-label="Filter by year"
            value={isYearPreset ? filters.datePreset : ''}
            onChange={(e) => {
              if (e.target.value) {
                onChange({ ...filters, datePreset: e.target.value as DatePreset });
              } else {
                onChange({ ...filters, datePreset: 'all' });
              }
            }}
            className={`rounded-lg border px-2 py-1.5 text-xs font-medium focus:border-emerald-500 focus:outline-none ${
              isYearPreset
                ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                : 'border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
            }`}
          >
            <option value="">Year…</option>
            {availableYears.map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
          </select>

          {/* Custom date range inputs when custom preset is active */}
          {filters.datePreset === 'custom' && (
            <div className="flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/5 px-2 py-1 text-xs">
              <input
                type="date"
                aria-label="Start date"
                value={filters.startDate}
                onChange={(e) => onChange({ ...filters, startDate: e.target.value })}
                className="bg-transparent text-xs text-slate-700 focus:outline-none dark:text-slate-200"
              />
              <span className="text-slate-400">→</span>
              <input
                type="date"
                aria-label="End date"
                value={filters.endDate}
                onChange={(e) => onChange({ ...filters, endDate: e.target.value })}
                className="bg-transparent text-xs text-slate-700 focus:outline-none dark:text-slate-200"
              />
            </div>
          )}

          {/* Category dropdown */}
          <div className="relative flex items-center">
            <Filter className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
            <select
              aria-label="Filter by category"
              value={filters.categories[0] ?? ''}
              onChange={(e) =>
                onChange({
                  ...filters,
                  categories: e.target.value ? [e.target.value] : [],
                })
              }
              className="rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-7 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
            >
              <option value="">All Categories</option>
              {availableCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {/* Provider dropdown */}
          <select
            aria-label="Filter by provider"
            value={filters.providers[0] ?? ''}
            onChange={(e) =>
              onChange({
                ...filters,
                providers: e.target.value ? [e.target.value] : [],
              })
            }
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
          >
            <option value="">All Providers ({availableProviders.length})</option>
            {availableProviders.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          {hasActiveFilters && (
            <button
              onClick={resetFilters}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
              title="Reset all filters"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          )}
        </div>

        {/* Right: Data hygiene toggles + Privacy + Theme + Upload */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="hidden text-xs text-slate-500 dark:text-slate-400 xl:inline tabular-nums">
            {totalFiltered.toLocaleString()} / {totalRaw.toLocaleString()} txns
          </span>

          <button
            onClick={() =>
              onChange({ ...filters, excludeTransfers: !filters.excludeTransfers })
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              filters.excludeTransfers
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
            title="Exclude Internal Transfers so spend & income aren't inflated"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            {filters.excludeTransfers ? 'Transfers Hidden' : 'Transfers Shown'}
          </button>

          <button
            onClick={() =>
              onChange({ ...filters, excludePending: !filters.excludePending })
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              filters.excludePending
                ? 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
            }`}
            title="Toggle pending transactions"
          >
            <Clock className="h-3.5 w-3.5" />
            {filters.excludePending ? 'No Pending' : 'Incl. Pending'}
          </button>

          <button
            onClick={onTogglePrivacy}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              privacy
                ? 'border-indigo-500/40 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400'
                : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
            title="Mask exact £ figures"
          >
            {privacy ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {privacy ? 'Hidden £' : 'Show £'}
          </button>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800">
            <Upload className="h-3.5 w-3.5" />
            <span>Load CSV</span>
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadFile(f);
                e.target.value = '';
              }}
            />
          </label>

          <button
            onClick={onToggleDark}
            aria-label="Toggle theme"
            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
