import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getPublicRuntimeConfig } from "./public.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const read = (name: string, fallback?: string) => {
  const value = process.env[name]?.trim();
  if (value) {
    return value;
  }

  if (fallback !== undefined) {
    return fallback;
  }

  throw new Error(`[config] Missing required environment variable: ${name}`);
};

const warned = new Set<string>();

/** Reads `name`, falling back to its deprecated unprefixed alias with a one-time warning. */
const aliased = (name: string, deprecated: string): string | undefined => {
  const value = process.env[name]?.trim();
  if (value) return value;
  const old = process.env[deprecated]?.trim();
  if (old && !warned.has(deprecated)) {
    warned.add(deprecated);
    console.warn(`[config] ${deprecated} is deprecated, use ${name}`);
  }
  return old || undefined;
};

/** Everything apps/stellar-service reads. Getters are lazy so secrets are only read when used. */
export const stellarServiceConfig = {
  get anchorAccountPublicKey() {
    return read("STELLAR_ANCHOR_ACCOUNT_PUBLIC_KEY");
  },
  get anchorCosignerSecrets() {
    return read("STELLAR_ANCHOR_COSIGNER_SECRETS");
  },
  get anchorRequiredWeight() {
    return process.env.STELLAR_ANCHOR_REQUIRED_WEIGHT?.trim() || undefined;
  },
  get exportSigningSecret() {
    return read("STELLAR_EXPORT_SIGNING_SECRET");
  },
  get signingKeyRegistryJson() {
    return process.env.STELLAR_SIGNING_KEY_REGISTRY_JSON?.trim() || undefined;
  },
  get internalServiceToken() {
    return aliased("STELLAR_INTERNAL_SERVICE_TOKEN", "INTERNAL_SERVICE_TOKEN") ?? "dev-internal-token";
  },
  get anchorIntervalMs() {
    return Number(aliased("STELLAR_ANCHOR_INTERVAL_MS", "ANCHOR_INTERVAL_MS") ?? "60000");
  },
  get anchorReconcileStaleThresholdMs() {
    return Number(
      aliased("STELLAR_ANCHOR_RECONCILE_STALE_THRESHOLD_MS", "ANCHOR_RECONCILE_STALE_THRESHOLD_MS") ?? "900000",
    );
  },
};

export const serverConfig = {
  apiPort: Number(read("API_PORT", "4000")),
  stellarNetwork: read("STELLAR_NETWORK", "testnet"),
  stellarHorizonUrl: read("STELLAR_HORIZON_URL", "https://horizon-testnet.stellar.org"),
  // Shared service-to-service secret. Dev-only fallback.
  get internalServiceToken() {
    return stellarServiceConfig.internalServiceToken;
  },
  // Base URL apps/api uses to reach apps/stellar-service's internal HTTP API
  // (e.g. to fetch the on-chain Merkle root for an anchored batch).
  stellarServiceUrl: read("STELLAR_SERVICE_URL", "http://localhost:4100"),
  stellarServicePort: Number(read("STELLAR_SERVICE_PORT", "4100")),
  get anchorIntervalMs() {
    return stellarServiceConfig.anchorIntervalMs;
  },
  get anchorReconcileStaleThresholdMs() {
    return stellarServiceConfig.anchorReconcileStaleThresholdMs;
  },
  public: getPublicRuntimeConfig(),
};

export { getPublicRuntimeConfig } from "./public.js";
