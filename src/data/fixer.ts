import type { CategorySuggestion, MonthHygieneStat, Transaction } from '../types';

export const SNOOP_CATEGORIES = [
  'Groceries',
  'Shopping',
  'Transport',
  'Travel',
  'Eating Out',
  'Home & Family',
  'Health & Beauty',
  'Entertainment',
  'Finances',
  'Charity',
  'Expenses',
  'Cash',
  'Income',
  'Internal Transfers',
  'General',
] as const;

export interface MerchantRule {
  merchant: string;
  dominantCategory: string;
  dominantCount: number;
  nonGeneralTotal: number;
  consistency: number; // 0-1
}

/**
 * Learns the user's own Snoop categorization habits from cleanly-categorized transactions.
 */
export function buildMerchantTaxonomy(transactions: Transaction[]): {
  rules: Map<string, MerchantRule>;
  categoryExamples: Record<string, string[]>;
} {
  const merchantCounts = new Map<string, Map<string, number>>();
  const categoryMerchants = new Map<string, Map<string, number>>();

  for (const tx of transactions) {
    if (tx.category === 'General' || tx.category === 'Uncategorised') continue;
    const key = tx.merchant.toLowerCase();

    let mMap = merchantCounts.get(key);
    if (!mMap) {
      mMap = new Map();
      merchantCounts.set(key, mMap);
    }
    mMap.set(tx.category, (mMap.get(tx.category) ?? 0) + 1);

    let cMap = categoryMerchants.get(tx.category);
    if (!cMap) {
      cMap = new Map();
      categoryMerchants.set(tx.category, cMap);
    }
    cMap.set(tx.merchant, (cMap.get(tx.merchant) ?? 0) + 1);
  }

  const rules = new Map<string, MerchantRule>();
  for (const [merchantKey, catMap] of merchantCounts.entries()) {
    let total = 0;
    let bestCat = '';
    let bestCount = 0;
    for (const [cat, count] of catMap.entries()) {
      total += count;
      if (count > bestCount) {
        bestCount = count;
        bestCat = cat;
      }
    }
    const consistency = total > 0 ? bestCount / total : 0;
    if (total >= 3 && consistency >= 0.85 && bestCat) {
      rules.set(merchantKey, {
        merchant: merchantKey,
        dominantCategory: bestCat,
        dominantCount: bestCount,
        nonGeneralTotal: total,
        consistency,
      });
    }
  }

  const categoryExamples: Record<string, string[]> = {};
  for (const [cat, mMap] of categoryMerchants.entries()) {
    if (cat === 'Internal Transfers') continue;
    categoryExamples[cat] = Array.from(mMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name]) => name);
  }

  return { rules, categoryExamples };
}

/**
 * Evaluates each month's Snoop categorization completeness.
 */
export function computeMonthHygiene(
  transactions: Transaction[],
  rules?: Map<string, MerchantRule>,
): MonthHygieneStat[] {
  const learnedRules = rules ?? buildMerchantTaxonomy(transactions).rules;
  const byMonth = new Map<
    string,
    { totalNonTransfer: number; generalCount: number; mismatchCount: number }
  >();

  for (const tx of transactions) {
    if (tx.isTransfer) continue;
    const entry = byMonth.get(tx.yearMonth) ?? {
      totalNonTransfer: 0,
      generalCount: 0,
      mismatchCount: 0,
    };
    entry.totalNonTransfer += 1;
    if (tx.category === 'General' || tx.category === 'Uncategorised') {
      entry.generalCount += 1;
    } else {
      const rule = learnedRules.get(tx.merchant.toLowerCase());
      if (rule && rule.consistency >= 0.92 && rule.dominantCategory !== tx.category) {
        entry.mismatchCount += 1;
      }
    }
    byMonth.set(tx.yearMonth, entry);
  }

  return Array.from(byMonth.entries())
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([yearMonth, v]) => {
      const generalPct =
        v.totalNonTransfer > 0
          ? Math.round((v.generalCount / v.totalNonTransfer) * 1000) / 10
          : 0;
      const status: MonthHygieneStat['status'] =
        generalPct >= 6 || v.generalCount >= 15
          ? 'uncleaned'
          : generalPct >= 2.5 || v.generalCount >= 6
            ? 'needs-review'
            : 'clean';
      return {
        yearMonth,
        totalNonTransfer: v.totalNonTransfer,
        generalCount: v.generalCount,
        generalPct,
        mismatchCount: v.mismatchCount,
        status,
      };
    });
}

/**
 * Generates deterministic Tier-1 category fix suggestions from historical merchant patterns.
 */
export function buildHistoricalSuggestions(
  transactions: Transaction[],
  includeOutliers = true,
): Map<string, CategorySuggestion> {
  const { rules } = buildMerchantTaxonomy(transactions);
  const suggestions = new Map<string, CategorySuggestion>();

  for (const tx of transactions) {
    if (tx.isTransfer) continue;

    // Monzo pot transfers mistakenly tagged as Income/Finances/General by Snoop
    if (tx.isMonzoPot) {
      suggestions.set(tx.id, {
        txId: tx.id,
        suggestedCategory: 'Internal Transfers',
        confidence: 1,
        source: 'history',
        reason: `Monzo pot transfer (${tx.potId}) mistakenly tagged as ${tx.category}`,
      });
      continue;
    }

    const rule = rules.get(tx.merchant.toLowerCase());
    if (!rule) continue;

    const isGeneral = tx.category === 'General' || tx.category === 'Uncategorised';
    if (isGeneral) {
      suggestions.set(tx.id, {
        txId: tx.id,
        suggestedCategory: rule.dominantCategory,
        confidence: Math.round(rule.consistency * 100) / 100,
        source: 'history',
        reason: `${tx.merchant} is ${rule.dominantCategory} in ${rule.dominantCount}/${rule.nonGeneralTotal} prior txns`,
      });
    } else if (
      includeOutliers &&
      rule.consistency >= 0.92 &&
      rule.dominantCategory !== tx.category
    ) {
      suggestions.set(tx.id, {
        txId: tx.id,
        suggestedCategory: rule.dominantCategory,
        confidence: Math.round(rule.consistency * 95) / 100,
        source: 'history',
        reason: `Outlier: ${tx.merchant} is usually ${rule.dominantCategory} (${rule.dominantCount}/${rule.nonGeneralTotal} txns)`,
      });
    }
  }

  return suggestions;
}

/**
 * Applies user-accepted category overrides cleanly across all transactions.
 */
export function applyCategoryOverrides(
  transactions: Transaction[],
  overrides: Record<string, string>,
): Transaction[] {
  const keys = Object.keys(overrides);
  if (keys.length === 0) return transactions;

  return transactions.map((tx) => {
    const nextCat = overrides[tx.id];
    if (!nextCat || nextCat === tx.category) return tx;
    return {
      ...tx,
      category: nextCat,
      isTransfer: nextCat.toLowerCase() === 'internal transfers',
    };
  });
}

/**
 * Exports transactions back into Snoop CSV column format with all overrides applied.
 */
export function serializeSnoopCsv(transactions: Transaction[]): string {
  const headers = [
    'Date',
    'Merchant Name',
    'Description',
    'Amount',
    'Category',
    'Notes',
    'Account Provider',
    'Account Name',
    'Status',
    'Sub Type',
  ];
  const escape = (val: string | number) => {
    const s = String(val ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    headers.join(','),
    ...transactions.map((t) =>
      [
        t.date,
        t.rawMerchant,
        t.description,
        t.amount,
        t.category,
        t.notes,
        t.accountProvider,
        t.accountName,
        t.status,
        '',
      ]
        .map(escape)
        .join(','),
    ),
  ];
  return lines.join('\n');
}
