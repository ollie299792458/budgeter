import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import { EChart } from '../EChart';
import type { SankeyGraph } from '../../types';
import { formatCurrency } from '../../utils/format';

interface SankeyChartProps {
  graph: SankeyGraph;
  dark: boolean;
  privacy: boolean;
  onSelectNode?: (name: string, depth: number) => void;
}

export function SankeyChart({ graph, dark, privacy, onSelectNode }: SankeyChartProps) {
  const option = useMemo<EChartsOption>(() => {
    const labelColor = dark ? '#e2e8f0' : '#1e293b';

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        triggerOn: 'mousemove',
        backgroundColor: dark ? '#0f172a' : '#ffffff',
        borderColor: dark ? '#334155' : '#e2e8f0',
        textStyle: { color: dark ? '#f1f5f9' : '#0f172a', fontSize: 12 },
        formatter: (params: unknown) => {
          const p = params as {
            dataType: string;
            name: string;
            value: number;
            data: { source?: string; target?: string; value?: number };
          };
          if (p.dataType === 'edge') {
            return `<div style="font-weight:600">${p.data.source} → ${p.data.target}</div>
              <div style="font-variant-numeric:tabular-nums">${formatCurrency(p.data.value ?? 0, privacy)}</div>`;
          }
          return `<div style="font-weight:600">${p.name}</div>
            <div style="font-variant-numeric:tabular-nums">${formatCurrency(p.value ?? 0, privacy)}</div>`;
        },
      },
      series: [
        {
          type: 'sankey',
          left: 16,
          right: 190,
          top: 16,
          bottom: 16,
          nodeWidth: 16,
          nodeGap: 10,
          draggable: false,
          emphasis: { focus: 'adjacency' },
          data: graph.nodes,
          links: graph.links,
          lineStyle: {
            color: 'gradient',
            curveness: 0.5,
            opacity: dark ? 0.35 : 0.4,
          },
          label: {
            color: labelColor,
            fontSize: 11,
            fontWeight: 500,
            formatter: (params: unknown) => {
              const p = params as { name: string };
              return p.name.length > 24 ? `${p.name.slice(0, 23)}…` : p.name;
            },
          },
        },
      ],
    };
  }, [graph, dark, privacy]);

  if (graph.nodes.length === 0) {
    return (
      <div className="flex h-[520px] items-center justify-center text-sm text-slate-500">
        No spend data available for Sankey diagram in the current selection.
      </div>
    );
  }

  return (
    <EChart
      option={option}
      height={580}
      onClick={(params: unknown) => {
        const p = params as { dataType?: string; name?: string; data?: { depth?: number } };
        if (p.dataType === 'node' && p.name && typeof p.data?.depth === 'number') {
          onSelectNode?.(p.name, p.data.depth);
        }
      }}
    />
  );
}
