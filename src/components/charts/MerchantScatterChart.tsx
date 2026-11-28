import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import { EChart } from '../EChart';
import type { MerchantStat } from '../../types';
import {
  formatCompactCurrency,
  formatCurrency,
  getCategoryColor,
} from '../../utils/format';

interface MerchantScatterChartProps {
  merchants: MerchantStat[];
  dark: boolean;
  privacy: boolean;
  onSelectMerchant?: (merchant: string) => void;
}

export function MerchantScatterChart({
  merchants,
  dark,
  privacy,
  onSelectMerchant,
}: MerchantScatterChartProps) {
  const topMerchants = useMemo(() => merchants.slice(0, 60), [merchants]);

  const option = useMemo<EChartsOption>(() => {
    const textColor = dark ? '#94a3b8' : '#475569';
    const gridColor = dark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.08)';
    const maxTotal = Math.max(1, ...topMerchants.map((m) => m.totalSpend));

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: dark ? '#0f172a' : '#ffffff',
        borderColor: dark ? '#334155' : '#e2e8f0',
        textStyle: { color: dark ? '#f1f5f9' : '#0f172a', fontSize: 12 },
        formatter: (params: unknown) => {
          const p = params as { data: { stat: MerchantStat } };
          const s = p.data.stat;
          return `<div style="font-weight:600;margin-bottom:4px">${s.merchant}</div>
            <div style="color:${getCategoryColor(s.category)};font-size:11px;margin-bottom:4px">${s.category}</div>
            <div style="font-variant-numeric:tabular-nums">Total Spend: <strong>${formatCurrency(s.totalSpend, privacy)}</strong></div>
            <div style="font-variant-numeric:tabular-nums">Transactions: <strong>${s.count}</strong></div>
            <div style="font-variant-numeric:tabular-nums">Avg Ticket: <strong>${formatCurrency(s.avgTicket, privacy)}</strong></div>`;
        },
      },
      grid: { left: 60, right: 24, top: 36, bottom: 44 },
      xAxis: {
        type: 'log',
        name: 'Visits / Transactions (log)',
        nameLocation: 'middle',
        nameGap: 26,
        nameTextStyle: { color: textColor, fontSize: 11 },
        splitLine: { lineStyle: { color: gridColor } },
        axisLabel: { color: textColor, fontSize: 11 },
      },
      yAxis: {
        type: 'log',
        name: 'Avg Ticket (£, log)',
        nameTextStyle: { color: textColor, fontSize: 11 },
        splitLine: { lineStyle: { color: gridColor } },
        axisLabel: {
          color: textColor,
          fontSize: 11,
          formatter: (val: number) => formatCompactCurrency(val, privacy),
        },
      },
      series: [
        {
          type: 'scatter',
          data: topMerchants
            .filter((m) => m.count > 0 && m.avgTicket > 0)
            .map((m) => ({
              value: [m.count, m.avgTicket],
              symbolSize: Math.max(10, Math.min(44, Math.sqrt(m.totalSpend / maxTotal) * 44)),
              itemStyle: {
                color: getCategoryColor(m.category),
                opacity: 0.82,
              },
              stat: m,
            })),
        },
      ],
    };
  }, [topMerchants, dark, privacy]);

  return (
    <EChart
      option={option}
      height={360}
      onClick={(params: unknown) => {
        const p = params as { data?: { stat?: MerchantStat } };
        if (p.data?.stat && onSelectMerchant) {
          onSelectMerchant(p.data.stat.merchant);
        }
      }}
    />
  );
}
