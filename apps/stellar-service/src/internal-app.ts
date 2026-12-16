import { createHash, randomUUID } from "node:crypto";
import express, { type Express, type Request, type Response, type NextFunction, type Router } from "express";
import type { z } from "zod";
import { serverConfig } from "@lumen/config";
import {
  CONTRACT_HEADER,
  CONTRACT_VERSION,
  INTERNAL_API_BASE_PATH,
  type AnchoringHealthReport,
  type AuditExportBundle,
  type BatchAnchorResult,
  type ErrorCode,
  type ErrorEnvelope,
  type SigningKeyRecord,
} from "@lumen/types";
import type { SignedPayload } from "./signing.js";
import { verifyExportBundle } from "./verify-export.js";
import type { UnanchoredEntry } from "./anchoring.js";
import { InsufficientSignaturesError } from "./multisig.js";
import { anchorImmediateSchema, signSchema, txParamsSchema, verifyExportSchema } from "./schemas.js";

export type GetMerkleRootForTx = (txHash: string) => Promise<string | null>;
export type SignPayload = (payload: string) => SignedPayload;
export type AnchorImmediate = (entries: UnanchoredEntry[]) => Promise<BatchAnchorResult>;
export type GetAnchoringHealth = () => Promise<AnchoringHealthReport>;

const IDEMPOTENCY_TTL_MS = 10 * 60_000;
const IDEMPOTENCY_MAX_KEYS = 1000;

export function sendError(
  res: Response,
  status: number,
  code: ErrorCode,
  message: string,
  options: { retryable?: boolean; details?: unknown } = {},
): void {
  const body: ErrorEnvelope = {
    error: code,
    message,
    retryable: options.retryable ?? false,
    requestId: String(res.locals.requestId),
    ...(options.details === undefined ? {} : { details: options.details }),
  };
  res.status(status).json(body);
}

/** Maps a thrown error to a response. Upstream detail is logged, not returned. */
function sendFailure(res: Response, error: unknown): void {
  console.error(`[internal-app] request ${res.locals.requestId} failed:`, error);
  if (error instanceof InsufficientSignaturesError) {
    sendError(res, 503, "INSUFFICIENT_SIGNATURES", "not enough cosigner weight to anchor", { retryable: true });
    return;
  }
  const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === 429) {
    sendError(res, 429, "RATE_LIMITED", "Horizon rate limit reached", { retryable: true });
  } else if (status === 503 || status === 504) {
    sendError(res, 503, "HORIZON_UNAVAILABLE", "Horizon is unavailable", { retryable: true });
  } else if (status !== undefined) {
    sendError(res, 502, "HORIZON_ERROR", "Horizon request failed", { retryable: status >= 500 });
  } else {
    sendError(res, 500, "INTERNAL_ERROR", "internal error");
  }
}

/** Parses against `schema`, answering 400 with per-field details on failure. */
function parse<S extends z.ZodType>(res: Response, schema: S, value: unknown, code: ErrorCode): z.infer<S> | null {
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;
  sendError(res, 400, code, "request validation failed", {
    details: result.error.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message })),
  });
  return null;
}

function requireInternalServiceToken(req: Request, res: Response, next: NextFunction): void {
  const token = req.header("x-internal-service-token");
  if (!token || token !== serverConfig.internalServiceToken) {
    sendError(res, 401, "UNAUTHORIZED", "invalid or missing internal service token");
    return;
  }
  next();
}

/**
 * Builds the internal HTTP app apps/api calls. Routes live under
 * `/internal/v1`; the unversioned `/internal` paths are deprecated aliases.
 */
export function createInternalApp(
  getMerkleRootForTx: GetMerkleRootForTx,
  signPayload: SignPayload,
  /** Optional — omitted in contexts (e.g. some tests) that don't run the anchoring service in-process. */
  anchorImmediate?: AnchorImmediate,
  /** Optional — omitted in contexts that don't run the anchoring scheduler in-process. */
  getAnchoringHealth?: GetAnchoringHealth,
  /** Server-controlled, not client-supplied — a caller-provided registry could just claim any key is authorized. */
  signingKeyRegistry?: SigningKeyRecord[],
): Express {
  const app = express();
  /** In memory only: a restart forgets keys. */
  const idempotency = new Map<string, { bodyHash: string; expiresAt: number; result: Promise<BatchAnchorResult> }>();

  app.use((_req, res, next) => {
    res.locals.requestId = randomUUID();
    res.setHeader(CONTRACT_HEADER, CONTRACT_VERSION);
    next();
  });
  app.use(express.json({ limit: "5mb" }));
  app.use(requireInternalServiceToken);

  const router: Router = express.Router();

  router.post("/anchor-immediate", async (req: Request, res: Response) => {
    if (!anchorImmediate) {
      sendError(res, 501, "NOT_CONFIGURED", "this process doesn't run the anchoring service");
      return;
    }
    const body = parse(res, anchorImmediateSchema, req.body, "INVALID_BODY");
    if (!body) return;

    const key = req.header("idempotency-key");
    const bodyHash = createHash("sha256").update(JSON.stringify(body.entries)).digest("hex");
    const now = Date.now();
    for (const [stored, value] of idempotency) {
      if (value.expiresAt <= now || idempotency.size > IDEMPOTENCY_MAX_KEYS) idempotency.delete(stored);
    }

    const previous = key ? idempotency.get(key) : undefined;
    if (previous && previous.bodyHash !== bodyHash) {
      sendError(res, 422, "IDEMPOTENCY_CONFLICT", "Idempotency-Key was already used for different entries");
      return;
    }
    // The promise is stored before it settles, so concurrent retries share one submission.
    const result = previous?.result ?? anchorImmediate(body.entries);
    if (key && !previous) idempotency.set(key, { bodyHash, expiresAt: now + IDEMPOTENCY_TTL_MS, result });

    try {
      res.json(await result);
    } catch (error) {
      if (key) idempotency.delete(key);
      sendFailure(res, error);
    }
  });

  router.get("/anchoring/health", async (_req: Request, res: Response) => {
    if (!getAnchoringHealth) {
      sendError(res, 501, "NOT_CONFIGURED", "this process doesn't run the anchoring scheduler");
      return;
    }
    try {
      res.json(await getAnchoringHealth());
    } catch (error) {
      sendFailure(res, error);
    }
  });

  router.get("/tx/:txHash/merkle-root", async (req: Request, res: Response) => {
    const params = parse(res, txParamsSchema, req.params, "INVALID_PARAMS");
    if (!params) return;
    try {
      const merkleRoot = await getMerkleRootForTx(params.txHash);
      if (merkleRoot === null) {
        sendError(res, 404, "NOT_FOUND", "no merkle root found for that transaction");
        return;
      }
      res.json({ merkleRoot });
    } catch (error) {
      sendFailure(res, error);
    }
  });

  router.post("/verify-export", async (req: Request, res: Response) => {
    if (!parse(res, verifyExportSchema, req.body, "INVALID_BODY")) return;
    try {
      const { bundle } = req.body as { bundle: AuditExportBundle };
      res.json(await verifyExportBundle(bundle, getMerkleRootForTx, signingKeyRegistry));
    } catch (error) {
      sendFailure(res, error);
    }
  });

  router.post("/sign", (req: Request, res: Response) => {
    const body = parse(res, signSchema, req.body, "INVALID_BODY");
    if (!body) return;
    try {
      res.json(signPayload(body.payload));
    } catch (error) {
      console.error(`[internal-app] request ${res.locals.requestId} signing failed:`, error);
      sendError(res, 500, "SIGNING_ERROR", "failed to sign payload");
    }
  });

  app.use(INTERNAL_API_BASE_PATH, router);
  app.use(
    "/internal",
    (_req, res, next) => {
      res.setHeader("Deprecation", "true");
      next();
    },
    router,
  );

  // Malformed JSON and oversized bodies get the same envelope.
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (error as { status?: number }).status;
    if (status && status < 500) sendError(res, status, "INVALID_BODY", "request body could not be read");
    else sendFailure(res, error);
  });

  return app;
}
