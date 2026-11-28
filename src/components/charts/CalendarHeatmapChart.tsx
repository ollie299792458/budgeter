import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import { EChart } from '../EChart';
import type { DailyHeatmapResult } from '../../types';
import { formatCurrency } from '../../utils/format';

interface CalendarHeatmapChartProps {
  result: DailyHeatmapResult;
  dark: boolean;
  privacy: boolean;
  onSelectDate?: (date: string) => void;
}

export function CalendarHeatmapChart({
  result,
  dark,
  privacy,
  onSelectDate,
}: CalendarHeatmapChartProps) {
  const option = useMemo<EChartsOption>(() => {
    const textColor = dark ? '#94a3b8' : '#475569';
    // Cap visual scale at 95th percentile so a single holiday/flight doesn't wash out everyday days
    const sortedVals = result.days.map((d) => d[1]).sort((a, b) => a - b);
    const p95 =
      sortedVals.length > 0
        ? sortedVals[Math.min(sortedVals.length - 1, Math.floor(sortedVals.length * 0.94))]
        : 200;
    const visualMax = Math.max(50, Math.round(p95));

    return {
      backgroundColor: 'transparent',
      tooltip: {
        backgroundColor: dark ? '#0f172a' : '#ffffff',
        borderColor: dark ? '#334155' : '#e2e8f0',
        textStyle: { color: dark ? '#f1f5f9' : '#0f172a', fontSize: 12 },
        formatter: (params: unknown) => {
          const p = params as { value: [string, number] };
          return `<div style="font-weight:600">${p.value[0]}</div>
            <div style="font-variant-numeric:tabular-nums">Spend: <strong>${formatCurrency(p.value[1], privacy)}</strong></div>`;
        },
      },
      visualMap: {
        min: 0,
        max: visualMax,
        orient: 'horizontal',
        left: 'center',
        bottom: 0,
        showLabel: !privacy,
        textStyle: { color: textColor, fontSize: 11 },
        inRange: {
          color: dark
            ? ['#1e293b', '#065f46', '#059669', '#10b981', '#f59e0b', '#f43f5e']
            : ['#f1f5f9', '#a7f3d0', '#34d399', '#10b981', '#f59e0b', '#f43f5e'],
        },
      },
      calendar: {
        top: 32,
        left: 36,
        right: 16,
        bottom: 42,
        range: String(result.year),
        cellSize: ['auto', 18],
        splitLine: {
          lineStyle: { color: dark ? '#334155' : '#cbd5e1', width: 1 },
        },
        itemStyle: {
          color: dark ? '#0f172a' : '#f8fafc',
          borderWidth: 2,
          borderColor: dark ? '#020617' : '#ffffff',
        },
        yearLabel: { show: false },
        monthLabel: { color: textColor, fontSize: 11 },
        dayLabel: { color: textColor, fontSize: 10, firstDay: 1 },
      },
      series: [
        {
          type: 'heatmap',
          coordinateSystem: 'calendar',
          data: result.days,
        },
      ],
    };
  }, [result, dark, privacy]);

  return (
    <EChart
      option={option}
      height={220}
      onClick={(params: unknown) => {
        const p = params as { value?: [string, number] };
        if (p.value?.[0] && onSelectDate) onSelectDate(p.value[0]);
      }}
    />
  );
}
