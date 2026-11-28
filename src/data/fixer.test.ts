import { describe, expect, it } from 'vitest';
import { parseTransactionsCsv } from './parser';
import {
  applyCategoryOverrides,
  buildHistoricalSuggestions,
  buildMerchantTaxonomy,
  computeMonthHygiene,
  serializeSnoopCsv,
} from './fixer';

const FIXER_CSV = `Date,Merchant Name,Description,Amount,Category,Notes,Account Provider,Account Name,Status,Sub Type
2026-01-10,Taobao.Com,TAOBAO,-22.00,General,,American Express,BA Amex,,
2026-01-12,Unknown Corner Shop,CORNER SHOP,-9.50,General,,Monzo,Monzo Current,,
2026-03-01,Taobao.Com,TAOBAO,-18.00,Shopping,,American Express,BA Amex,,
2026-03-05,Taobao.Com,TAOBAO,-30.00,Shopping,,American Express,BA Amex,,
2026-03-10,Taobao.Com,TAOBAO,-12.00,Shopping,,American Express,BA Amex,,
2026-03-12,Tesco,TESCO STORES,-45.00,Groceries,,American Express,BA Amex,,
`;

describe('Snoop category fixer', () => {
  it('learns dominant merchant rules and builds category examples', () => {
    const txs = parseTransactionsCsv(FIXER_CSV);
    const { rules, categoryExamples } = buildMerchantTaxonomy(txs);
    const taobao = rules.get('taobao.com');
    expect(taobao?.dominantCategory).toBe('Shopping');
    expect(taobao?.consistency).toBe(1);
    expect(categoryExamples.Shopping).toContain('Taobao.Com');
  });

  it('scores uncleaned months vs clean months accurately', () => {
    const txs = parseTransactionsCsv(FIXER_CSV);
    const hygiene = computeMonthHygiene(txs);
    const jan = hygiene.find((m) => m.yearMonth === '2026-01');
    const mar = hygiene.find((m) => m.yearMonth === '2026-03');
    expect(jan?.generalCount).toBe(2);
    expect(jan?.status).toBe('uncleaned');
    expect(mar?.generalCount).toBe(0);
    expect(mar?.status).toBe('clean');
  });

  it('suggests historical fixes for known merchants stuck in General', () => {
    const txs = parseTransactionsCsv(FIXER_CSV);
    const suggestions = buildHistoricalSuggestions(txs);
    const taobaoGen = txs.find((t) => t.merchant === 'Taobao.Com' && t.category === 'General');
    expect(taobaoGen).toBeDefined();
    const sug = suggestions.get(taobaoGen!.id);
    expect(sug?.suggestedCategory).toBe('Shopping');
    expect(sug?.source).toBe('history');
    expect(sug?.confidence).toBe(1);
  });

  it('applies category overrides and serializes valid Snoop CSV', () => {
    const txs = parseTransactionsCsv(FIXER_CSV);
    const target = txs.find((t) => t.category === 'General')!;
    const updated = applyCategoryOverrides(txs, { [target.id]: 'Shopping' });
    expect(updated.find((t) => t.id === target.id)?.category).toBe('Shopping');

    const csv = serializeSnoopCsv(updated);
    expect(csv.split('\n')[0]).toBe(
      'Date,Merchant Name,Description,Amount,Category,Notes,Account Provider,Account Name,Status,Sub Type',
    );
    expect(csv).toContain('Shopping');
  });
});
