import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import { EChart } from '../EChart';
import type { TimeFlowBucket } from '../../types';
import { formatCompactCurrency, formatCurrency } from '../../utils/format';

interface CashflowChartProps {
  data: TimeFlowBucket[];
  granularity: 'day' | 'week' | 'month';
  dark: boolean;
  privacy: boolean;
  onSelectBucket?: (bucket: string, granularity: 'day' | 'week' | 'month') => void;
}

export function CashflowChart({
  data,
  granularity,
  dark,
  privacy,
  onSelectBucket,
}: CashflowChartProps) {
  const option = useMemo<EChartsOption>(() => {
    const textColor = dark ? '#94a3b8' : '#475569';
    const gridColor = dark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.08)';
    const zoomThreshold = granularity === 'day' ? 35 : 24;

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
          const row = data[idx];
          if (!row) return '';
          const title =
            granularity === 'week' ? `Week of ${row.bucket}` : row.bucket;
          return `
            <div style="font-weight:600;margin-bottom:6px">${title} (${row.count} txns)</div>
            <div style="display:flex;justify-content:space-between;gap:16px">
              <span style="color:#10b981">● Income</span>
              <strong style="font-variant-numeric:tabular-nums">${formatCurrency(row.income, privacy)}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;gap:16px">
              <span style="color:#f43f5e">● Spend</span>
              <strong style="font-variant-numeric:tabular-nums">${formatCurrency(row.spend, privacy)}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;gap:16px;margin-top:4px;padding-top:4px;border-top:1px solid ${gridColor}">
              <span style="color:#38bdf8">● Net</span>
              <strong style="font-variant-numeric:tabular-nums">${row.net >= 0 ? '+' : ''}${formatCurrency(row.net, privacy)}</strong>
            </div>
          `;
        },
      },
      legend: {
        top: 0,
        right: 0,
        textStyle: { color: textColor, fontSize: 12 },
      },
      grid: { left: 56, right: 20, top: 36, bottom: data.length > zoomThreshold ? 54 : 32 },
      dataZoom:
        data.length > zoomThreshold
          ? [
              {
                type: 'inside',
                start: Math.max(0, 100 - (zoomThreshold / data.length) * 100),
                end: 100,
              },
              {
                type: 'slider',
                height: 18,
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
        data: data.map((d) => d.label),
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
          name: 'Income',
          type: 'bar',
          barMaxWidth: 20,
          itemStyle: { color: '#10b981', borderRadius: [4, 4, 0, 0] },
          data: data.map((d) => d.income),
        },
        {
          name: 'Spend',
          type: 'bar',
          barMaxWidth: 20,
          itemStyle: { color: '#f43f5e', borderRadius: [4, 4, 0, 0] },
          data: data.map((d) => d.spend),
        },
        {
          name: 'Net Cashflow',
          type: 'line',
          smooth: 0.25,
          symbol: 'circle',
          symbolSize: 5,
          lineStyle: { width: 2.5, color: '#38bdf8' },
          itemStyle: { color: '#38bdf8' },
          data: data.map((d) => d.net),
        },
      ],
    };
  }, [data, granularity, dark, privacy]);

  return (
    <EChart
      option={option}
      height={360}
      onClick={(params: unknown) => {
        const p = params as { dataIndex?: number };
        if (typeof p.dataIndex === 'number' && data[p.dataIndex] && onSelectBucket) {
          onSelectBucket(data[p.dataIndex].bucket, granularity);
        }
      }}
    />
  );
}
