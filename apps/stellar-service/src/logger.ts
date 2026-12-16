/**
 * Small JSON-lines logger with redaction, so secrets passed by accident in a
 * field or an error message never reach the log.
 */
type Level = "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

const SENSITIVE_KEY = /secret|authorization|x-internal-service-token|signedxdr/i;
const STELLAR_SEED = /S[A-Z2-7]{55}/g;

export function serializeError(error: unknown): LogFields {
  const e = error as { name?: string; message?: string; code?: unknown; response?: { data?: { extras?: { result_codes?: unknown } } } };
  return {
    name: e?.name ?? typeof error,
    message: e?.message ?? String(error),
    code: e?.code,
    horizonResultCodes: e?.response?.data?.extras?.result_codes,
  };
}

export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return value.replace(STELLAR_SEED, "[REDACTED]");
  if (value instanceof Error) return redact(serializeError(value), depth);
  if (value === null || typeof value !== "object") return value;
  if (depth > 6) return "[TRUNCATED]";
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, SENSITIVE_KEY.test(key) ? "[REDACTED]" : redact(item, depth + 1)]),
  );
}

const write = (level: Level) => (msg: string, fields: LogFields = {}) => {
  const line = { level, time: new Date().toISOString(), service: "stellar-service", msg, ...fields };
  process[level === "error" ? "stderr" : "stdout"].write(`${JSON.stringify(redact(line))}\n`);
};

export const logger = { info: write("info"), warn: write("warn"), error: write("error") };
