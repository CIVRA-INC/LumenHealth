import type { UnanchoredEntry } from "./anchoring.js";

export type EntryProblem = { index: number; field: keyof UnanchoredEntry };

const MAX_AUDIT_ID_LENGTH = 128;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** The first malformed field in `entries`, or `null` when all are well formed. */
export function findEntryProblem(entries: readonly unknown[]): EntryProblem | null {
  for (const [index, raw] of entries.entries()) {
    const entry = (raw ?? {}) as Partial<Record<keyof UnanchoredEntry, unknown>>;
    if (typeof entry.auditId !== "string" || entry.auditId.length === 0 || entry.auditId.length > MAX_AUDIT_ID_LENGTH) {
      return { index, field: "auditId" };
    }
    if (typeof entry.sha256Hash !== "string" || !SHA256_HEX.test(entry.sha256Hash)) {
      return { index, field: "sha256Hash" };
    }
    if (typeof entry.createdAt !== "string" || !ISO_8601.test(entry.createdAt) || Number.isNaN(Date.parse(entry.createdAt))) {
      return { index, field: "createdAt" };
    }
  }
  return null;
}
