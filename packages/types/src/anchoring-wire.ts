import type { AnchoringHealthReport } from "./anchoring-health.js";

/** One entry waiting to be anchored. The single definition of this wire shape. */
export type UnanchoredEntry = {
  auditId: string;
  sha256Hash: string;
  /** Lets reconciliation tell a fresh entry from one stuck for hours. */
  createdAt: string;
};

export type AnchorImmediateRequest = { entries: UnanchoredEntry[] };

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const nullable = (check: (v: unknown) => boolean) => (v: unknown) => v === null || check(v);
const isString = (v: unknown): v is string => typeof v === "string";

const HEALTH_FIELDS: Record<string, (v: unknown) => boolean> = {
  lastSuccessfulTickAt: nullable(isString),
  lastAnchorAt: nullable(isString),
  consecutiveFailureCount: isNumber,
  unanchoredCount: isNumber,
  oldestUnanchoredAgeMs: nullable(isNumber),
  pendingPersistCount: isNumber,
  checkedAt: isString,
};

/** Validates a `/internal/anchoring/health` response; throws naming the bad field. */
export function parseAnchoringHealthReport(value: unknown): AnchoringHealthReport {
  if (!value || typeof value !== "object") throw new Error("malformed anchoring health report");
  const record = value as Record<string, unknown>;
  for (const [field, check] of Object.entries(HEALTH_FIELDS)) {
    if (!check(record[field])) throw new Error(`malformed anchoring health report: ${field}`);
  }
  return value as AnchoringHealthReport;
}
