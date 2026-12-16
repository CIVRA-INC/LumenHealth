import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { findAccountMismatches } from "../account-check.js";
import { assertProductionToken } from "../service-token.js";
import { signPayload, verifyPayloadSignature } from "../signing.js";

describe("findAccountMismatches", () => {
  const cosigners = [{ publicKey: "GA", weight: 1 }, { publicKey: "GB", weight: 1 }];
  const account = { signers: [{ key: "GA", weight: 1 }, { key: "GB", weight: 1 }, { key: "GM", weight: 0 }], thresholds: { med_threshold: 2 } };

  it("accepts a matching account", () => {
    expect(findAccountMismatches("GM", account, cosigners, 2)).toEqual([]);
  });

  it("reports missing signers, weak quorum and a live master key", () => {
    const bad = { signers: [{ key: "GA", weight: 1 }, { key: "GM", weight: 1 }], thresholds: { med_threshold: 2 } };
    expect(findAccountMismatches("GM", bad, cosigners, 1).length).toBe(4);
  });
});

describe("assertProductionToken", () => {
  it("only enforces in production", () => {
    expect(() => assertProductionToken("dev-internal-token", "development")).not.toThrow();
    expect(() => assertProductionToken("dev-internal-token", "production")).toThrow();
    expect(() => assertProductionToken("x".repeat(31), "production")).toThrow();
    expect(() => assertProductionToken("x".repeat(32), "production")).not.toThrow();
  });
});

describe("strict signature decoding", () => {
  const keypair = Keypair.random();
  const { signature, publicKey } = signPayload(keypair, "payload");

  it("accepts only canonical base64 of 64 bytes", () => {
    expect(verifyPayloadSignature(publicKey, "payload", signature)).toBe(true);
    for (const bad of [`${signature}!`, signature.replace(/=+$/, ""), Buffer.from(signature, "base64").toString("base64url"), "AAAA"]) {
      expect(verifyPayloadSignature(publicKey, "payload", bad)).toBe(false);
    }
  });
});
