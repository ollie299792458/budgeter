import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import { EChart } from '../EChart';
import type { CategorySummary } from '../../types';
import { formatCurrency, getCategoryColor } from '../../utils/format';

interface CategoryDonutChartProps {
  data: CategorySummary[];
  dark: boolean;
  privacy: boolean;
  onSelectCategory?: (category: string) => void;
}

export function CategoryDonutChart({
  data,
  dark,
  privacy,
  onSelectCategory,
}: CategoryDonutChartProps) {
  const spendCategories = useMemo(() => data.filter((d) => d.spend > 0), [data]);

  const option = useMemo<EChartsOption>(() => {
    const textColor = dark ? '#cbd5e1' : '#334155';

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: dark ? '#0f172a' : '#ffffff',
        borderColor: dark ? '#334155' : '#e2e8f0',
        textStyle: { color: dark ? '#f1f5f9' : '#0f172a', fontSize: 12 },
        formatter: (params: unknown) => {
          const p = params as { name: string; value: number; percent: number };
          return `<div style="font-weight:600">${p.name}</div>
            <div style="font-variant-numeric:tabular-nums">${formatCurrency(p.value, privacy)} (${p.percent}%)</div>`;
        },
      },
      series: [
        {
          name: 'Spend by Category',
          type: 'pie',
          radius: ['52%', '78%'],
          center: ['50%', '50%'],
          avoidLabelOverlap: true,
          itemStyle: {
            borderRadius: 6,
            borderColor: dark ? '#0f172a' : '#ffffff',
            borderWidth: 2,
          },
          label: {
            color: textColor,
            fontSize: 11,
            formatter: (params: unknown) => {
              const p = params as { name: string; percent: number };
              return `${p.name}\n${p.percent.toFixed(0)}%`;
            },
          },
          labelLine: {
            length: 10,
            length2: 8,
          },
          labelLayout: { hideOverlap: true },
          data: spendCategories.map((c) => ({
            name: c.category,
            value: c.spend,
            itemStyle: { color: getCategoryColor(c.category) },
            label: { show: c.share >= 4 },
            labelLine: { show: c.share >= 4 },
          })),
        },
      ],
    };
  }, [spendCategories, dark, privacy]);

  return (
    <EChart
      option={option}
      height={320}
      onClick={(params: unknown) => {
        const p = params as { name?: string };
        if (p.name && onSelectCategory) onSelectCategory(p.name);
      }}
    />
  );
}
