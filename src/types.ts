export interface Transaction {
  id: string;
  date: string; // YYYY-MM-DD
  year: number;
  month: number; // 1-12
  yearMonth: string; // YYYY-MM
  merchant: string;
  rawMerchant: string;
  description: string;
  amount: number; // negative = spend, positive = income/refund
  category: string;
  notes: string;
  accountProvider: string;
  accountName: string;
  status: string;
  isTransfer: boolean;
  isPending: boolean;
  isMonzoPot: boolean;
  potId: string | null;
}

export type DatePreset =
  | 'last1w'
  | 'last2w'
  | 'last1m'
  | 'thisMonth'
  | 'last3m'
  | 'last6m'
  | 'last12m'
  | 'all'
  | '2026'
  | '2025'
  | '2024'
  | '2023'
  | '2022'
  | '2021'
  | 'custom';

export type TimeGranularity = 'auto' | 'day' | 'week' | 'month';

export interface FilterState {
  datePreset: DatePreset;
  startDate: string;
  endDate: string;
  categories: string[]; // empty = all
  providers: string[]; // empty = all
  accounts: string[]; // empty = all
  excludeTransfers: boolean;
  excludePending: boolean;
  searchQuery: string;
}

export interface KpiMetrics {
  totalSpend: number;
  totalIncome: number;
  netCashflow: number;
  savingsRate: number | null; // percentage 0-100 or null if no income
  avgMonthlySpend: number;
  avgDailySpend: number;
  spanDays: number;
  transactionCount: number;
  activeMonths: number;
  topCategory: { name: string; amount: number } | null;
}

export interface TimeFlowBucket {
  bucket: string; // YYYY-MM-DD (day or week start) or YYYY-MM (month)
  label: string;
  income: number;
  spend: number;
  net: number;
  savingsRate: number | null;
  count: number;
}

export interface MonthlyFlow {
  yearMonth: string;
  income: number;
  spend: number;
  net: number;
  savingsRate: number | null;
  count: number;
}

export interface CategorySummary {
  category: string;
  spend: number;
  income: number;
  count: number;
  share: number; // 0-100
}

export interface SankeyNode {
  name: string;
  depth?: number;
  itemStyle?: { color?: string };
}

export interface SankeyLink {
  source: string;
  target: string;
  value: number;
}

export interface SankeyGraph {
  nodes: SankeyNode[];
  links: SankeyLink[];
}

export interface YoYSeries {
  year: number;
  monthly: number[]; // 12 entries (Jan-Dec)
  cumulative: number[]; // 12 entries
  total: number;
}

export interface DailyHeatmapResult {
  year: number;
  days: [string, number][]; // [YYYY-MM-DD, spend]
  maxSpend: number;
  peakDay: { date: string; amount: number } | null;
  noSpendDays: number;
  totalDaysInRange: number;
  totalSpend: number;
}

export interface MerchantStat {
  merchant: string;
  totalSpend: number;
  count: number;
  avgTicket: number;
  category: string;
  lastDate: string;
  firstDate: string;
}

export type RecurringCadence = 'Weekly' | 'Monthly' | 'Quarterly' | 'Annual';

export interface RecurringPayment {
  merchant: string;
  category: string;
  accountProvider: string;
  cadence: RecurringCadence;
  avgAmount: number;
  monthlyEquivalent: number;
  annualEquivalent: number;
  occurrences: number;
  lastDate: string;
  medianIntervalDays: number;
  confidence: number; // 0-1
}

export interface AccountBreakdownSeries {
  months: string[];
  keys: string[];
  series: Record<string, number[]>;
  totals: { name: string; spend: number; count: number; share: number }[];
}

export type NavTab =
  | 'overview'
  | 'sankey'
  | 'trends'
  | 'merchants'
  | 'accounts'
  | 'fixer'
  | 'snoop-sync'
  | 'transactions';

export type SuggestionSource = 'history' | 'gemini';

export interface MonthHygieneStat {
  yearMonth: string;
  totalNonTransfer: number;
  generalCount: number;
  generalPct: number;
  mismatchCount: number;
  status: 'clean' | 'needs-review' | 'uncleaned';
}

export interface CategorySuggestion {
  txId: string;
  suggestedCategory: string;
  confidence: number; // 0-1
  source: SuggestionSource;
  reason: string;
}

export type SnoopSyncScope = 'merchant-all' | 'single-tx';
export type SnoopSyncStatus =
  | 'queued'
  | 'running'
  | 'awaiting-review'
  | 'done'
  | 'skipped'
  | 'failed';
export type SnoopExecutionMode = 'review' | 'guided' | 'auto';

export interface SnoopSyncJob {
  id: string;
  txIds: string[];
  merchant: string;
  description: string;
  sampleDate: string;
  sampleAmount: number;
  accountName: string;
  fromCategory: string;
  toCategory: string;
  scope: SnoopSyncScope;
  status: SnoopSyncStatus;
  lastError?: string;
}

export interface SnoopJobMeta {
  scope?: SnoopSyncScope;
  status?: SnoopSyncStatus;
  lastError?: string;
}

export interface UiBounds {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx: number;
  cy: number;
}

export interface UiNode {
  text: string;
  contentDesc: string;
  resourceId: string;
  clickable: boolean;
  bounds: UiBounds;
}
