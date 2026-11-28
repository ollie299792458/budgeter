import { describe, expect, it } from 'vitest';
import { parseTransactionsCsv } from './parser';
import {
  computeDailySpendHeatmap,
  computeKpis,
  computeMonthlyFlow,
  computeSankeyData,
  computeTimeFlow,
  computeYoYByCategory,
  detectRecurring,
  filterTransactions,
  resolveDateRange,
  resolveGranularity,
} from './analytics';
import type { FilterState } from '../types';

const SAMPLE_CSV = `Date,Merchant Name,Description,Amount,Category,Notes,Account Provider,Account Name,Status,Sub Type
2026-03-15,ASDA,ASDA STORES UK,-45.50,Groceries,,American Express,BA Amex,,
2026-03-14,,TRANSFER TO SAVINGS,-500.00,Internal Transfers,,Monzo,Monzo Current,,
2026-03-10,Netflix,NETFLIX.COM,-15.99,Entertainment,,American Express,BA Amex,,
2026-02-10,Netflix,NETFLIX.COM,-15.99,Entertainment,,American Express,BA Amex,,
2026-01-10,Netflix,NETFLIX.COM,-15.99,Entertainment,,American Express,BA Amex,,
2026-03-01,Employer Ltd,SALARY,3000.00,Income,,Monzo,Monzo Current,,
2026-03-16,Coffee Co,COFFEE CO,-4.20,Eating Out,,Monzo,Monzo Current,Pending,
2025-03-12,ASDA,ASDA STORES UK,-35.00,Groceries,,American Express,BA Amex,,
`;

const BASE_FILTERS: FilterState = {
  datePreset: 'all',
  startDate: '',
  endDate: '',
  categories: [],
  providers: [],
  accounts: [],
  excludeTransfers: true,
  excludePending: true,
  searchQuery: '',
};

describe('parser & analytics', () => {
  it('parses CSV rows and falls back to Description when Merchant Name is empty', () => {
    const txs = parseTransactionsCsv(SAMPLE_CSV);
    expect(txs).toHaveLength(8);
    const transfer = txs.find((t) => t.isTransfer);
    expect(transfer?.merchant).toBe('TRANSFER TO SAVINGS');
    expect(txs.find((t) => t.isPending)?.merchant).toBe('Coffee Co');
  });

  it('excludes internal transfers and pending transactions by default', () => {
    const txs = parseTransactionsCsv(SAMPLE_CSV);
    const filtered = filterTransactions(txs, BASE_FILTERS);
    expect(filtered).toHaveLength(6);
    expect(filtered.some((t) => t.isTransfer)).toBe(false);
    expect(filtered.some((t) => t.isPending)).toBe(false);
  });

  it('computes accurate KPIs and monthly cashflow', () => {
    const txs = filterTransactions(parseTransactionsCsv(SAMPLE_CSV), BASE_FILTERS);
    const kpis = computeKpis(txs);
    expect(kpis.totalIncome).toBe(3000);
    expect(kpis.totalSpend).toBeCloseTo(45.5 + 15.99 * 3 + 35, 2);
    expect(kpis.netCashflow).toBeCloseTo(3000 - kpis.totalSpend, 2);
    expect(kpis.topCategory?.name).toBe('Groceries');

    const monthly = computeMonthlyFlow(txs);
    expect(monthly.map((m) => m.yearMonth)).toEqual(['2025-03', '2026-01', '2026-02', '2026-03']);
  });

  it('detects monthly recurring subscriptions accurately', () => {
    const txs = filterTransactions(parseTransactionsCsv(SAMPLE_CSV), BASE_FILTERS);
    const recurring = detectRecurring(txs);
    expect(recurring).toHaveLength(1);
    expect(recurring[0].merchant).toBe('Netflix');
    expect(recurring[0].cadence).toBe('Monthly');
    expect(recurring[0].avgAmount).toBe(15.99);
    expect(recurring[0].annualEquivalent).toBeCloseTo(191.88, 2);
  });

  it('computes YoY category comparison, Sankey graph, and daily heatmap', () => {
    const txs = filterTransactions(parseTransactionsCsv(SAMPLE_CSV), BASE_FILTERS);
    const yoy = computeYoYByCategory(txs, 'Groceries');
    expect(yoy).toHaveLength(2);
    expect(yoy[0].year).toBe(2025);
    expect(yoy[0].monthly[2]).toBe(35);
    expect(yoy[1].year).toBe(2026);
    expect(yoy[1].monthly[2]).toBe(45.5);

    const sankey = computeSankeyData(txs);
    expect(sankey.nodes.length).toBeGreaterThan(3);
    expect(sankey.links.length).toBeGreaterThan(2);

    const heatmap = computeDailySpendHeatmap(txs, 2026);
    expect(heatmap.peakDay).toEqual({ date: '2026-03-15', amount: 45.5 });
  });

  it('supports granular 1W / 1M / MTD presets and daily/weekly time flow buckets', () => {
    const txs = filterTransactions(parseTransactionsCsv(SAMPLE_CSV), BASE_FILTERS);
    const range1w = resolveDateRange('last1w', txs, '', '');
    expect(range1w).toEqual({ startDate: '2026-03-09', endDate: '2026-03-15' });
    expect(resolveGranularity('auto', 7)).toBe('day');
    expect(resolveGranularity('auto', 90)).toBe('week');
    expect(resolveGranularity('auto', 365)).toBe('month');

    const filtered1w = filterTransactions(parseTransactionsCsv(SAMPLE_CSV), {
      ...BASE_FILTERS,
      datePreset: 'last1w',
    });
    const daily = computeTimeFlow(filtered1w, 'day', range1w.startDate, range1w.endDate);
    expect(daily).toHaveLength(7); // includes £0 no-spend days
    expect(daily.find((d) => d.bucket === '2026-03-15')?.spend).toBe(45.5);
    expect(daily.find((d) => d.bucket === '2026-03-11')?.spend).toBe(0);
  });
});
