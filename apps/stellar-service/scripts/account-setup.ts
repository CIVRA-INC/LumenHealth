/**
 * Runnables the `buildMultisigSetupOperations` workflow: dry-run by default,
 * prints the planned signers and thresholds, and requires an explicit `--apply`
 * flag. It builds the transaction from `buildMultisigSetupOperations`, signs it
 * with the master key and submits it. Afterwards it reloads the account and
 * asserts that signers, thresholds and master weight match the plan.
 *
 * Usage:
 *   npm run account:setup [--apply]
 *
 * Secrets are never logged. The `--apply` flag must only be used against a
 * funded, idle anchor account — running it on a live anchor will zero its
 * master weight and permanently change its signing set.
 */
import { writeFileSync } from "node:fs";
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { loadAnchorMultisigSetup, buildMultisigSetupOperations } from "../src/config.js";
import { serverConfig, stellarServiceConfig } from "@lumen/config";
import { Horizon } from "@stellar/stellar-sdk";

const option = (name: string): string | undefined => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
};

async function main(): Promise<void> {
  const network = process.env.STELLAR_NETWORK?.trim() || "testnet";
  if (network !== "testnet" && network !== "mainnet") {
    throw new Error(`account:setup only runs on testnet/mainnet, STELLAR_NETWORK is "${network}"`);
  }

  const apply = option("apply") !== undefined;

  const anchorAccountPublicKey = stellarServiceConfig.anchorAccountPublicKey;
  const cosignersWithWeight = loadAnchorMultisigSetup().cosigners;
  const requiredWeight = loadAnchorMultisigSetup().requiredWeight;

  // Dry-run: print the plan without any network write
  if (!apply) {
    console.log("=== Account setup plan (dry-run) ===");
    console.log(`Network: ${network}`);
    console.log(`Anchor account: ${anchorAccountPublicKey}`);
    console.log(`Cosigners (${cosignersWithWeight.length}):`);
    for (const cosigner of cosignersWithWeight) {
      console.log(`  - ${cosigner.publicKey()} (weight: ${cosigner.weight})`);
    }
    console.log(`Required weight: ${requiredWeight}`);
    console.log(
      "Run with --apply to submit the transaction and update the anchor account.",
    );
    return;
  }

  // --apply: submit the transaction
  const anchor = Keypair.fromPublicKey(anchorAccountPublicKey);
  const server = new Horizon(
    network === "testnet"
      ? "https://horizon-testnet.stellar.org"
      : "https://horizon-stellar.org",
  );

  // Dry-run the operations first to get the operations without submitting
  const ops = buildMultisigSetupOperations(
    cosignersWithWeight.map((c) => ({
      publicKey: c.publicKey,
      weight: c.weight,
    })),
    requiredWeight,
  );

  const funded = await fetch(
    network === "testnet"
      ? `https://friendbot.stellar.org?addr=${anchorAccountPublicKey}`
      : "",
  );
  if (!funded.ok && network === "testnet") {
    throw new Error(`friendbot failed with status ${funded.status}`);
  }

  const builder = new TransactionBuilder(
    network === "testnet"
      ? await server.loadAccount(anchorAccountPublicKey)
      : await server.loadAccount(anchorAccountPublicKey),
    {
      fee: BASE_FEE,
      networkPassphrase: network === "testnet" ? Networks.TESTNET : Networks.PUBLIC,
    },
  );

  for (const operation of ops) {
    builder.addOperation(operation);
  }
  const transaction = builder.setTimeout(30).build();
  transaction.sign(anchor);

  console.log("Submitting anchor transaction...");
  await server.submitTransaction(transaction);

  // Reload the account and verify the state matches the plan
  const account = await server.loadAccount(anchorAccountPublicKey);
  const currentSigners = account.signers.map((s) => ({
    publicKey: s.key,
    weight: s.weight,
  }));

  // Verify master weight is 0
  if (account.masterWeight !== 0) {
    throw new Error(
      `[stellar-service] masterWeight is ${account.masterWeight}, expected 0`,
    );
  }

  // Verify thresholds
  const thresholds = account.lowThreshold;
  if (thresholds !== requiredWeight) {
    throw new Error(
      `[stellar-service] lowThreshold is ${thresholds}, expected ${requiredWeight}`,
    );
  }

  // Verify signers match the plan
  const planSignerKeys = cosignersWithWeight.map((c) => c.publicKey).sort();
  const accountSignerKeys = currentSigners.map((s) => s.publicKey).sort();
  if (planSignerKeys.length !== accountSignerKeys.length) {
    throw new Error(
      `[stellar-service] signer count mismatch: plan has ${planSignerKeys.length}, account has ${accountSignerKeys.length}`,
    }
  for (let i = 0; i < planSignerKeys.length; i++) {
    if (planSignerKeys[i] !== accountSignerKeys[i]) {
      throw new Error(
        `[stellar-service] signer mismatch at index ${i}: plan has ${planSignerKeys[i]}, account has ${accountSignerKeys[i]}`,
      );
    }
  }

  console.log("=== Account setup complete ===");
  console.log(`Anchor account: ${anchorAccountPublicKey}`);
  console.log(`Cosigners: ${cosignersWithWeight.length}`);
  console.log(`Required weight: ${requiredWeight}`);
  console.log("Signers and thresholds verified successfully.");
}

import { BASE_FEE } from "@stellar/stellar-sdk";

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});