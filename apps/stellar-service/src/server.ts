import { serverConfig } from "@lumen/config";
import {
  loadNetworkConfig,
  loadAnchorMultisigSetup,
  loadExportSigningKeypair,
  loadSigningKeyRegistry,
} from "./config.js";
import { StellarClient } from "./client.js";
import { AnchoringService, MERKLE_ROOT_DATA_NAME } from "./anchoring.js";
import { AnchoringScheduler } from "./scheduler.js";
import { fetchUnanchoredEntries, persistAnchorResult } from "./api-client.js";
import { createInternalApp } from "./internal-app.js";
import { signPayload } from "./signing.js";
import { logger } from "./logger.js";

/**
 * The persistent stellar-service process: serves the internal HTTP API
 * (merkle-root lookups, export-manifest signing, export verification,
 * immediate anchoring, and anchoring health) *and* runs the routine
 * anchoring scheduler, sharing one `AnchoringService` instance.
 *
 * These used to be split across separate concerns — a scheduler-only
 * entrypoint and an API-only one — but the health endpoint needs to read
 * the scheduler's live in-memory tick history, which only exists inside
 * whichever process runs it, and the immediate-anchor path needs to submit
 * against the same account as the routine batch job without racing it
 * (see docs/stellar-anchoring-concurrency.md — AnchoringService's
 * submission queue only serializes calls made on the *same* instance).
 * Running both in one process against one instance is what makes both of
 * those true.
 */
const network = loadNetworkConfig();
const client = new StellarClient(network);
const { anchorAccountPublicKey, cosigners, requiredWeight } = loadAnchorMultisigSetup();
// Deliberately not an anchor cosigner key — see loadExportSigningKeypair.
const exportSigningKeypair = loadExportSigningKeypair();
const signingKeyRegistry = loadSigningKeyRegistry();

const anchoringService = new AnchoringService(
  client,
  anchorAccountPublicKey,
  cosigners,
  requiredWeight,
  fetchUnanchoredEntries,
  persistAnchorResult,
);

const scheduler = new AnchoringScheduler(anchoringService, fetchUnanchoredEntries, {
  intervalMs: serverConfig.anchorIntervalMs,
  reconcileStaleThresholdMs: serverConfig.anchorReconcileStaleThresholdMs,
  onBatchError: (error) => logger.error("anchoring batch attempt failed", { error }),
  onReconcileStale: ({ count, oldestAgeMs }) => {
    logger.warn("anchoring reconciliation forcing an extra batch", { count, oldestAgeMs });
  },
  onConsecutiveFailures: (count) => {
    logger.error("[ALERT] anchoring pipeline is degraded", { consecutiveFailures: count });
  },
});

let shuttingDown = false;
let horizonCheck = { at: 0, healthy: false };

async function isReady(): Promise<boolean> {
  if (shuttingDown || !scheduler.isRunning) return false;
  // Cached so frequent probes don't turn into Horizon traffic.
  if (Date.now() - horizonCheck.at > 10_000) {
    horizonCheck = { at: Date.now(), healthy: await client.isHealthy() };
  }
  return horizonCheck.healthy;
}

const app = createInternalApp(
  (txHash) => client.getManageDataValue(txHash, MERKLE_ROOT_DATA_NAME),
  (payload) => signPayload(exportSigningKeypair, payload),
  (entries) => anchoringService.anchorImmediate(entries),
  () => scheduler.getHealth(),
  signingKeyRegistry,
  isReady,
);

app.listen(serverConfig.stellarServicePort, () => {
  logger.info("internal API listening", { port: serverConfig.stellarServicePort });
});

logger.info("starting anchoring scheduler", {
  intervalMs: serverConfig.anchorIntervalMs,
  staleThresholdMs: serverConfig.anchorReconcileStaleThresholdMs,
  network: network.network,
});
scheduler.start();

function shutdown(signal: string): void {
  logger.info("stopping scheduler", { signal });
  shuttingDown = true;
  scheduler.stop();
  process.exit(0);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
