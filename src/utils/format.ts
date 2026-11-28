const gbpFormatter = new Intl.NumberFormat('en-GB', {
  style: 'currency',
  currency: 'GBP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const gbpWholeFormatter = new Intl.NumberFormat('en-GB', {
  style: 'currency',
  currency: 'GBP',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

export function formatCurrency(value: number, privacy = false, whole = false): string {
  if (privacy) return '£••••';
  return whole ? gbpWholeFormatter.format(value) : gbpFormatter.format(value);
}

export function formatCompactCurrency(value: number, privacy = false): string {
  if (privacy) return '£••';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${sign}£${(abs / 1_000_000).toFixed(1)}m`;
  if (abs >= 1_000) return `${sign}£${(abs / 1_000).toFixed(1)}k`;
  return `${sign}£${abs.toFixed(0)}`;
}

export function formatPercent(value: number | null, digits = 1): string {
  if (value === null || Number.isNaN(value) || !Number.isFinite(value)) return '—';
  return `${value.toFixed(digits)}%`;
}

export function formatMonthLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const idx = Number(m) - 1;
  if (idx < 0 || idx > 11) return yearMonth;
  return `${months[idx]} '${y.slice(2)}`;
}

export const CATEGORY_COLORS: Record<string, string> = {
  Groceries: '#10b981',
  Shopping: '#6366f1',
  Transport: '#3b82f6',
  Travel: '#0ea5e9',
  'Eating Out': '#f59e0b',
  'Home & Family': '#ec4899',
  General: '#8b5cf6',
  'Health & Beauty': '#14b8a6',
  Entertainment: '#f97316',
  Finances: '#64748b',
  Charity: '#84cc16',
  Expenses: '#ef4444',
  Cash: '#a855f7',
  Income: '#22c55e',
  'Internal Transfers': '#94a3b8',
};

const FALLBACK_PALETTE = [
  '#10b981',
  '#6366f1',
  '#f59e0b',
  '#0ea5e9',
  '#ec4899',
  '#8b5cf6',
  '#14b8a6',
  '#f97316',
  '#3b82f6',
  '#84cc16',
  '#ef4444',
  '#a855f7',
];

export function getCategoryColor(category: string): string {
  if (CATEGORY_COLORS[category]) return CATEGORY_COLORS[category];
  let hash = 0;
  for (let i = 0; i < category.length; i++) {
    hash = (hash * 31 + category.charCodeAt(i)) | 0;
  }
  return FALLBACK_PALETTE[Math.abs(hash) % FALLBACK_PALETTE.length];
}
