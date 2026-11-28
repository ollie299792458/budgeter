import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import { EChart } from '../EChart';
import type { AccountBreakdownSeries } from '../../types';
import {
  formatCompactCurrency,
  formatCurrency,
  formatMonthLabel,
} from '../../utils/format';

interface AccountsChartProps {
  data: AccountBreakdownSeries;
  dark: boolean;
  privacy: boolean;
}

const PROVIDER_PALETTE = [
  '#10b981',
  '#6366f1',
  '#f59e0b',
  '#0ea5e9',
  '#ec4899',
  '#8b5cf6',
  '#14b8a6',
  '#f97316',
  '#64748b',
];

export function AccountsChart({ data, dark, privacy }: AccountsChartProps) {
  const option = useMemo<EChartsOption>(() => {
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
          const items = (Array.isArray(params) ? params : []).filter(
            (i: { value: number }) => (i.value ?? 0) > 0,
          );
          if (items.length === 0) return '';
          const total = items.reduce((acc: number, i: { value: number }) => acc + (i.value ?? 0), 0);
          const idx = items[0].dataIndex as number;
          const header = `<div style="font-weight:600;margin-bottom:6px">${data.months[idx]} — ${formatCurrency(total, privacy)}</div>`;
          const rows = items
            .sort((a: { value: number }, b: { value: number }) => b.value - a.value)
            .map(
              (i: { color: string; seriesName: string; value: number }) =>
                `<div style="display:flex;justify-content:space-between;gap:14px">
                  <span><span style="color:${i.color}">●</span> ${i.seriesName}</span>
                  <strong style="font-variant-numeric:tabular-nums">${formatCurrency(i.value, privacy)}</strong>
                </div>`,
            )
            .join('');
          return header + rows;
        },
      },
      legend: {
        top: 0,
        left: 8,
        right: 8,
        type: 'scroll',
        pageIconSize: 11,
        textStyle: { color: textColor, fontSize: 11 },
      },
      grid: { left: 56, right: 20, top: 38, bottom: data.months.length > 24 ? 54 : 32 },
      dataZoom:
        data.months.length > 24
          ? [
              {
                type: 'inside',
                start: Math.max(0, 100 - (24 / data.months.length) * 100),
                end: 100,
              },
              {
                type: 'slider',
                height: 18,
                bottom: 4,
                borderColor: 'transparent',
                backgroundColor: dark ? 'rgba(30,41,59,0.6)' : 'rgba(226,232,240,0.6)',
                fillerColor: 'rgba(99,102,241,0.25)',
                textStyle: { color: textColor, fontSize: 10 },
              },
            ]
          : undefined,
      xAxis: {
        type: 'category',
        data: data.months.map(formatMonthLabel),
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
      series: data.keys.map((key, idx) => ({
        name: key,
        type: 'bar',
        stack: 'accounts',
        emphasis: { focus: 'series' },
        itemStyle: { color: PROVIDER_PALETTE[idx % PROVIDER_PALETTE.length] },
        data: data.series[key],
      })),
    };
  }, [data, dark, privacy]);

  return <EChart option={option} height={380} />;
}
