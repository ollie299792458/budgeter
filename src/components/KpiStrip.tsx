import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarRange,
  PiggyBank,
  Wallet,
} from 'lucide-react';
import type { KpiMetrics } from '../types';
import { formatCurrency, formatPercent } from '../utils/format';

interface KpiStripProps {
  kpis: KpiMetrics;
  privacy: boolean;
}

export function KpiStrip({ kpis, privacy }: KpiStripProps) {
  const cards = [
    {
      label: 'Total Spend',
      value: formatCurrency(kpis.totalSpend, privacy, true),
      sub: kpis.topCategory
        ? `Top: ${kpis.topCategory.name} (${formatCurrency(kpis.topCategory.amount, privacy, true)})`
        : 'No spend in range',
      icon: ArrowDownRight,
      accent: 'text-rose-500 bg-rose-500/10',
    },
    {
      label: 'Total Income',
      value: formatCurrency(kpis.totalIncome, privacy, true),
      sub: `${kpis.transactionCount.toLocaleString()} transactions`,
      icon: ArrowUpRight,
      accent: 'text-emerald-500 bg-emerald-500/10',
    },
    {
      label: 'Net Cashflow',
      value: `${kpis.netCashflow >= 0 ? '+' : ''}${formatCurrency(kpis.netCashflow, privacy, true)}`,
      sub: kpis.netCashflow >= 0 ? 'Positive surplus' : 'Net outflow',
      icon: Wallet,
      accent:
        kpis.netCashflow >= 0
          ? 'text-emerald-500 bg-emerald-500/10'
          : 'text-amber-500 bg-amber-500/10',
    },
    {
      label: 'Savings Rate',
      value: formatPercent(kpis.savingsRate),
      sub: kpis.totalIncome > 0 ? 'Of total income retained' : 'No income in selection',
      icon: PiggyBank,
      accent: 'text-indigo-500 bg-indigo-500/10',
    },
    {
      label:
        kpis.spanDays <= 45
          ? 'Avg Daily Spend'
          : kpis.spanDays <= 120
            ? 'Avg Weekly Spend'
            : 'Avg Monthly Spend',
      value:
        kpis.spanDays <= 45
          ? formatCurrency(kpis.avgDailySpend, privacy, false)
          : kpis.spanDays <= 120
            ? formatCurrency(kpis.avgDailySpend * 7, privacy, true)
            : formatCurrency(kpis.avgMonthlySpend, privacy, true),
      sub:
        kpis.spanDays <= 45
          ? `Across ${kpis.spanDays} day${kpis.spanDays === 1 ? '' : 's'}`
          : kpis.spanDays <= 120
            ? `Across ${Math.max(1, Math.round(kpis.spanDays / 7))} weeks`
            : `Across ${kpis.activeMonths} active month${kpis.activeMonths === 1 ? '' : 's'}`,
      icon: CalendarRange,
      accent: 'text-sky-500 bg-sky-500/10',
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div
            key={card.label}
            className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-sm transition-shadow hover:shadow-md dark:border-slate-800/80 dark:bg-slate-900/70"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {card.label}
              </span>
              <span className={`rounded-lg p-1.5 ${card.accent}`}>
                <Icon className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">
              {card.value}
            </div>
            <div className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
              {card.sub}
            </div>
          </div>
        );
      })}
    </div>
  );
}
