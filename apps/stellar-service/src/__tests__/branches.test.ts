import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair, Networks, TransactionBuilder, Account, BASE_FEE, type Transaction } from "@stellar/stellar-sdk";
import { isAuthorizedSigningKey, type SigningKeyRecord } from "@lumen/types";
import { buildMultisigSetupOperations, collectSignatures, InsufficientSignaturesError } from "../multisig.js";
import { assertKeySeparation, loadAnchorCosignerKeypairs, loadNetworkConfig, loadSigningKeyRegistry } from "../config.js";
import { signPayload, verifyPayloadSignature } from "../signing.js";
import { describeError } from "../client.js";

afterEach(() => vi.unstubAllEnvs());

const transaction = {} as Transaction;

describe("collectSignatures", () => {
  it("handles empty cosigners and non-positive thresholds", async () => {
    await expect(collectSignatures(transaction, [], 1)).rejects.toBeInstanceOf(InsufficientSignaturesError);
    await expect(collectSignatures(transaction, [], 0)).resolves.toBeUndefined();
    await expect(collectSignatures(transaction, [], -1)).resolves.toBeUndefined();
  });

  it("propagates a cosigner that rejects", async () => {
    const sign = async () => {
      throw new Error("remote signer down");
    };
    await expect(collectSignatures(transaction, [{ publicKey: "G", weight: 1, sign }], 1)).rejects.toThrow("remote signer down");
  });
});

describe("buildMultisigSetupOperations", () => {
  it("zeroes the master key and sets every threshold", () => {
    const builder = new TransactionBuilder(new Account(Keypair.random().publicKey(), "1"), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    });
    for (const op of buildMultisigSetupOperations([{ publicKey: Keypair.random().publicKey(), weight: 1 }], 1)) {
      builder.addOperation(op);
    }
    const last = builder.setTimeout(30).build().operations.at(-1);
    expect(last).toMatchObject({ masterWeight: 0, lowThreshold: 1, medThreshold: 1, highThreshold: 1 });
  });
});

describe("config loaders", () => {
  it("rejects an invalid cosigner seed", () => {
    vi.stubEnv("STELLAR_ANCHOR_COSIGNER_SECRETS", "not-a-seed");
    expect(() => loadAnchorCosignerKeypairs()).toThrow();
  });

  it("loads a network config", () => {
    expect(loadNetworkConfig().networkPassphrase).toBe(Networks.TESTNET);
  });

  it("throws on invalid registry JSON", () => {
    vi.stubEnv("STELLAR_SIGNING_KEY_REGISTRY_JSON", "{");
    expect(() => loadSigningKeyRegistry()).toThrow();
  });

  it("refuses an export key that is also a cosigner or in the registry as one", () => {
    const shared = Keypair.random().publicKey();
    const other = Keypair.random().publicKey();
    expect(() => assertKeySeparation(shared, [shared], [])).toThrow(shared);
    expect(() =>
      assertKeySeparation(shared, [other], [{ publicKey: shared, role: "anchor-cosigner", validFrom: "2020" }]),
    ).toThrow();
    expect(() => assertKeySeparation(shared, [other], [])).not.toThrow();
  });
});

describe("signing key windows", () => {
  const record: SigningKeyRecord = { publicKey: "G", role: "export-signing", validFrom: "2026-01-01", validTo: "2026-02-01" };

  it("is inclusive at validFrom and exclusive at validTo", () => {
    expect(isAuthorizedSigningKey([record], "export-signing", "G", "2026-01-01")).toBe(true);
    expect(isAuthorizedSigningKey([record], "export-signing", "G", "2026-02-01")).toBe(false);
  });

  it("signs empty and non-ASCII payloads", () => {
    const keypair = Keypair.random();
    for (const payload of ["", "héllo ✓"]) {
      const { signature, publicKey } = signPayload(keypair, payload);
      expect(verifyPayloadSignature(publicKey, payload, signature)).toBe(true);
    }
  });
});

describe("describeError", () => {
  it("keeps the class and message but strips URL credentials", () => {
    const text = describeError(new TypeError("failed https://user:pass@horizon.example/x"));
    expect(text).toBe("TypeError: failed https://horizon.example/x");
  });
});
