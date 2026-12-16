import type { AuditEntry } from "./audit.js";

export type AnchoringState = "unanchored" | "anchored" | "inconsistent";

/**
 * The anchoring fields are outside the entry hash and the signed digest, so
 * they must be all absent or all present. Anything partial means stripping.
 */
export function anchoringState(entry: AuditEntry): AnchoringState {
  const present = [entry.stellarTxHash, entry.merkleRoot, entry.merkleProof].filter(Boolean).length;
  if (present === 3) return "anchored";
  if (present === 0 && !entry.anchoredAt && !entry.anchorMode) return "unanchored";
  return "inconsistent";
}

/**
 * Plausibility checks on the unsigned `anchorMode` / `anchoredAt` fields of an
 * anchored entry. Returns a reason, or `null` when nothing contradicts them.
 * Ledger close time remains the strong evidence of when anchoring happened.
 */
export function anchoringImplausibility(entry: AuditEntry, generatedAt?: string): string | null {
  if (entry.anchorMode === "immediate") {
    if (entry.merkleProof?.length !== 0 || entry.merkleRoot !== entry.sha256Hash) {
      return "entry labelled immediate is not a single-entry anchor";
    }
  }
  const anchoredAt = Date.parse(entry.anchoredAt ?? "");
  if (Number.isNaN(anchoredAt)) return "anchoredAt is missing or not a date";
  if (anchoredAt < Date.parse(entry.createdAt)) return "anchoredAt is earlier than createdAt";
  if (generatedAt && anchoredAt > Date.parse(generatedAt)) return "anchoredAt is later than the export";
  return null;
}
