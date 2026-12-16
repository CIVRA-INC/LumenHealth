import type { StellarClient } from "./client.js";

export type OrphanedAnchor = {
  txHash: string;
  merkleRoot: string;
  createdAt: string;
};

/**
 * Walks the anchor account's most recent operations and returns every
 * `dataName` write whose transaction is not in `knownTxHashes`. It only flags
 * them: the entry list behind a root can't be rebuilt from the chain alone.
 */
export async function findOrphanedAnchors(
  client: StellarClient,
  accountPublicKey: string,
  dataName: string,
  knownTxHashes: ReadonlySet<string>,
  limit = 200,
): Promise<OrphanedAnchor[]> {
  const page = await client.raw().operations().forAccount(accountPublicKey).order("desc").limit(limit).call();
  const orphans: OrphanedAnchor[] = [];
  for (const operation of page.records) {
    if (operation.type !== "manage_data" || operation.name !== dataName) continue;
    if (knownTxHashes.has(operation.transaction_hash)) continue;
    orphans.push({
      txHash: operation.transaction_hash,
      merkleRoot: operation.value ? operation.value.toString("utf8") : "",
      createdAt: operation.created_at,
    });
  }
  return orphans;
}
