import Papa from 'papaparse';
import type { Transaction } from '../types';
import { detectMonzoPotId } from './pots';

interface RawCsvRow {
  Date?: string;
  'Merchant Name'?: string;
  Description?: string;
  Amount?: string;
  Category?: string;
  Notes?: string;
  'Account Provider'?: string;
  'Account Name'?: string;
  Status?: string;
  'Sub Type'?: string;
}

function cleanMerchant(rawMerchant: string, description: string): string {
  const trimmed = rawMerchant.trim();
  if (trimmed.length > 0) return trimmed;
  const desc = description.trim();
  if (desc.length === 0) return 'Unknown Merchant';
  // Collapse excess whitespace and trim long bank reference tails
  return desc.replace(/\s+/g, ' ').slice(0, 48);
}

export function parseTransactionsCsv(csvText: string): Transaction[] {
  const parsed = Papa.parse<RawCsvRow>(csvText, {
    header: true,
    skipEmptyLines: true,
  });

  const transactions: Transaction[] = [];

  for (let i = 0; i < parsed.data.length; i++) {
    const row = parsed.data[i];
    const date = (row.Date ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;

    const amount = Number.parseFloat((row.Amount ?? '').replace(/,/g, ''));
    if (Number.isNaN(amount)) continue;

    const year = Number(date.slice(0, 4));
    const month = Number(date.slice(5, 7));
    const yearMonth = date.slice(0, 7);

    const rawMerchant = (row['Merchant Name'] ?? '').trim();
    const description = (row.Description ?? '').trim();
    const category = (row.Category ?? '').trim() || 'Uncategorised';
    const notes = (row.Notes ?? '').trim();
    const accountProvider = (row['Account Provider'] ?? '').trim() || 'Unknown Provider';
    const accountName = (row['Account Name'] ?? '').trim() || accountProvider;
    const status = (row.Status ?? '').trim();

    const merchant = cleanMerchant(rawMerchant, description);
    const potId = detectMonzoPotId(accountProvider, merchant, description);

    transactions.push({
      id: `${date}-${i}`,
      date,
      year,
      month,
      yearMonth,
      merchant,
      rawMerchant,
      description,
      amount,
      category,
      notes,
      accountProvider,
      accountName,
      status,
      isTransfer: category.toLowerCase() === 'internal transfers',
      isPending: status.toLowerCase() === 'pending',
      isMonzoPot: potId !== null,
      potId,
    });
  }

  // Sort descending by date for display consistency
  transactions.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return transactions;
}
