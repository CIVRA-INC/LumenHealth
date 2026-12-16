import type { Horizon } from "@stellar/stellar-sdk";

export type OnChainAnchor = {
  value: string;
  /** Account the manageData operation ran as (falls back to the tx source). */
  sourceAccount: string;
};

/**
 * Reads the `dataName` write from a transaction. Returns `null` when the
 * transaction does not exist or has no such operation. Any other failure is
 * thrown, so callers can tell "not there" from "could not check".
 */
export async function lookupAnchor(
  server: Horizon.Server,
  txHash: string,
  dataName: string,
): Promise<OnChainAnchor | null> {
  let page;
  try {
    page = await server.operations().forTransaction(txHash).call();
  } catch (error) {
    if ((error as { response?: { status?: number } }).response?.status === 404) return null;
    throw error;
  }
  for (const operation of page.records) {
    if (operation.type === "manage_data" && operation.name === dataName) {
      return operation.value
        ? { value: operation.value.toString("utf8"), sourceAccount: operation.source_account }
        : null;
    }
  }
  return null;
}
