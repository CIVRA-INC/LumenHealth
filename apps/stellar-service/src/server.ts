import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { serverConfig } from "@lumen/config";
import type { SigningKeyRecord } from "@lumen/types";
import type { Keypair } from "@stellar/stellar-sdk";
import {
  assertRequiredEnv,
  loadNetworkConfig,
  loadAnchorMultisigSetup,
  loadExportSigningKeypair,
  loadSigningKeyRegistry,
  type AnchorMultisigSetup,
} from "./config.js";
import { StellarClient } from "./client.js";
import { AnchoringService, MERKLE_ROOT_DATA_NAME } from "./anchoring.js";
import { FileOutbox } from "./outbox.js";
import { findOrphanedAnchors, type OrphanedAnchor } from "./orphans.js";
import { assertServiceTokenConfigured } from "./token.js";
import { AnchoringScheduler } from "./scheduler.js";
import { fetchUnanchoredEntries, persistAnchorResult } from "./api-client.js";
import { createInternalApp } from "./internal-app.js";
import { signPayload } from "./signing.js";
import { findAccountMismatches } from "./account-check.js";
import { assertProductionToken } from "./service-token.js";

export type ServerDeps = {
  client: StellarClient;
  multisig: AnchorMultisigSetup;
  exportSigningKeypair: Keypair;
  signingKeyRegistry: SigningKeyRecord[];
  fetchUnanchored: FetchUnanchoredEntries;
  persist: PersistAnchorResult;
  intervalMs: number;
  reconcileStaleThresholdMs: number;
  serviceVersion: string;
};

/**
 * Wires the internal HTTP API and the anchoring scheduler around one shared
 * `AnchoringService` (see docs/stellar-anchoring-concurrency.md for why it
 * must be one instance). Nothing starts until the caller says so.
 */
assertRequiredEnv();
const network = loadNetworkConfig();
const client = new StellarClient(network);
const { anchorAccountPublicKey, cosigners, requiredWeight } = loadAnchorMultisigSetup();
// Deliberately not an anchor cosigner key — see loadExportSigningKeypair.
const exportSigningKeypair = loadExportSigningKeypair();
const signingKeyRegistry = loadSigningKeyRegistry();
assertKeySeparation(
  exportSigningKeypair.publicKey(),
  cosigners.map((cosigner) => cosigner.publicKey),
  signingKeyRegistry,
);

const anchoringService = new AnchoringService(
  client,
  anchorAccountPublicKey,
  cosigners,
  requiredWeight,
  fetchUnanchoredEntries,
  persistAnchorResult,
  { outbox: new FileOutbox(process.env.STELLAR_OUTBOX_PATH?.trim() || ".stellar-outbox.json") },
);

let orphans: OrphanedAnchor[] = [];
async function scanForOrphans(): Promise<void> {
  try {
    orphans = await findOrphanedAnchors(client, anchorAccountPublicKey, MERKLE_ROOT_DATA_NAME, anchoringService.knownTxHashes());
    if (orphans.length > 0) {
      console.error(`[anchoring][ALERT] ${orphans.length} on-chain anchors have no write-back on record`);
    }
  } catch (error) {
    console.error("[anchoring] orphan scan failed:", error);
  }
}

const scheduler = new AnchoringScheduler(anchoringService, fetchUnanchoredEntries, {
  intervalMs: serverConfig.anchorIntervalMs,
  reconcileStaleThresholdMs: serverConfig.anchorReconcileStaleThresholdMs,
  getOrphans: () => orphans,
  onBatchError: (error) => {
    console.error("[anchoring] batch attempt failed:", error);
  },
  onReconcileStale: ({ count, oldestAgeMs }) => {
    logger.warn("anchoring reconciliation forcing an extra batch", { count, oldestAgeMs });
  },
  onConsecutiveFailures: (count) => {
    logger.error("[ALERT] anchoring pipeline is degraded", { consecutiveFailures: count });
  },
});

async function getAccountStatus(): Promise<{ ok: boolean; mismatches: string[] }> {
  try {
    const account = await client.loadAccount(anchorAccountPublicKey);
    const mismatches = findAccountMismatches(anchorAccountPublicKey, account, cosigners, requiredWeight);
    return { ok: mismatches.length === 0, mismatches };
  } catch {
    return { ok: false, mismatches: ["anchor account could not be loaded"] };
  }
}

const accountStatus = await getAccountStatus();
if (!accountStatus.ok) {
  const detail = `[stellar-service] anchor account does not match config:\n  ${accountStatus.mismatches.join("\n  ")}`;
  if (process.env.NODE_ENV === "production") throw new Error(detail);
  console.warn(detail);
}

const app = createInternalApp(
  (txHash) => client.getManageDataValue(txHash, MERKLE_ROOT_DATA_NAME),
  (payload) => signPayload(exportSigningKeypair, payload),
  (entries) => anchoringService.anchorImmediate(entries),
  () => scheduler.getHealth(),
  signingKeyRegistry,
  {
    lookup: (txHash) => client.getAnchor(txHash, MERKLE_ROOT_DATA_NAME),
    accounts: [anchorAccountPublicKey],
  },
);

app.listen(serverConfig.stellarServicePort, () => {
  logger.info("internal API listening", { port: serverConfig.stellarServicePort });
});

console.log(
  `[anchoring] starting scheduler: interval=${serverConfig.anchorIntervalMs}ms, ` +
    `staleThreshold=${serverConfig.anchorReconcileStaleThresholdMs}ms, network=${network.network}`,
);
// Drain anything left over from a previous run before looking for orphans.
void anchoringService.flushPendingPersists().then(scanForOrphans, (error) => console.error("[anchoring] startup drain failed:", error));
setInterval(() => void scanForOrphans(), 60 * 60_000).unref();
scheduler.start();

function shutdown(signal: string): void {
  logger.info("stopping scheduler", { signal });
  shuttingDown = true;
  scheduler.stop();
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
