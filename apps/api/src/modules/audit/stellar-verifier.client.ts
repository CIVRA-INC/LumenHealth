import type {
  AnchoringHealthReport,
  AuditExportBundle,
  AuditExportVerifyReport,
  BatchAnchorResult,
} from '@lumen/types';

export type SignedPayload = { signature: string; publicKey: string };
export type ImmediateAnchorEntry = { auditId: string; sha256Hash: string; createdAt: string };

/** stellar-service answered with a non-OK status. */
export class StellarServiceError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(`[stellar-service] ${status} ${code}: ${message}`);
    this.name = 'StellarServiceError';
  }
}

/** No answer at all: connection failure or timeout. */
export class StellarServiceUnavailableError extends Error {
  constructor(
    readonly timedOut: boolean,
    cause: unknown,
  ) {
    super(`[stellar-service] ${timedOut ? 'timed out' : 'unreachable'}`, { cause });
    this.name = 'StellarServiceUnavailableError';
  }
}

export class InvalidExportBundleError extends Error {}

export class AnchoringNotConfiguredError extends Error {
  constructor() {
    super("the running stellar-service process doesn't run the anchoring scheduler");
  }
}

export interface StellarVerifierOptions {
  baseUrl: string;
  token: string;
  /** Applies to each call. Default 10 seconds. */
  timeoutMs?: number;
}

export class StellarVerifierClient {
  constructor(private readonly options: StellarVerifierOptions) {}

  async fetchAnchoredMerkleRoot(txHash: string): Promise<string | null> {
    try {
      const body = await this.request<{ merkleRoot: string }>(
        `/internal/tx/${encodeURIComponent(txHash)}/merkle-root`,
      );
      return body.merkleRoot;
    } catch (error) {
      // Only the service's own envelope means "no root"; an unknown route must not.
      if (error instanceof StellarServiceError && error.code === 'NOT_FOUND') return null;
      throw error;
    }
  }

  signExportManifest(payload: string): Promise<SignedPayload> {
    return this.request('/internal/sign', { payload });
  }

  async verifyExportBundleRemote(bundle: AuditExportBundle): Promise<AuditExportVerifyReport> {
    try {
      return await this.request('/internal/verify-export', { bundle });
    } catch (error) {
      if (error instanceof StellarServiceError && error.status === 400) {
        throw new InvalidExportBundleError(error.message);
      }
      throw error;
    }
  }

  async fetchAnchoringHealth(): Promise<AnchoringHealthReport> {
    try {
      return await this.request('/internal/anchoring/health');
    } catch (error) {
      if (error instanceof StellarServiceError && error.status === 501) {
        throw new AnchoringNotConfiguredError();
      }
      throw error;
    }
  }

  anchorEntriesImmediately(entries: ImmediateAnchorEntry[]): Promise<BatchAnchorResult> {
    return this.request('/internal/anchor-immediate', { entries });
  }

  /** GET without a body, POST with one. */
  private async request<T>(path: string, body?: unknown): Promise<T> {
    const { baseUrl, token, timeoutMs = 10_000 } = this.options;
    let status: number;
    let ok: boolean;
    let data: unknown;
    try {
      const res = await fetch(`${baseUrl}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'Content-Type': 'application/json', 'x-internal-service-token': token },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      ({ status, ok } = res);
      // A non-JSON error page is fine; a timeout while reading is not.
      data = await res.json().catch((error: unknown) => {
        if (error instanceof SyntaxError) return undefined;
        throw error;
      });
    } catch (error) {
      throw new StellarServiceUnavailableError((error as Error)?.name === 'TimeoutError', error);
    }

    if (!ok) {
      const envelope = (data ?? {}) as { error?: string; message?: string };
      throw new StellarServiceError(
        status,
        envelope.error ?? 'UNKNOWN',
        envelope.message ?? 'no error message',
      );
    }
    return data as T;
  }
}
