import { describe, expect, it } from 'vitest';
import { parseTransactionsCsv } from './parser';
import { filterTransactions } from './analytics';
import { computeMonzoPotStats } from './pots';
import type { FilterState } from '../types';

const POT_CSV = `Date,Merchant Name,Description,Amount,Category,Notes,Account Provider,Account Name,Status,Sub Type
2026-04-01,Bills,Bills,-2000.00,Internal Transfers,,Monzo,Monzo Joint,,
2026-04-05,Bills,Bills,850.00,Internal Transfers,,Monzo,Monzo Joint,,
2026-04-15,Bills,Bills,1150.00,Income,,Monzo,Monzo Joint,,
2026-02-01,Monzo,pot_0000000000000000000001,-1500.00,Internal Transfers,,Monzo,Monzo Joint,,
2026-02-10,Monzo,pot_0000000000000000000001,1500.00,Income,,Monzo,Monzo Joint,,
2026-04-05,Octopus Energy,OCTOPUS ENERGY,-150.00,Home & Family,,Monzo,Monzo Joint,,
`;

const DEFAULT_FILTERS: FilterState = {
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

describe('Monzo pots detection & accounting', () => {
  it('detects both pot_ IDs and named Monzo pots and shields miscategorized Income rows', () => {
    const txs = parseTransactionsCsv(POT_CSV);
    const potTxs = txs.filter((t) => t.isMonzoPot);
    expect(potTxs).toHaveLength(5);

    // Even though 2 pot withdrawals were tagged as Income by Snoop, excludeTransfers shields them
    const filtered = filterTransactions(txs, DEFAULT_FILTERS);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].merchant).toBe('Octopus Energy');
  });

  it('computes accurate deposited, withdrawn, net flow, and miscategorized counts per pot', () => {
    const txs = parseTransactionsCsv(POT_CSV);
    const stats = computeMonzoPotStats(txs, {
      pot_0000000000000000000001: 'Legacy Bills Pot',
    });

    const bills = stats.find((s) => s.potId === 'Bills');
    expect(bills?.deposited).toBe(2000);
    expect(bills?.withdrawn).toBe(2000);
    expect(bills?.netFlow).toBe(0);
    expect(bills?.miscategorizedIds).toHaveLength(1);

    const legacy = stats.find((s) => s.potId === 'pot_0000000000000000000001');
    expect(legacy?.displayName).toBe('Legacy Bills Pot');
    expect(legacy?.netFlow).toBe(0);
    expect(legacy?.miscategorizedIds).toHaveLength(1);
  });
});
