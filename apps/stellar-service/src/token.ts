import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();

/**
 * Constant-time shared-secret comparison. Both sides are hashed first so the
 * buffers are always the same length and the secret's length does not leak.
 * An empty or missing configured token matches nothing.
 */
export function tokensMatch(provided: string | undefined, configured: string | undefined): boolean {
  if (!provided || !configured) return false;
  return timingSafeEqual(digest(provided), digest(configured));
}

export function assertServiceTokenConfigured(token: string | undefined): void {
  if (!token?.trim()) {
    throw new Error("[stellar-service] INTERNAL_SERVICE_TOKEN must be set to a non-empty value");
  }
}
