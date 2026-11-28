import { useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { Check, Pencil, PiggyBank, ShieldAlert } from 'lucide-react';
import { EChart } from './EChart';
import { computeMonzoPotStats } from '../data/pots';
import type { Transaction } from '../types';
import {
  formatCompactCurrency,
  formatCurrency,
  formatMonthLabel,
} from '../utils/format';

interface MonzoPotsPanelProps {
  transactions: Transaction[];
  potAliases: Record<string, string>;
  onRenamePot: (potId: string, alias: string) => void;
  onFixMiscategorizedPots: (batch: Record<string, string>) => void;
  dark: boolean;
  privacy: boolean;
}

export function MonzoPotsPanel({
  transactions,
  potAliases,
  onRenamePot,
  onFixMiscategorizedPots,
  dark,
  privacy,
}: MonzoPotsPanelProps) {
  const pots = useMemo(
    () => computeMonzoPotStats(transactions, potAliases),
    [transactions, potAliases],
  );

  const [selectedPotId, setSelectedPotId] = useState<string>('ALL_BILLS');
  const [editingPotId, setEditingPotId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<string>('');

  const allMiscategorizedIds = useMemo(
    () => pots.flatMap((p) => p.miscategorizedIds),
    [pots],
  );

  const activeMonthly = useMemo(() => {
    if (selectedPotId === 'ALL_BILLS' || selectedPotId === 'ALL_POTS') {
      const subset =
        selectedPotId === 'ALL_BILLS' ? pots.filter((p) => p.isBillsLike) : pots;
      const byMonth = new Map<string, { deposited: number; withdrawn: number }>();
      for (const p of subset) {
        for (const m of p.monthly) {
          const entry = byMonth.get(m.yearMonth) ?? { deposited: 0, withdrawn: 0 };
          entry.deposited += m.deposited;
          entry.withdrawn += m.withdrawn;
          byMonth.set(m.yearMonth, entry);
        }
      }
      let running = 0;
      return Array.from(byMonth.entries())
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([yearMonth, v]) => {
          const net = v.deposited - v.withdrawn;
          running += net;
          return {
            yearMonth,
            deposited: Math.round(v.deposited * 100) / 100,
            withdrawn: Math.round(v.withdrawn * 100) / 100,
            net: Math.round(net * 100) / 100,
            runningBalance: Math.round(running * 100) / 100,
          };
        });
    }
    return pots.find((p) => p.potId === selectedPotId)?.monthly ?? [];
  }, [pots, selectedPotId]);

  const chartOption = useMemo<EChartsOption>(() => {
    const textColor = dark ? '#94a3b8' : '#475569';
    const gridColor = dark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.08)';

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: dark ? '#0f172a' : '#ffffff',
        borderColor: dark ? '#334155' : '#e2e8f0',
        textStyle: { color: dark ? '#f1f5f9' : '#0f172a', fontSize: 12 },
        formatter: (params: unknown) => {
          const items = Array.isArray(params) ? params : [];
          if (items.length === 0) return '';
          const idx = items[0].dataIndex as number;
          const row = activeMonthly[idx];
          if (!row) return '';
          return `
            <div style="font-weight:600;margin-bottom:6px">${row.yearMonth}</div>
            <div style="display:flex;justify-content:space-between;gap:14px">
              <span style="color:#10b981">● Moved Into Pot</span>
              <strong style="font-variant-numeric:tabular-nums">${formatCurrency(row.deposited, privacy)}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;gap:14px">
              <span style="color:#f59e0b">● Pulled Out of Pot</span>
              <strong style="font-variant-numeric:tabular-nums">${formatCurrency(row.withdrawn, privacy)}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;gap:14px;margin-top:4px;padding-top:4px;border-top:1px solid ${gridColor}">
              <span style="color:#38bdf8">● Monthly Net</span>
              <strong style="font-variant-numeric:tabular-nums">${row.net >= 0 ? '+' : ''}${formatCurrency(row.net, privacy)}</strong>
            </div>
          `;
        },
      },
      legend: {
        top: 0,
        right: 0,
        textStyle: { color: textColor, fontSize: 11 },
      },
      grid: { left: 56, right: 20, top: 34, bottom: activeMonthly.length > 24 ? 50 : 28 },
      dataZoom:
        activeMonthly.length > 24
          ? [
              {
                type: 'inside',
                start: Math.max(0, 100 - (24 / activeMonthly.length) * 100),
                end: 100,
              },
              {
                type: 'slider',
                height: 16,
                bottom: 4,
                borderColor: 'transparent',
                backgroundColor: dark ? 'rgba(30,41,59,0.6)' : 'rgba(226,232,240,0.6)',
                fillerColor: 'rgba(16,185,129,0.25)',
                textStyle: { color: textColor, fontSize: 10 },
              },
            ]
          : undefined,
      xAxis: {
        type: 'category',
        data: activeMonthly.map((m) => formatMonthLabel(m.yearMonth)),
        axisLine: { lineStyle: { color: gridColor } },
        axisLabel: { color: textColor, fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: gridColor } },
        axisLabel: {
          color: textColor,
          fontSize: 11,
          formatter: (val: number) => formatCompactCurrency(val, privacy),
        },
      },
      series: [
        {
          name: 'Moved Into Pot',
          type: 'bar',
          barMaxWidth: 16,
          itemStyle: { color: '#10b981', borderRadius: [3, 3, 0, 0] },
          data: activeMonthly.map((m) => m.deposited),
        },
        {
          name: 'Pulled Out of Pot',
          type: 'bar',
          barMaxWidth: 16,
          itemStyle: { color: '#f59e0b', borderRadius: [3, 3, 0, 0] },
          data: activeMonthly.map((m) => m.withdrawn),
        },
        {
          name: 'Monthly Net',
          type: 'line',
          smooth: 0.2,
          symbolSize: 5,
          lineStyle: { width: 2, color: '#38bdf8' },
          itemStyle: { color: '#38bdf8' },
          data: activeMonthly.map((m) => m.net),
        },
      ],
    };
  }, [activeMonthly, dark, privacy]);

  if (pots.length === 0) return null;

  return (
    <div className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="rounded-lg bg-amber-500/10 p-2 text-amber-500">
            <PiggyBank className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Monzo Pots & Bills Pot Flow
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {pots.length} Monzo pots detected · pot transfers are automatically shielded from
              Income/Spend totals
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allMiscategorizedIds.length > 0 && (
            <button
              onClick={() => {
                const batch: Record<string, string> = {};
                for (const id of allMiscategorizedIds) {
                  batch[id] = 'Internal Transfers';
                }
                onFixMiscategorizedPots(batch);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-600 transition-colors hover:bg-amber-500/20 dark:text-amber-400"
              title="Re-tag Monzo pot rows that Snoop mistakenly labeled as Income/Finances to Internal Transfers"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Fix {allMiscategorizedIds.length} Miscategorized Pot Rows
            </button>
          )}

          <select
            aria-label="Select Monzo pot"
            value={selectedPotId}
            onChange={(e) => setSelectedPotId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
          >
            <option value="ALL_BILLS">Bills / Pass-Through Pots Combined</option>
            <option value="ALL_POTS">All Monzo Pots Combined</option>
            {pots.map((p) => (
              <option key={p.potId} value={p.potId}>
                {p.displayName} ({p.count}×)
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-4">
        <EChart option={chartOption} height={300} />
      </div>

      {/* Pots breakdown table with inline renaming */}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <th className="pb-2 pr-3 font-medium">Pot Name / ID</th>
              <th className="pb-2 pr-3 font-medium">Type</th>
              <th className="pb-2 pr-3 text-right font-medium">Moved In</th>
              <th className="pb-2 pr-3 text-right font-medium">Pulled Out</th>
              <th className="pb-2 pr-3 text-right font-medium">Net Change</th>
              <th className="pb-2 pr-3 text-right font-medium">Txns</th>
              <th className="pb-2 text-right font-medium">Active Range</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
            {pots.slice(0, 12).map((p) => (
              <tr
                key={p.potId}
                onClick={() => setSelectedPotId(p.potId)}
                className={`cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                  selectedPotId === p.potId ? 'bg-emerald-500/5' : ''
                }`}
              >
                <td
                  className="py-2 pr-3 font-medium text-slate-900 dark:text-slate-100"
                  onClick={(e) => {
                    if (editingPotId === p.potId) e.stopPropagation();
                  }}
                >
                  {editingPotId === p.potId ? (
                    <div className="flex items-center gap-1">
                      <input
                        autoFocus
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            onRenamePot(p.potId, editDraft);
                            setEditingPotId(null);
                          } else if (e.key === 'Escape') {
                            setEditingPotId(null);
                          }
                        }}
                        className="w-44 rounded border border-emerald-500 bg-white px-2 py-0.5 text-xs dark:bg-slate-950"
                      />
                      <button
                        onClick={() => {
                          onRenamePot(p.potId, editDraft);
                          setEditingPotId(null);
                        }}
                        className="rounded bg-emerald-500 p-1 text-white"
                      >
                        <Check className="h-3 w-3" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <span>{p.displayName}</span>
                      {p.displayName !== p.potId && (
                        <span className="font-mono text-[10px] text-slate-400">
                          {p.potId.slice(0, 12)}…
                        </span>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingPotId(p.potId);
                          setEditDraft(p.displayName);
                        }}
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                        title="Rename pot"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </td>
                <td className="py-2 pr-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      p.isBillsLike
                        ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {p.isBillsLike ? 'Bills / Pass-Through' : 'Savings / Transfer'}
                  </span>
                </td>
                <td className="py-2 pr-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatCurrency(p.deposited, privacy, true)}
                </td>
                <td className="py-2 pr-3 text-right font-mono tabular-nums text-amber-600 dark:text-amber-400">
                  {formatCurrency(p.withdrawn, privacy, true)}
                </td>
                <td className="py-2 pr-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                  {p.netFlow >= 0 ? '+' : ''}
                  {formatCurrency(p.netFlow, privacy, true)}
                </td>
                <td className="py-2 pr-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                  {p.count}
                </td>
                <td className="py-2 text-right font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  {p.firstDate.slice(0, 7)} → {p.lastDate.slice(0, 7)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
