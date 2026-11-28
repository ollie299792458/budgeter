import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import { EChart } from '../EChart';
import type { YoYSeries } from '../../types';
import { formatCompactCurrency, formatCurrency } from '../../utils/format';

interface YoYChartProps {
  series: YoYSeries[];
  cumulative: boolean;
  dark: boolean;
  privacy: boolean;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const YEAR_COLORS = ['#94a3b8', '#64748b', '#38bdf8', '#818cf8', '#f59e0b', '#10b981'];

export function YoYChart({ series, cumulative, dark, privacy }: YoYChartProps) {
  const option = useMemo<EChartsOption>(() => {
    const textColor = dark ? '#94a3b8' : '#475569';
    const gridColor = dark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.08)';

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: dark ? '#0f172a' : '#ffffff',
        borderColor: dark ? '#334155' : '#e2e8f0',
        textStyle: { color: dark ? '#f1f5f9' : '#0f172a', fontSize: 12 },
        formatter: (params: unknown) => {
          const items = Array.isArray(params) ? params : [];
          if (items.length === 0) return '';
          const header = `<div style="font-weight:600;margin-bottom:6px">${items[0].axisValue}${cumulative ? ' (YTD Cumulative)' : ''}</div>`;
          const rows = items
            .map(
              (item: { color: string; seriesName: string; value: number }) =>
                `<div style="display:flex;justify-content:space-between;gap:16px">
                  <span><span style="color:${item.color}">●</span> ${item.seriesName}</span>
                  <strong style="font-variant-numeric:tabular-nums">${formatCurrency(item.value ?? 0, privacy)}</strong>
                </div>`,
            )
            .join('');
          return header + rows;
        },
      },
      legend: {
        top: 0,
        right: 0,
        textStyle: { color: textColor, fontSize: 12 },
      },
      grid: { left: 56, right: 20, top: 36, bottom: 28 },
      xAxis: {
        type: 'category',
        data: MONTHS,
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
      series: series.map((s, idx) => {
        const isLatest = idx === series.length - 1;
        const color = YEAR_COLORS[idx % YEAR_COLORS.length];
        return {
          name: String(s.year),
          type: 'line',
          smooth: 0.25,
          symbolSize: isLatest ? 7 : 5,
          lineStyle: {
            width: isLatest ? 3 : 2,
            type: isLatest ? 'solid' : 'solid',
            opacity: isLatest ? 1 : 0.72,
          },
          itemStyle: { color },
          data: cumulative ? s.cumulative : s.monthly,
        };
      }),
    };
  }, [series, cumulative, dark, privacy]);

  return <EChart option={option} height={340} />;
}
