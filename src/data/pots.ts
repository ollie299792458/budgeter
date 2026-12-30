import type { Transaction } from '../types';

const KNOWN_NAMED_MONZO_POTS = new Set([
  'bills',
  'savings',
  'emergency fund',
  'rainy day',
  'holidays',
  'flex balance',
  'round ups',
]);

const envPotNames = (
  import.meta as { env?: Record<string, string | undefined> }
).env?.VITE_MONZO_POT_NAMES;
if (envPotNames) {
  for (const name of envPotNames.split(',')) {
    const trimmed = name.trim().toLowerCase();
    if (trimmed) KNOWN_NAMED_MONZO_POTS.add(trimmed);
  }
}

export interface PotMonthlyFlow {
  yearMonth: string;
  deposited: number; // money moved INTO pot (negative on current account)
  withdrawn: number; // money pulled OUT of pot (positive on current account)
  net: number; // deposited - withdrawn
  runningBalance: number;
}

export interface MonzoPotSummary {
  potId: string;
  displayName: string;
  deposited: number;
  withdrawn: number;
  netFlow: number;
  count: number;
  firstDate: string;
  lastDate: string;
  miscategorizedIds: string[];
  monthly: PotMonthlyFlow[];
  isBillsLike: boolean;
}

export function detectMonzoPotId(
  accountProvider: string,
  merchant: string,
  description: string,
): string | null {
  if (!accountProvider.toLowerCase().includes('monzo')) return null;

  const desc = description.trim();
  const merch = merchant.trim();

  if (desc.startsWith('pot_')) {
    return desc;
  }

  const descLower = desc.toLowerCase();
  const merchLower = merch.toLowerCase();
  if (KNOWN_NAMED_MONZO_POTS.has(descLower)) {
    return desc;
  }
  if (KNOWN_NAMED_MONZO_POTS.has(merchLower)) {
    return merch;
  }

  return null;
}

export function computeMonzoPotStats(
  transactions: Transaction[],
  potAliases: Record<string, string> = {},
): MonzoPotSummary[] {
  const byPot = new Map<string, Transaction[]>();

  for (const tx of transactions) {
    if (!tx.isMonzoPot || !tx.potId) continue;
    let list = byPot.get(tx.potId);
    if (!list) {
      list = [];
      byPot.set(tx.potId, list);
    }
    list.push(tx);
  }

  const summaries: MonzoPotSummary[] = [];

  for (const [potId, txs] of byPot.entries()) {
    let deposited = 0;
    let withdrawn = 0;
    let firstDate = '9999-99-99';
    let lastDate = '';
    const miscategorizedIds: string[] = [];
    const byMonth = new Map<string, { deposited: number; withdrawn: number }>();

    for (const tx of txs) {
      if (tx.date < firstDate) firstDate = tx.date;
      if (tx.date > lastDate) lastDate = tx.date;
      if (!tx.isTransfer) {
        miscategorizedIds.push(tx.id);
      }

      const m = byMonth.get(tx.yearMonth) ?? { deposited: 0, withdrawn: 0 };
      if (tx.amount < 0) {
        deposited += -tx.amount;
        m.deposited += -tx.amount;
      } else if (tx.amount > 0) {
        withdrawn += tx.amount;
        m.withdrawn += tx.amount;
      }
      byMonth.set(tx.yearMonth, m);
    }

    let running = 0;
    const monthly: PotMonthlyFlow[] = Array.from(byMonth.entries())
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([yearMonth, v]) => {
        const net = v.deposited - v.withdrawn;
        running += net;
        return {
          yearMonth,
          deposited: round2(v.deposited),
          withdrawn: round2(v.withdrawn),
          net: round2(net),
          runningBalance: round2(running),
        };
      });

    const netFlow = round2(deposited - withdrawn);
    const totalTurnover = deposited + withdrawn;
    const isBillsLike =
      potId.toLowerCase().includes('bills') ||
      (txs.length >= 20 && totalTurnover > 0 && Math.abs(netFlow) / totalTurnover < 0.08);

    summaries.push({
      potId,
      displayName: potAliases[potId]?.trim() || potId,
      deposited: round2(deposited),
      withdrawn: round2(withdrawn),
      netFlow,
      count: txs.length,
      firstDate,
      lastDate,
      miscategorizedIds,
      monthly,
      isBillsLike,
    });
  }

  return summaries.sort((a, b) => b.count - a.count);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
