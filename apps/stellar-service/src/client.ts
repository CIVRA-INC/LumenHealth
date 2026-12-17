import { Horizon } from "@stellar/stellar-sdk";
import type { StellarNetworkConfig } from "./config.js";
import { lookupAnchor, type OnChainAnchor } from "./anchor-lookup.js";

export class InvalidMerkleRootError extends Error {
  constructor(readonly txHash: string) {
    super(`transaction ${txHash} holds a value that is not a 64-character hex merkle root`);
    this.name = "InvalidMerkleRootError";
  }
}

/** Error class and message with any `user:password@` removed from URLs. */
export function describeError(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.replace(/(\w+:\/\/)[^/\s@]*@/g, "$1");
}

/**
 * Thin, typed wrapper around `Horizon.Server`. Keeps the raw SDK client out
 * of the rest of the codebase so call sites depend on a narrow, testable
 * surface instead of the full Horizon API.
 */
export class StellarClient {
  private readonly server: Horizon.Server;
  readonly network: StellarNetworkConfig;

  constructor(network: StellarNetworkConfig) {
    this.network = network;
    this.server = new Horizon.Server(network.horizonUrl);
  }

  /** Why the last `isHealthy()` call failed, if it did. */
  lastHealthError: string | null = null;

  async isHealthy(): Promise<boolean> {
    try {
      await this.server.feeStats();
      this.lastHealthError = null;
      return true;
    } catch (error) {
      this.lastHealthError = describeError(error);
      console.error(`[stellar-service] Horizon check failed: ${this.lastHealthError}`);
      return false;
    }
  }

  async loadAccount(publicKey: string): Promise<Horizon.AccountResponse> {
    return this.server.loadAccount(publicKey);
  }

  /**
   * Looks up the value of a `manageData` operation named `dataName` within
   * transaction `txHash`. Returns `null` if the transaction has no such
   * operation (or doesn't exist). Values are decoded back to the UTF-8
   * string that was originally written (Stellar stores them as raw bytes,
   * base64-encoded over the wire).
   */
  async getManageDataValue(txHash: string, dataName: string): Promise<string | null> {
    let page;
    try {
      page = await this.server.operations().forTransaction(txHash).call();
    } catch (error) {
      // Unknown transaction: an answer, not an upstream outage.
      if ((error as { response?: { status?: number } }).response?.status === 404) return null;
      throw error;
    }

    for (const operation of page.records) {
      if (operation.type === "manage_data" && operation.name === dataName) {
        const raw = operation.value;
        if (!raw) return null;
        const root = raw.toString("utf8");
        if (!/^[0-9a-f]{64}$/.test(root)) throw new InvalidMerkleRootError(txHash);
        return root;
      }
    }

    return null;
  }

  /** Like `getManageDataValue`, but also reports which account wrote the value. */
  async getAnchor(txHash: string, dataName: string): Promise<OnChainAnchor | null> {
    return lookupAnchor(this.server, txHash, dataName);
  }

  /** Escape hatch for calls not yet wrapped by this client. */
  raw(): Horizon.Server {
    return this.server;
  }
}
