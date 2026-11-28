import type {
  AccountBreakdownSeries,
  CategorySummary,
  DailyHeatmapResult,
  DatePreset,
  FilterState,
  KpiMetrics,
  MerchantStat,
  MonthlyFlow,
  RecurringCadence,
  RecurringPayment,
  SankeyGraph,
  TimeFlowBucket,
  TimeGranularity,
  Transaction,
  YoYSeries,
} from '../types';
import { formatMonthLabel, getCategoryColor } from '../utils/format';

function shiftDays(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function diffDaysInclusive(startIso: string, endIso: string): number {
  if (!startIso || !endIso) return 1;
  const startMs = Date.parse(`${startIso}T00:00:00Z`);
  const endMs = Date.parse(`${endIso}T00:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return 1;
  return Math.floor((endMs - startMs) / 86_400_000) + 1;
}

function getIsoWeekStart(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMonday);
  return dt.toISOString().slice(0, 10);
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatShortDay(isoDate: string): string {
  const [, m, d] = isoDate.split('-').map(Number);
  return `${d} ${SHORT_MONTHS[m - 1] ?? m}`;
}

export function resolveDateRange(
  preset: DatePreset,
  allTransactions: Transaction[],
  customStart: string,
  customEnd: string,
): { startDate: string; endDate: string } {
  if (allTransactions.length === 0) {
    return { startDate: '', endDate: '' };
  }
  // allTransactions is sorted desc by date
  const latest = allTransactions[0].date;
  const earliest = allTransactions[allTransactions.length - 1].date;

  if (preset === 'all') return { startDate: earliest, endDate: latest };
  if (preset === 'custom') {
    return {
      startDate: customStart || earliest,
      endDate: customEnd || latest,
    };
  }
  if (preset === 'last1w') return { startDate: shiftDays(latest, -6), endDate: latest };
  if (preset === 'last2w') return { startDate: shiftDays(latest, -13), endDate: latest };
  if (preset === 'last1m') return { startDate: shiftDays(latest, -29), endDate: latest };
  if (preset === 'thisMonth') return { startDate: `${latest.slice(0, 7)}-01`, endDate: latest };
  if (preset === 'last3m') return { startDate: shiftDays(latest, -89), endDate: latest };
  if (preset === 'last6m') return { startDate: shiftDays(latest, -179), endDate: latest };
  if (preset === 'last12m') {
    const [y, m, d] = latest.split('-').map(Number);
    const startYear = y - 1;
    const start = `${startYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return { startDate: start, endDate: latest };
  }
  // Specific year preset ('2026', '2025', etc.)
  return { startDate: `${preset}-01-01`, endDate: `${preset}-12-31` };
}

export function resolveGranularity(
  granularity: TimeGranularity,
  spanDays: number,
): 'day' | 'week' | 'month' {
  if (granularity !== 'auto') return granularity;
  if (spanDays <= 45) return 'day';
  if (spanDays <= 190) return 'week';
  return 'month';
}

export function filterTransactions(
  transactions: Transaction[],
  filters: FilterState,
): Transaction[] {
  const { startDate, endDate } = resolveDateRange(
    filters.datePreset,
    transactions,
    filters.startDate,
    filters.endDate,
  );
  const catSet = filters.categories.length > 0 ? new Set(filters.categories) : null;
  const provSet = filters.providers.length > 0 ? new Set(filters.providers) : null;
  const accSet = filters.accounts.length > 0 ? new Set(filters.accounts) : null;
  const q = filters.searchQuery.trim().toLowerCase();

  return transactions.filter((tx) => {
    if (filters.excludeTransfers && (tx.isTransfer || tx.isMonzoPot)) return false;
    if (filters.excludePending && tx.isPending) return false;
    if (startDate && tx.date < startDate) return false;
    if (endDate && tx.date > endDate) return false;
    if (catSet && !catSet.has(tx.category)) return false;
    if (provSet && !provSet.has(tx.accountProvider)) return false;
    if (accSet && !accSet.has(tx.accountName)) return false;
    if (q) {
      const hay = `${tx.merchant} ${tx.description} ${tx.category} ${tx.notes} ${tx.accountName} ${tx.accountProvider}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function computeKpis(
  transactions: Transaction[],
  rangeStart?: string,
  rangeEnd?: string,
): KpiMetrics {
  let totalSpend = 0;
  let totalIncome = 0;
  const months = new Set<string>();
  const categorySpend = new Map<string, number>();

  for (const tx of transactions) {
    months.add(tx.yearMonth);
    if (tx.amount < 0) {
      const spend = -tx.amount;
      totalSpend += spend;
      categorySpend.set(tx.category, (categorySpend.get(tx.category) ?? 0) + spend);
    } else if (tx.amount > 0) {
      totalIncome += tx.amount;
    }
  }

  const netCashflow = totalIncome - totalSpend;
  const savingsRate = totalIncome > 0 ? (netCashflow / totalIncome) * 100 : null;
  const activeMonths = Math.max(1, months.size);
  const avgMonthlySpend = totalSpend / activeMonths;

  const effectiveStart =
    rangeStart || (transactions.length > 0 ? transactions[transactions.length - 1].date : '');
  const effectiveEnd = rangeEnd || (transactions.length > 0 ? transactions[0].date : '');
  const spanDays = diffDaysInclusive(effectiveStart, effectiveEnd);
  const avgDailySpend = totalSpend / spanDays;

  let topCategory: { name: string; amount: number } | null = null;
  for (const [name, amount] of categorySpend.entries()) {
    if (!topCategory || amount > topCategory.amount) {
      topCategory = { name, amount };
    }
  }

  return {
    totalSpend,
    totalIncome,
    netCashflow,
    savingsRate,
    avgMonthlySpend,
    avgDailySpend,
    spanDays,
    transactionCount: transactions.length,
    activeMonths: months.size,
    topCategory,
  };
}

export function computeTimeFlow(
  transactions: Transaction[],
  granularity: 'day' | 'week' | 'month',
  rangeStart?: string,
  rangeEnd?: string,
): TimeFlowBucket[] {
  const byBucket = new Map<string, { income: number; spend: number; count: number }>();

  // Pre-fill every calendar day in short daily ranges so £0 no-spend days appear cleanly
  if (granularity === 'day' && rangeStart && rangeEnd) {
    const days = diffDaysInclusive(rangeStart, rangeEnd);
    if (days <= 95) {
      for (let i = 0; i < days; i++) {
        byBucket.set(shiftDays(rangeStart, i), { income: 0, spend: 0, count: 0 });
      }
    }
  }

  for (const tx of transactions) {
    const key =
      granularity === 'day'
        ? tx.date
        : granularity === 'week'
          ? getIsoWeekStart(tx.date)
          : tx.yearMonth;
    const entry = byBucket.get(key) ?? { income: 0, spend: 0, count: 0 };
    if (tx.amount < 0) entry.spend += -tx.amount;
    else if (tx.amount > 0) entry.income += tx.amount;
    entry.count += 1;
    byBucket.set(key, entry);
  }

  return Array.from(byBucket.entries())
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([bucket, v]) => {
      const net = v.income - v.spend;
      const label =
        granularity === 'day'
          ? formatShortDay(bucket)
          : granularity === 'week'
            ? `Wk ${formatShortDay(bucket)}`
            : formatMonthLabel(bucket);
      return {
        bucket,
        label,
        income: round2(v.income),
        spend: round2(v.spend),
        net: round2(net),
        savingsRate: v.income > 0 ? round2((net / v.income) * 100) : null,
        count: v.count,
      };
    });
}

export function computeMonthlyFlow(transactions: Transaction[]): MonthlyFlow[] {
  const byMonth = new Map<string, { income: number; spend: number; count: number }>();

  for (const tx of transactions) {
    const entry = byMonth.get(tx.yearMonth) ?? { income: 0, spend: 0, count: 0 };
    if (tx.amount < 0) entry.spend += -tx.amount;
    else if (tx.amount > 0) entry.income += tx.amount;
    entry.count += 1;
    byMonth.set(tx.yearMonth, entry);
  }

  return Array.from(byMonth.entries())
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([yearMonth, v]) => {
      const net = v.income - v.spend;
      return {
        yearMonth,
        income: round2(v.income),
        spend: round2(v.spend),
        net: round2(net),
        savingsRate: v.income > 0 ? round2((net / v.income) * 100) : null,
        count: v.count,
      };
    });
}

export function computeCategorySummaries(transactions: Transaction[]): CategorySummary[] {
  const map = new Map<string, { spend: number; income: number; count: number }>();
  let totalSpend = 0;

  for (const tx of transactions) {
    const entry = map.get(tx.category) ?? { spend: 0, income: 0, count: 0 };
    if (tx.amount < 0) {
      entry.spend += -tx.amount;
      totalSpend += -tx.amount;
    } else if (tx.amount > 0) {
      entry.income += tx.amount;
    }
    entry.count += 1;
    map.set(tx.category, entry);
  }

  return Array.from(map.entries())
    .map(([category, v]) => ({
      category,
      spend: round2(v.spend),
      income: round2(v.income),
      count: v.count,
      share: totalSpend > 0 ? round2((v.spend / totalSpend) * 100) : 0,
    }))
    .sort((a, b) => b.spend - a.spend);
}

export function computeSankeyData(
  transactions: Transaction[],
  topCategoriesCount = 9,
  topMerchantsPerCategory = 3,
): SankeyGraph {
  const catSpend = new Map<string, number>();
  const catMerchants = new Map<string, Map<string, number>>();
  let totalIncome = 0;
  let totalSpend = 0;

  for (const tx of transactions) {
    if (tx.amount > 0) {
      totalIncome += tx.amount;
    } else if (tx.amount < 0) {
      const spend = -tx.amount;
      totalSpend += spend;
      catSpend.set(tx.category, (catSpend.get(tx.category) ?? 0) + spend);
      let mMap = catMerchants.get(tx.category);
      if (!mMap) {
        mMap = new Map();
        catMerchants.set(tx.category, mMap);
      }
      mMap.set(tx.merchant, (mMap.get(tx.merchant) ?? 0) + spend);
    }
  }

  if (totalSpend === 0) {
    return { nodes: [], links: [] };
  }

  const nodesMap = new Map<string, { name: string; depth: number; color?: string }>();
  const links: { source: string; target: string; value: number }[] = [];

  const addNode = (name: string, depth: number, color?: string) => {
    if (!nodesMap.has(name)) {
      nodesMap.set(name, { name, depth, color });
    }
  };

  const rootName = totalIncome > 0 ? 'Total Cashflow' : 'Total Spend';
  addNode(rootName, 0, '#10b981');

  if (totalIncome > totalSpend) {
    const netSavings = round2(totalIncome - totalSpend);
    addNode('Net Savings', 1, '#22c55e');
    links.push({ source: rootName, target: 'Net Savings', value: netSavings });
  }

  const sortedCats = Array.from(catSpend.entries()).sort((a, b) => b[1] - a[1]);
  const primaryCats = sortedCats.slice(0, topCategoriesCount);
  const otherCats = sortedCats.slice(topCategoriesCount);

  for (const [cat, spend] of primaryCats) {
    const catNodeName = cat;
    const color = getCategoryColor(cat);
    addNode(catNodeName, 1, color);
    links.push({ source: rootName, target: catNodeName, value: round2(spend) });

    const mMap = catMerchants.get(cat);
    if (mMap) {
      const sortedMerchants = Array.from(mMap.entries()).sort((a, b) => b[1] - a[1]);
      const topM = sortedMerchants.slice(0, topMerchantsPerCategory);
      let accounted = 0;
      for (const [merchant, mSpend] of topM) {
        // Avoid cycle/collision if a merchant shares a name with a category
        const mNodeName = nodesMap.has(merchant) ? `${merchant} (${cat})` : merchant;
        addNode(mNodeName, 2, color);
        links.push({ source: catNodeName, target: mNodeName, value: round2(mSpend) });
        accounted += mSpend;
      }
      const remainder = spend - accounted;
      if (remainder > 1) {
        const otherMNode = `Other ${cat}`;
        addNode(otherMNode, 2, '#64748b');
        links.push({ source: catNodeName, target: otherMNode, value: round2(remainder) });
      }
    }
  }

  if (otherCats.length > 0) {
    const otherTotal = otherCats.reduce((acc, [, v]) => acc + v, 0);
    if (otherTotal > 0) {
      addNode('Other Categories', 1, '#64748b');
      links.push({ source: rootName, target: 'Other Categories', value: round2(otherTotal) });
    }
  }

  return {
    nodes: Array.from(nodesMap.values()).map((n) => ({
      name: n.name,
      depth: n.depth,
      itemStyle: n.color ? { color: n.color } : undefined,
    })),
    links,
  };
}

export function computeYoYByCategory(
  transactions: Transaction[],
  category: string | 'ALL',
): YoYSeries[] {
  const byYear = new Map<number, number[]>();

  for (const tx of transactions) {
    if (tx.amount >= 0) continue;
    if (category !== 'ALL' && tx.category !== category) continue;
    let arr = byYear.get(tx.year);
    if (!arr) {
      arr = Array(12).fill(0);
      byYear.set(tx.year, arr);
    }
    arr[tx.month - 1] += -tx.amount;
  }

  return Array.from(byYear.entries())
    .sort(([a], [b]) => a - b)
    .map(([year, monthlyRaw]) => {
      const monthly = monthlyRaw.map(round2);
      const cumulative: number[] = [];
      let running = 0;
      for (const v of monthly) {
        running += v;
        cumulative.push(round2(running));
      }
      return {
        year,
        monthly,
        cumulative,
        total: round2(running),
      };
    });
}

export function computeDailySpendHeatmap(
  transactions: Transaction[],
  year: number,
): DailyHeatmapResult {
  const dayMap = new Map<string, number>();

  for (const tx of transactions) {
    if (tx.year !== year || tx.amount >= 0) continue;
    dayMap.set(tx.date, (dayMap.get(tx.date) ?? 0) + -tx.amount);
  }

  const days: [string, number][] = [];
  let maxSpend = 0;
  let peakDay: { date: string; amount: number } | null = null;
  let totalSpend = 0;

  for (const [date, amt] of dayMap.entries()) {
    const val = round2(amt);
    days.push([date, val]);
    totalSpend += val;
    if (val > maxSpend) {
      maxSpend = val;
      peakDay = { date, amount: val };
    }
  }

  days.sort(([a], [b]) => (a < b ? -1 : 1));

  // Count total calendar days in that year up to either Dec 31 or the latest transaction date in that year
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const fullYearDays = isLeap ? 366 : 365;
  const latestInYear = days.length > 0 ? days[days.length - 1][0] : `${year}-12-31`;
  const startOfYear = Date.UTC(year, 0, 1);
  const endDateMs = Date.UTC(
    Number(latestInYear.slice(0, 4)),
    Number(latestInYear.slice(5, 7)) - 1,
    Number(latestInYear.slice(8, 10)),
  );
  const totalDaysInRange = Math.min(
    fullYearDays,
    Math.max(1, Math.floor((endDateMs - startOfYear) / 86_400_000) + 1),
  );
  const noSpendDays = Math.max(0, totalDaysInRange - days.length);

  return {
    year,
    days,
    maxSpend,
    peakDay,
    noSpendDays,
    totalDaysInRange,
    totalSpend: round2(totalSpend),
  };
}

export function computeMerchantStats(transactions: Transaction[]): MerchantStat[] {
  const map = new Map<
    string,
    {
      totalSpend: number;
      count: number;
      categories: Map<string, number>;
      lastDate: string;
      firstDate: string;
    }
  >();

  for (const tx of transactions) {
    if (tx.amount >= 0) continue;
    const spend = -tx.amount;
    let entry = map.get(tx.merchant);
    if (!entry) {
      entry = {
        totalSpend: 0,
        count: 0,
        categories: new Map(),
        lastDate: tx.date,
        firstDate: tx.date,
      };
      map.set(tx.merchant, entry);
    }
    entry.totalSpend += spend;
    entry.count += 1;
    entry.categories.set(tx.category, (entry.categories.get(tx.category) ?? 0) + 1);
    if (tx.date > entry.lastDate) entry.lastDate = tx.date;
    if (tx.date < entry.firstDate) entry.firstDate = tx.date;
  }

  return Array.from(map.entries())
    .map(([merchant, v]) => {
      let topCat = 'General';
      let topCount = 0;
      for (const [c, cnt] of v.categories.entries()) {
        if (cnt > topCount) {
          topCat = c;
          topCount = cnt;
        }
      }
      return {
        merchant,
        totalSpend: round2(v.totalSpend),
        count: v.count,
        avgTicket: round2(v.totalSpend / v.count),
        category: topCat,
        lastDate: v.lastDate,
        firstDate: v.firstDate,
      };
    })
    .sort((a, b) => b.totalSpend - a.totalSpend);
}

export function detectRecurring(transactions: Transaction[]): RecurringPayment[] {
  const grouped = new Map<string, Transaction[]>();

  for (const tx of transactions) {
    if (tx.amount >= 0 || tx.isTransfer) continue;
    let list = grouped.get(tx.merchant);
    if (!list) {
      list = [];
      grouped.set(tx.merchant, list);
    }
    list.push(tx);
  }

  const results: RecurringPayment[] = [];

  for (const [merchant, txs] of grouped.entries()) {
    if (txs.length < 3) continue;

    // Sort ascending by date
    const sorted = [...txs].sort((a, b) => (a.date < b.date ? -1 : 1));
    // Collapse multiple charges on the exact same date
    const datesMs: number[] = [];
    const amounts: number[] = [];
    for (const tx of sorted) {
      const ms = Date.parse(tx.date);
      if (datesMs.length > 0 && datesMs[datesMs.length - 1] === ms) {
        amounts[amounts.length - 1] += -tx.amount;
      } else {
        datesMs.push(ms);
        amounts.push(-tx.amount);
      }
    }

    if (datesMs.length < 3) continue;

    const intervals: number[] = [];
    for (let i = 1; i < datesMs.length; i++) {
      intervals.push((datesMs[i] - datesMs[i - 1]) / 86_400_000);
    }

    const sortedIntervals = [...intervals].sort((a, b) => a - b);
    const medianInterval = sortedIntervals[Math.floor(sortedIntervals.length / 2)];

    let cadence: RecurringCadence | null = null;
    let targetDays = 30;
    let tolerance = 5;

    if (medianInterval >= 6 && medianInterval <= 8.5) {
      cadence = 'Weekly';
      targetDays = 7;
      tolerance = 2;
    } else if (medianInterval >= 26 && medianInterval <= 35) {
      cadence = 'Monthly';
      targetDays = 30.4;
      tolerance = 6;
    } else if (medianInterval >= 82 && medianInterval <= 99) {
      cadence = 'Quarterly';
      targetDays = 91.25;
      tolerance = 12;
    } else if (medianInterval >= 350 && medianInterval <= 380) {
      cadence = 'Annual';
      targetDays = 365.25;
      tolerance = 18;
    }

    if (!cadence) continue;

    const matchingIntervals = intervals.filter(
      (d) => Math.abs(d - targetDays) <= tolerance,
    ).length;
    const intervalConsistency = matchingIntervals / intervals.length;
    if (intervalConsistency < 0.55) continue;

    // Check amount consistency (subscriptions tend to have similar prices, though utilities vary slightly)
    const sortedAmounts = [...amounts].sort((a, b) => a - b);
    const medianAmount = sortedAmounts[Math.floor(sortedAmounts.length / 2)];
    const avgAmount = amounts.reduce((a, b) => a + b, 0) / amounts.length;
    const amountConsistentCount = amounts.filter(
      (a) => Math.abs(a - medianAmount) <= Math.max(2, medianAmount * 0.25),
    ).length;
    const amountConsistency = amountConsistentCount / amounts.length;

    // Require decent amount consistency so random frequent grocery shops aren't flagged as subscriptions
    if (amountConsistency < 0.6) continue;

    const confidence = round2((intervalConsistency * 0.6 + amountConsistency * 0.4));
    const monthlyMultiplier =
      cadence === 'Weekly'
        ? 52 / 12
        : cadence === 'Monthly'
          ? 1
          : cadence === 'Quarterly'
            ? 1 / 3
            : 1 / 12;

    const latestTx = sorted[sorted.length - 1];
    results.push({
      merchant,
      category: latestTx.category,
      accountProvider: latestTx.accountProvider,
      cadence,
      avgAmount: round2(avgAmount),
      monthlyEquivalent: round2(avgAmount * monthlyMultiplier),
      annualEquivalent: round2(avgAmount * monthlyMultiplier * 12),
      occurrences: amounts.length,
      lastDate: latestTx.date,
      medianIntervalDays: round2(medianInterval),
      confidence,
    });
  }

  return results.sort((a, b) => b.annualEquivalent - a.annualEquivalent);
}

export function computeAccountBreakdown(
  transactions: Transaction[],
  groupBy: 'accountProvider' | 'accountName',
  maxSeries = 8,
): AccountBreakdownSeries {
  const totalByKey = new Map<string, { spend: number; count: number }>();
  const monthSet = new Set<string>();
  const monthKeySpend = new Map<string, Map<string, number>>();
  let grandTotal = 0;

  for (const tx of transactions) {
    if (tx.amount >= 0) continue;
    const key = tx[groupBy];
    const spend = -tx.amount;
    grandTotal += spend;
    monthSet.add(tx.yearMonth);

    const t = totalByKey.get(key) ?? { spend: 0, count: 0 };
    t.spend += spend;
    t.count += 1;
    totalByKey.set(key, t);

    let mMap = monthKeySpend.get(tx.yearMonth);
    if (!mMap) {
      mMap = new Map();
      monthKeySpend.set(tx.yearMonth, mMap);
    }
    mMap.set(key, (mMap.get(key) ?? 0) + spend);
  }

  const sortedTotals = Array.from(totalByKey.entries())
    .map(([name, v]) => ({
      name,
      spend: round2(v.spend),
      count: v.count,
      share: grandTotal > 0 ? round2((v.spend / grandTotal) * 100) : 0,
    }))
    .sort((a, b) => b.spend - a.spend);

  const primaryKeys = sortedTotals.slice(0, maxSeries).map((t) => t.name);
  const hasOther = sortedTotals.length > maxSeries;
  const keys = hasOther ? [...primaryKeys, 'Other'] : primaryKeys;
  const primarySet = new Set(primaryKeys);

  const months = Array.from(monthSet).sort();
  const series: Record<string, number[]> = {};
  for (const k of keys) series[k] = [];

  for (const month of months) {
    const mMap = monthKeySpend.get(month);
    let otherSum = 0;
    for (const k of primaryKeys) {
      series[k].push(round2(mMap?.get(k) ?? 0));
    }
    if (hasOther && mMap) {
      for (const [k, v] of mMap.entries()) {
        if (!primarySet.has(k)) otherSum += v;
      }
      series.Other.push(round2(otherSum));
    }
  }

  return {
    months,
    keys,
    series,
    totals: sortedTotals,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
