import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { serverConfig } from "@lumen/config";
import { createInternalApp } from "../internal-app.js";

const hash = "a".repeat(64);
const entries = [{ auditId: "a-1", sha256Hash: hash, createdAt: "2026-01-01T00:00:00.000Z" }];

async function call(app: ReturnType<typeof createInternalApp>, path: string, init: RequestInit = {}) {
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const res = await fetch(`http://localhost:${(server.address() as AddressInfo).port}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      "x-internal-service-token": serverConfig.internalServiceToken,
      ...(init.headers as Record<string, string>),
    },
  });
  const body = await res.json();
  server.close();
  return { status: res.status, headers: res.headers, body };
}

const sign = () => ({ signature: "s", publicKey: "p" });

describe("internal API contract", () => {
  it("serves versioned routes and marks the old ones deprecated", async () => {
    const app = createInternalApp(async () => "root", sign);
    const current = await call(app, `/internal/v1/tx/${hash}/merkle-root`);
    const old = await call(app, `/internal/tx/${hash}/merkle-root`);
    expect(current.headers.get("x-stellar-service-contract")).toBe("1");
    expect(current.headers.get("deprecation")).toBeNull();
    expect(old.status).toBe(200);
    expect(old.headers.get("deprecation")).toBe("true");
  });

  it("rejects a bad txHash without calling Horizon", async () => {
    const lookup = vi.fn(async () => "root");
    const res = await call(createInternalApp(lookup, sign), "/internal/v1/tx/nope/merkle-root");
    expect(res.status).toBe(400);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("returns 400 for a missing body on every POST route", async () => {
    const app = createInternalApp(async () => null, sign, vi.fn());
    for (const path of ["anchor-immediate", "verify-export", "sign"]) {
      const res = await call(app, `/internal/v1/${path}`, { method: "POST", headers: { "content-type": "text/plain" } });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: "INVALID_BODY", retryable: false });
    }
  });

  it("maps Horizon rate limits", async () => {
    const app = createInternalApp(async () => {
      throw Object.assign(new Error("slow down"), { response: { status: 429 } });
    }, sign);
    const res = await call(app, `/internal/v1/tx/${hash}/merkle-root`);
    expect(res.status).toBe(429);
    expect(res.body).toMatchObject({ error: "RATE_LIMITED", retryable: true });
  });

  it("submits once per Idempotency-Key and names the bad entry", async () => {
    const anchor = vi.fn(async () => ({ stellarTxHash: "tx" }) as never);
    const app = createInternalApp(async () => null, sign, anchor);
    const init = { method: "POST", headers: { "idempotency-key": "k" }, body: JSON.stringify({ entries }) };
    await call(app, "/internal/v1/anchor-immediate", init);
    const second = await call(app, "/internal/v1/anchor-immediate", init);
    expect(second.body).toEqual({ stellarTxHash: "tx" });
    expect(anchor).toHaveBeenCalledTimes(1);

    const bad = await call(app, "/internal/v1/anchor-immediate", {
      method: "POST",
      body: JSON.stringify({ entries: [{ ...entries[0], sha256Hash: "h1" }] }),
    });
    expect(bad.body).toMatchObject({ details: [{ path: "entries.0.sha256Hash" }] });
  });
});
