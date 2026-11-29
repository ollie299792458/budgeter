import type {
  SnoopJobMeta,
  SnoopSyncJob,
  SnoopSyncScope,
  SnoopSyncStatus,
  Transaction,
  UiNode,
} from '../types';

const XML_ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
  '&#39;': "'",
};

/**
 * Unescapes common XML entities (critical for Snoop categories like "Home & Family").
 */
export function unescapeXml(str: string): string {
  return str.replace(/&(amp|lt|gt|quot|apos|#39);/g, (m) => XML_ENTITY_MAP[m] ?? m);
}

/**
 * Builds a deduplicated Snoop sync queue from accepted category overrides.
 * Multi-transaction fixes for the same (merchant, targetCategory) collapse into
 * a single `merchant-all` job unless manually split to `single-tx`.
 */
export function buildSyncQueueFromOverrides(
  rawTransactions: Transaction[],
  overrides: Record<string, string>,
  metaById: Record<string, SnoopJobMeta> = {},
): SnoopSyncJob[] {
  const groups = new Map<string, { targetCategory: string; txs: Transaction[] }>();

  for (const tx of rawTransactions) {
    const targetCategory = overrides[tx.id];
    if (!targetCategory || targetCategory === tx.category) continue;

    const groupKey = `${tx.merchant.toLowerCase()}::${targetCategory}`;
    const existing = groups.get(groupKey);
    if (existing) {
      existing.txs.push(tx);
    } else {
      groups.set(groupKey, { targetCategory, txs: [tx] });
    }
  }

  const jobs: SnoopSyncJob[] = [];

  for (const [groupKey, { targetCategory, txs }] of groups.entries()) {
    const sorted = [...txs].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const merchantJobId = `merchant::${groupKey}`;
    const merchantMeta = metaById[merchantJobId];

    if (sorted.length >= 2 && merchantMeta?.scope !== 'single-tx') {
      const sample = sorted[0];
      const status: SnoopSyncStatus = merchantMeta?.status ?? 'queued';
      jobs.push({
        id: merchantJobId,
        txIds: sorted.map((t) => t.id),
        merchant: sample.merchant,
        description: sample.description,
        sampleDate: sample.date,
        sampleAmount: sample.amount,
        accountName: sample.accountName,
        fromCategory: sample.category,
        toCategory: targetCategory,
        scope: 'merchant-all',
        status,
        lastError: merchantMeta?.lastError,
      });
    } else if (sorted.length >= 2 && merchantMeta?.scope === 'single-tx') {
      for (const tx of sorted) {
        const singleId = `tx::${tx.id}`;
        const singleMeta = metaById[singleId];
        jobs.push({
          id: singleId,
          txIds: [tx.id],
          merchant: tx.merchant,
          description: tx.description,
          sampleDate: tx.date,
          sampleAmount: tx.amount,
          accountName: tx.accountName,
          fromCategory: tx.category,
          toCategory: targetCategory,
          scope: 'single-tx',
          status: singleMeta?.status ?? 'queued',
          lastError: singleMeta?.lastError,
        });
      }
    } else {
      const tx = sorted[0];
      const singleId = `tx::${tx.id}`;
      const singleMeta = metaById[singleId];
      const scope: SnoopSyncScope = singleMeta?.scope ?? 'single-tx';
      jobs.push({
        id: singleId,
        txIds: [tx.id],
        merchant: tx.merchant,
        description: tx.description,
        sampleDate: tx.date,
        sampleAmount: tx.amount,
        accountName: tx.accountName,
        fromCategory: tx.category,
        toCategory: targetCategory,
        scope,
        status: singleMeta?.status ?? 'queued',
        lastError: singleMeta?.lastError,
      });
    }
  }

  const isTerminal = (s: SnoopSyncStatus) => s === 'done' || s === 'skipped';

  return jobs.sort((a, b) => {
    const aTerm = isTerminal(a.status) ? 1 : 0;
    const bTerm = isTerminal(b.status) ? 1 : 0;
    if (aTerm !== bTerm) return aTerm - bTerm;

    const aMerch = a.scope === 'merchant-all' ? 1 : 0;
    const bMerch = b.scope === 'merchant-all' ? 1 : 0;
    if (aMerch !== bMerch) return bMerch - aMerch;

    if (a.txIds.length !== b.txIds.length) return b.txIds.length - a.txIds.length;
    return a.sampleDate < b.sampleDate ? 1 : a.sampleDate > b.sampleDate ? -1 : 0;
  });
}

/**
 * Serializes the Snoop sync queue to JSON for the standalone CLI runner.
 */
export function serializeSyncQueueJson(jobs: SnoopSyncJob[]): string {
  const totalTransactionsCovered = jobs.reduce((acc, j) => acc + j.txIds.length, 0);
  return JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      totalJobs: jobs.length,
      totalTransactionsCovered,
      jobs,
    },
    null,
    2,
  );
}

/**
 * Parses Android uiautomator XML nodes, decoding XML entities and computing bounds centers.
 */
export function parseUiNodes(xml: string): UiNode[] {
  const nodes: UiNode[] = [];
  const nodeRegex = /<node\b([^>]*?)\/?\s*>/g;
  let match: RegExpExecArray | null;

  while ((match = nodeRegex.exec(xml)) !== null) {
    const attrs = match[1];
    const getAttr = (name: string): string => {
      const attrRegex = new RegExp(`${name}="([^"]*)"`);
      const m = attrRegex.exec(attrs);
      return m ? unescapeXml(m[1]) : '';
    };

    const boundsRaw = getAttr('bounds');
    const boundsMatch = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(boundsRaw);
    if (!boundsMatch) continue;

    const x1 = Number(boundsMatch[1]);
    const y1 = Number(boundsMatch[2]);
    const x2 = Number(boundsMatch[3]);
    const y2 = Number(boundsMatch[4]);

    nodes.push({
      text: getAttr('text'),
      contentDesc: getAttr('content-desc'),
      resourceId: getAttr('resource-id'),
      clickable: getAttr('clickable') === 'true',
      bounds: {
        x1,
        y1,
        x2,
        y2,
        cx: Math.round((x1 + x2) / 2),
        cy: Math.round((y1 + y2) / 2),
      },
    });
  }

  return nodes;
}

/**
 * Finds the best matching UI node by text or content-desc, preferring exact and clickable matches.
 */
export function findMatchingNode(
  nodes: UiNode[],
  query: string,
  options: { exact?: boolean; clickableOnly?: boolean } = {},
): UiNode | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return null;

  let bestNode: UiNode | null = null;
  let bestScore = -1;

  for (const node of nodes) {
    if (options.clickableOnly && !node.clickable) continue;
    const textLower = node.text.trim().toLowerCase();
    const descLower = node.contentDesc.trim().toLowerCase();
    if (!textLower && !descLower) continue;

    const isExact = textLower === needle || descLower === needle;
    const isSub = !options.exact && (textLower.includes(needle) || descLower.includes(needle));
    if (!isExact && !isSub) continue;

    let score = isExact ? 100 : 10;
    if (node.clickable) score += 20;
    if (textLower === needle) score += 5;

    if (score > bestScore) {
      bestScore = score;
      bestNode = node;
    }
  }

  return bestNode;
}
