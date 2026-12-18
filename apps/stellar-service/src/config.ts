import { Keypair, Networks } from "@stellar/stellar-sdk";
import { serverConfig, stellarServiceConfig } from "@lumen/config";
import type { SigningKeyRecord } from "@lumen/types";
import { localCosigner, type Cosigner } from "./multisig.js";

export type StellarNetworkConfig = {
  network: string;
  networkPassphrase: string;
  horizonUrl: string;
};

export function loadNetworkConfig(): StellarNetworkConfig {
  return {
    network: serverConfig.stellarNetwork,
    networkPassphrase:
      serverConfig.stellarNetwork === "mainnet" ? Networks.PUBLIC : Networks.TESTNET,
    horizonUrl: serverConfig.stellarHorizonUrl,
  };
}

/**
 * Loads the shared multisig anchor account's public key from
 * `STELLAR_ANCHOR_ACCOUNT_PUBLIC_KEY` — the account anchor transactions are
 * submitted *from*, distinct from any individual cosigner's own account.
 */
export function loadAnchorAccountPublicKey(): string {
  return stellarServiceConfig.anchorAccountPublicKey;
}

/**
 * Loads every anchor cosigner keypair this process holds, from
 * `STELLAR_ANCHOR_COSIGNER_SECRETS` (comma-separated Stellar secret seeds).
 * A production deployment might hold only a subset of the account's
 * configured signers locally and call out to separate services for the
 * rest; this loader covers the common dev/hackathon case where every
 * cosigner key is available in-process.
 */
export function loadAnchorCosignerKeypairs(): { keypair: Keypair; weight: number }[] {
  const secrets = stellarServiceConfig.anchorCosignerSecrets
    .split(",")
    .map((secret) => secret.trim())
    .filter((secret) => secret.length > 0);

  // Parse optional weight:secret format (e.g., "S...A:2") or default to weight 1
  const cosignersWithWeight = secrets.map((secret) => {
    const parts = secret.split(":");
    const weight = parts.length > 1 ? parseInt(parts[1], 10) : 1;
    return {
      keypair: Keypair.fromSecret(parts[0]),
      weight,
    };
  });

  return cosignersWithWeight.map(({ keypair, weight }) => ({
    keypair,
    weight,
  }));
}

/**
 * Combined cosigner weight required to submit an anchor transaction — must
 * match the threshold actually configured on the shared account (see
 * `buildMultisigSetupOperations`). Defaults to requiring every locally-held
 * cosigner to sign, i.e. `STELLAR_ANCHOR_REQUIRED_WEIGHT` unset means no
 * quorum shortcut.
 */
export function loadAnchorRequiredWeight(cosignerCount: number): number {
  const raw = process.env.STELLAR_ANCHOR_REQUIRED_WEIGHT?.trim();
  if (!raw) return cosignerCount;
  const weight = Number(raw);
  if (!Number.isInteger(weight) || weight < 1 || weight > cosignerCount) {
    throw new Error(
      `[stellar-service] STELLAR_ANCHOR_REQUIRED_WEIGHT must be a whole number from 1 to ${cosignerCount}, got "${raw}"`,
    );
  }
  return weight;
}

/**
 * Loads the export-manifest signing keypair from `STELLAR_EXPORT_SIGNING_SECRET`
 * — deliberately a different key from any anchor cosigner, so a leaked
 * export-signing key can't be used to forge an on-chain anchor transaction,
 * and a leaked anchor cosigner key can't be used to forge a compliance
 * export attestation.
 */
export function loadExportSigningKeypair(): Keypair {
  return Keypair.fromSecret(stellarServiceConfig.exportSigningSecret);
}

export type AnchorMultisigSetup = {
  anchorAccountPublicKey: string;
  cosigners: Cosigner[];
  requiredWeight: number;
};

const REQUIRED_VARIABLES = [
  "STELLAR_ANCHOR_ACCOUNT_PUBLIC_KEY",
  "STELLAR_ANCHOR_COSIGNER_SECRETS",
  "STELLAR_EXPORT_SIGNING_SECRET",
] as const;

/** Reports every missing required variable at once, instead of one per restart. */
export function assertRequiredEnv(env: NodeJS.ProcessEnv = process.env): void {
  const missing = REQUIRED_VARIABLES.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`[stellar-service] Missing required environment variables: ${missing.join(", ")}`);
  }
}

/** Assembles everything `AnchoringService` needs to submit multisig anchor transactions, from env config. */
export function loadAnchorMultisigSetup(): AnchorMultisigSetup {
  const anchorAccountPublicKey = loadAnchorAccountPublicKey();
  const cosignersWithWeight = loadAnchorCosignerKeypairs();
  const cosigners = cosignersWithWeight.map(({ keypair, weight }) => localCosigner(keypair, weight));
  const requiredWeight = loadAnchorRequiredWeight(cosigners.length);
  return { anchorAccountPublicKey, cosigners, requiredWeight };
}

/**
 * Loads the documented export-signing key rotation log used to verify a
 * bundle's `signingPublicKey` was actually authorized when it signed,
 * not just cryptographically well-formed. Configured via
 * `STELLAR_SIGNING_KEY_REGISTRY_JSON` (a JSON `SigningKeyRecord[]`) — see
 * `docs/key-rotation.md` for the rotation procedure.
 *
 * If unset, falls back to a single record treating the currently
 * configured export-signing key as always having been authorized, so
 * verification keeps working out of the box before any rotation has ever
 * happened. Once a real rotation log exists, set the env var and this
 * fallback stops being used.
 */
export function loadSigningKeyRegistry(): SigningKeyRecord[] {
  const raw = stellarServiceConfig.signingKeyRegistryJson;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        throw new Error(
          `[stellar-service] STELLAR_SIGNING_KEY_REGISTRY_JSON must be a JSON array, got ${typeof parsed}`,
        );
      }
      return parsed.map((record, index) => {
        if (typeof record !== "object" || record === null) {
          throw new Error(
            `[stellar-service] Signing key registry record at index ${index} must be an object`,
          );
        }
        const { publicKey, role, validFrom, validTo } = record;
        if (typeof publicKey !== "string") {
          throw new Error(
            `[stellar-service] Signing key registry record at index ${index} must have a publicKey string`,
          );
        }
        if (typeof role !== "string") {
          throw new Error(
            `[stellar-service] Signing key registry record at index ${index} must have a role string`,
          );
        }
        if (typeof validFrom !== "string") {
          throw new Error(
            `[stellar-service] Signing key registry record at index ${index} must have a validFrom string`,
          );
        }
        if (validTo !== undefined && typeof validTo !== "string") {
          throw new Error(
            `[stellar-service] Signing key registry record at index ${index} must have a validTo string if provided`,
          );
        }
        // Validate G-address format (starts with G)
        if (!publicKey.startsWith("G")) {
          throw new Error(
            `[stellar-service] Signing key registry record at index ${index} has an invalid G-address publicKey: ${publicKey}`,
          );
        }
        // Validate validTo is after validFrom if both are provided
        if (validTo && validFrom) {
          const fromDate = new Date(validFrom);
          const toDate = new Date(validTo);
          if (toDate <= fromDate) {
            throw new Error(
              `[stellar-service] Signing key registry record at index ${index} has validTo (${validTo}) that is not after validFrom (${validFrom})`,
            );
          }
        }
        return record as SigningKeyRecord;
      });
    } catch (error) {
      throw new Error(
        `[stellar-service] Failed to parse STELLAR_SIGNING_KEY_REGISTRY_JSON: ${(error as Error).message}`,
      );
    }
  }

  const exportKeypair = loadExportSigningKeypair();
  return [
    {
      publicKey: exportKeypair.publicKey(),
      role: "export-signing",
      validFrom: "1970-01-01T00:00:00.000Z",
    },
  ];
}

/**
 * The export-signing key must never double as an anchor key. Checks the local
 * cosigners and any registry record with the anchor role.
 */
export function assertKeySeparation(
  exportPublicKey: string,
  cosignerPublicKeys: string[],
  registry: SigningKeyRecord[],
): void {
  const anchorKeys = [
    ...cosignerPublicKeys,
    ...registry.filter((record) => record.role === "anchor-cosigner").map((record) => record.publicKey),
  ];
  if (anchorKeys.includes(exportPublicKey)) {
    throw new Error(
      `[stellar-service] export signing key ${exportPublicKey} is also an anchor cosigner; use a separate key`,
    );
  }
}
