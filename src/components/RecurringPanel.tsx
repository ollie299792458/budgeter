import { Repeat } from 'lucide-react';
import type { RecurringPayment } from '../types';
import { formatCurrency, getCategoryColor } from '../utils/format';

interface RecurringPanelProps {
  items: RecurringPayment[];
  privacy: boolean;
  onInspectMerchant: (merchant: string) => void;
}

const CADENCE_STYLES: Record<string, string> = {
  Weekly: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
  Monthly: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  Quarterly: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  Annual: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400',
};

export function RecurringPanel({
  items,
  privacy,
  onInspectMerchant,
}: RecurringPanelProps) {
  const totalMonthly = items.reduce((acc, i) => acc + i.monthlyEquivalent, 0);
  const totalAnnual = items.reduce((acc, i) => acc + i.annualEquivalent, 0);

  return (
    <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="rounded-lg bg-emerald-500/10 p-2 text-emerald-500">
            <Repeat className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Recurring & Subscription Radar
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Auto-detected regular cadences across {items.length} merchants
            </p>
          </div>
        </div>
        <div className="flex items-center gap-4 text-right">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Est. Monthly
            </div>
            <div className="text-base font-bold tabular-nums text-slate-900 dark:text-white">
              {formatCurrency(totalMonthly, privacy)}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Est. Annualised
            </div>
            <div className="text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {formatCurrency(totalAnnual, privacy, true)}
            </div>
          </div>
        </div>
      </div>

      {items.length === 0 ? (
        <p className="mt-6 text-center text-sm text-slate-500">
          No regular recurring charges detected in the current date range. Try expanding to All Time or Last 12M.
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="pb-2.5 font-medium">Merchant</th>
                <th className="pb-2.5 font-medium">Category</th>
                <th className="pb-2.5 font-medium">Cadence</th>
                <th className="pb-2.5 text-right font-medium">Avg Charge</th>
                <th className="pb-2.5 text-right font-medium">Annualised</th>
                <th className="pb-2.5 text-right font-medium">Charges</th>
                <th className="pb-2.5 text-right font-medium">Last Paid</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {items.slice(0, 30).map((item) => (
                <tr
                  key={item.merchant}
                  onClick={() => onInspectMerchant(item.merchant)}
                  className="cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <td className="py-2.5 font-medium text-slate-900 dark:text-slate-100">
                    {item.merchant}
                  </td>
                  <td className="py-2.5">
                    <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: getCategoryColor(item.category) }}
                      />
                      {item.category}
                    </span>
                  </td>
                  <td className="py-2.5">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        CADENCE_STYLES[item.cadence] ?? ''
                      }`}
                    >
                      {item.cadence}
                    </span>
                  </td>
                  <td className="py-2.5 text-right font-medium tabular-nums text-slate-800 dark:text-slate-200">
                    {formatCurrency(item.avgAmount, privacy)}
                  </td>
                  <td className="py-2.5 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                    {formatCurrency(item.annualEquivalent, privacy, true)}
                  </td>
                  <td className="py-2.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                    {item.occurrences}×
                  </td>
                  <td className="py-2.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                    {item.lastDate}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
