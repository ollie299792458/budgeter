import { useMemo, useRef, useState } from 'react';
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowUpDown, Download, Search, X } from 'lucide-react';
import type { Transaction } from '../types';
import { formatCurrency, getCategoryColor } from '../utils/format';

interface TransactionTableProps {
  transactions: Transaction[];
  searchQuery: string;
  onSearchChange: (q: string) => void;
  privacy: boolean;
}

export function TransactionTable({
  transactions,
  searchQuery,
  onSearchChange,
  privacy,
}: TransactionTableProps) {
  const [sorting, setSorting] = useState<SortingState>([{ id: 'date', desc: true }]);
  const parentRef = useRef<HTMLDivElement | null>(null);

  const columns = useMemo<ColumnDef<Transaction>[]>(
    () => [
      {
        accessorKey: 'date',
        header: 'Date',
        size: 112,
        cell: (info) => (
          <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {info.getValue<string>()}
          </span>
        ),
      },
      {
        accessorKey: 'merchant',
        header: 'Merchant',
        size: 220,
        cell: (info) => {
          const row = info.row.original;
          return (
            <div className="truncate">
              <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                {row.merchant}
              </div>
              {row.description && row.description !== row.merchant && (
                <div className="truncate text-[11px] text-slate-400">{row.description}</div>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: 'category',
        header: 'Category',
        size: 150,
        cell: (info) => {
          const cat = info.getValue<string>();
          return (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: getCategoryColor(cat) }}
              />
              {cat}
            </span>
          );
        },
      },
      {
        accessorKey: 'accountName',
        header: 'Account',
        size: 180,
        cell: (info) => {
          const row = info.row.original;
          return (
            <div className="truncate">
              <div className="truncate text-xs text-slate-700 dark:text-slate-300">
                {row.accountName}
              </div>
              <div className="truncate text-[11px] text-slate-400">{row.accountProvider}</div>
            </div>
          );
        },
      },
      {
        accessorKey: 'amount',
        header: () => <div className="text-right">Amount</div>,
        size: 120,
        cell: (info) => {
          const val = info.getValue<number>();
          const isPositive = val > 0;
          return (
            <div
              className={`text-right font-mono text-xs font-semibold tabular-nums ${
                isPositive
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {isPositive ? '+' : ''}
              {formatCurrency(val, privacy)}
            </div>
          );
        },
      },
    ],
    [privacy],
  );

  const table = useReactTable({
    data: transactions,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const { rows } = table.getRowModel();

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 50,
    overscan: 12,
  });

  const handleExportCsv = () => {
    const header = ['Date', 'Merchant', 'Description', 'Amount', 'Category', 'Provider', 'Account', 'Notes'];
    const escape = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = [
      header.join(','),
      ...rows.map((r) => {
        const t = r.original;
        return [
          t.date,
          t.merchant,
          t.description,
          t.amount,
          t.category,
          t.accountProvider,
          t.accountName,
          t.notes,
        ]
          .map(escape)
          .join(',');
      }),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `budgeter-filtered-${rows.length}-rows.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800/80 dark:bg-slate-900/70">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-4 py-3 dark:border-slate-800/80">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search merchant, description, category, notes..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
          />
          {searchQuery && (
            <button
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Showing {rows.length.toLocaleString()} transactions
          </span>
          <button
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Header */}
      <div className="grid grid-cols-[110px_minmax(180px,1.5fr)_150px_minmax(150px,1fr)_120px] border-b border-slate-200 bg-slate-50/80 px-4 py-2 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        {table.getFlatHeaders().map((header) => (
          <button
            key={header.id}
            onClick={header.column.getToggleSortingHandler()}
            className={`flex items-center gap-1 text-left hover:text-slate-900 dark:hover:text-white ${
              header.id === 'amount' ? 'justify-end' : ''
            }`}
          >
            {flexRender(header.column.columnDef.header, header.getContext())}
            <ArrowUpDown className="h-3 w-3 opacity-50" />
          </button>
        ))}
      </div>

      {/* Virtualized body */}
      <div ref={parentRef} className="h-[560px] overflow-auto">
        {rows.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-500">
            No transactions match the current filters.
          </div>
        ) : (
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              position: 'relative',
              width: '100%',
            }}
          >
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const row = rows[virtualRow.index];
              return (
                <div
                  key={row.id}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: `${virtualRow.size}px`,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                  className="grid grid-cols-[110px_minmax(180px,1.5fr)_150px_minmax(150px,1fr)_120px] items-center border-b border-slate-100 px-4 text-xs transition-colors hover:bg-slate-50 dark:border-slate-800/50 dark:hover:bg-slate-800/40"
                >
                  {row.getVisibleCells().map((cell) => (
                    <div key={cell.id} className="min-w-0 pr-2">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
