/**
 * Creates a testnet multisig anchor account and prints the env block for it.
 *
 *   npm run bootstrap:testnet -- [--cosigners 2] [--required 2] [--out .env.stellar]
 *
 * Every run generates fresh keys, so an existing account is never modified.
 * Secrets are only written to disk when --out is given.
 */
import { writeFileSync } from "node:fs";
import { BASE_FEE, Horizon, Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { buildMultisigSetupOperations } from "../src/multisig.js";

const option = (name: string): string | undefined => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
};

async function main(): Promise<void> {
  const network = process.env.STELLAR_NETWORK?.trim() || "testnet";
  if (network !== "testnet") {
    throw new Error(`bootstrap only runs on testnet, STELLAR_NETWORK is "${network}"`);
  }

  const count = Number(option("cosigners") ?? 2);
  const required = Number(option("required") ?? count);
  if (!Number.isInteger(count) || count < 1 || count > 19) throw new Error("--cosigners must be 1 to 19");
  if (!Number.isInteger(required) || required < 1 || required > count) {
    throw new Error("--required must be between 1 and the number of cosigners");
  }

  const anchor = Keypair.random();
  const cosigners = Array.from({ length: count }, () => Keypair.random());
  const exportKey = Keypair.random();

  const funded = await fetch(`https://friendbot.stellar.org?addr=${anchor.publicKey()}`);
  if (!funded.ok) throw new Error(`friendbot failed with status ${funded.status}`);

  // The horizon URL is fixed so a stray env var cannot point this elsewhere.
  const server = new Horizon.Server("https://horizon-testnet.stellar.org");
  const builder = new TransactionBuilder(await server.loadAccount(anchor.publicKey()), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  });
  for (const operation of buildMultisigSetupOperations(
    cosigners.map((key) => ({ publicKey: key.publicKey(), weight: 1 })),
    required,
  )) {
    builder.addOperation(operation);
  }
  const transaction = builder.setTimeout(30).build();
  transaction.sign(anchor);
  await server.submitTransaction(transaction);

  const block = [
    "STELLAR_NETWORK=testnet",
    `STELLAR_ANCHOR_ACCOUNT_PUBLIC_KEY=${anchor.publicKey()}`,
    `STELLAR_ANCHOR_COSIGNER_SECRETS=${cosigners.map((key) => key.secret()).join(",")}`,
    `STELLAR_ANCHOR_REQUIRED_WEIGHT=${required}`,
    `STELLAR_EXPORT_SIGNING_SECRET=${exportKey.secret()}`,
    "",
  ].join("\n");

  const out = option("out");
  if (out) {
    writeFileSync(out, block, { mode: 0o600, flag: "wx" });
    console.log(`Written to ${out}`);
  } else {
    console.log(block);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
