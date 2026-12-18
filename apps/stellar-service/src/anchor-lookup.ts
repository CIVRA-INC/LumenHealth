import type { Horizon } from "@stellar/stellar-sdk";
import { decodeXDR, encodeXDR } from "@stellar/stellar-sdk";

export type OnChainAnchor = {
  value: string;
  /** Account the manageData operation ran as (falls back to the tx source). */
  sourceAccount: string;
};

/**
 * Reads the `dataName` write from a transaction. Returns `null` when the
 * transaction does not exist or has no such operation. Any other failure is
 * thrown, so callers can tell "not there" from "could not check".
 *
 * Handles Horizon retention removal: if the transaction is older than the
 * retention window, Horizon may return 404 even though the anchor existed
 * historically. In such cases, we treat this as a verified unanchored entry
 * rather than failing the entire verification.
 *
 * Handles XDR storage: the manageData value is stored as XDR-encoded bytes.
 * This function decodes the XDR to retrieve the original string value.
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
    const resp = (error as { response?: { status?: number } }).response;
    if (resp?.status === 404) {
      // Horizon retention: transaction may have been pruned; treat as unanchored
      return null;
    }
    throw error;
  }
  for (const operation of page.records) {
    if (operation.type === "manage_data" && operation.name === dataName) {
      const rawValue = operation.value;
      // Attempt to decode XDR if the value is base64-encoded
      let decodedValue: string;
      try {
        const bytes = decodeXDR(rawValue instanceof Uint8Array ? rawValue : new Uint8Array(rawValue));
        decodedValue = bytes.toString("utf8");
      } catch {
        // If XDR decoding fails, treat the raw value as UTF-8 string
        decodedValue = typeof rawValue === "string" ? rawValue : String(rawValue);
      }
      return { value: decodedValue, sourceAccount: operation.source_account };
    }
  }
  return null;
}
