import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { serverConfig } from "@lumen/config";
import type { SigningKeyRecord } from "@lumen/types";
import type { Keypair } from "@stellar/stellar-sdk";
import {
  loadNetworkConfig,
  loadAnchorMultisigSetup,
  loadExportSigningKeypair,
  loadSigningKeyRegistry,
  type AnchorMultisigSetup,
} from "./config.js";
import { StellarClient } from "./client.js";
import { AnchoringService, MERKLE_ROOT_DATA_NAME, type FetchUnanchoredEntries, type PersistAnchorResult } from "./anchoring.js";
import { AnchoringScheduler } from "./scheduler.js";
import { fetchUnanchoredEntries, persistAnchorResult } from "./api-client.js";
import { createInternalApp } from "./internal-app.js";
import { signPayload } from "./signing.js";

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
export function createServer(deps: ServerDeps) {
  const { client, multisig, exportSigningKeypair } = deps;
  const anchoringService = new AnchoringService(
    client,
    multisig.anchorAccountPublicKey,
    multisig.cosigners,
    multisig.requiredWeight,
    deps.fetchUnanchored,
    deps.persist,
  );

  const scheduler = new AnchoringScheduler(anchoringService, deps.fetchUnanchored, {
    intervalMs: deps.intervalMs,
    reconcileStaleThresholdMs: deps.reconcileStaleThresholdMs,
    onBatchError: (error) => {
      console.error("[anchoring] batch attempt failed:", error);
    },
    onReconcileStale: ({ count, oldestAgeMs }) => {
      console.warn(
        `[anchoring] reconciliation: ${count} entries unanchored, oldest waiting ${Math.round(
          oldestAgeMs / 1000,
        )}s — forcing an extra batch attempt`,
      );
    },
    onConsecutiveFailures: (count) => {
      console.error(`[anchoring][ALERT] ${count} consecutive batch failures — anchoring pipeline is degraded`);
    },
  });

  const app = createInternalApp(
    (txHash) => client.getManageDataValue(txHash, MERKLE_ROOT_DATA_NAME),
    (payload) => signPayload(exportSigningKeypair, payload),
    (entries) => anchoringService.anchorImmediate(entries),
    async () => ({
      ...(await scheduler.getHealth()),
      network: client.network.network,
      serviceVersion: deps.serviceVersion,
    }),
    deps.signingKeyRegistry,
  );

  return { app, scheduler, anchoringService };
}

function main(): void {
  const network = loadNetworkConfig();
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  const { app, scheduler } = createServer({
    client: new StellarClient(network),
    multisig: loadAnchorMultisigSetup(),
    // Deliberately not an anchor cosigner key — see loadExportSigningKeypair.
    exportSigningKeypair: loadExportSigningKeypair(),
    signingKeyRegistry: loadSigningKeyRegistry(),
    fetchUnanchored: fetchUnanchoredEntries,
    persist: persistAnchorResult,
    intervalMs: serverConfig.anchorIntervalMs,
    reconcileStaleThresholdMs: serverConfig.anchorReconcileStaleThresholdMs,
    serviceVersion: version,
  });

  app.listen(serverConfig.stellarServicePort, () => {
    console.log(`stellar-service internal API listening on :${serverConfig.stellarServicePort}`);
  });
  console.log(
    `[anchoring] starting scheduler: interval=${serverConfig.anchorIntervalMs}ms, ` +
      `staleThreshold=${serverConfig.anchorReconcileStaleThresholdMs}ms, network=${network.network}`,
  );
  scheduler.start();

  const shutdown = (signal: string): void => {
    console.log(`[stellar-service] received ${signal}, stopping scheduler`);
    scheduler.stop();
    process.exit(0);
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
