import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { redact } from "../logger.js";
import { createInternalApp } from "../internal-app.js";

describe("redact", () => {
  it("removes seeds and sensitive keys at any depth", () => {
    const seed = Keypair.random().secret();
    const out = JSON.stringify(
      redact({ error: new Error(`bad seed ${seed}`), headers: { "x-internal-service-token": "t" }, cosignerSecrets: [seed] }),
    );
    expect(out).not.toContain(seed);
    expect(out).not.toContain('"t"');
  });
});

describe("probes", () => {
  const get = async (ready: () => Promise<boolean>, path: string) => {
    const app = createInternalApp(async () => null, () => ({ signature: "", publicKey: "" }), undefined, undefined, undefined, ready);
    const server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const res = await fetch(`http://localhost:${(server.address() as AddressInfo).port}${path}`);
    server.close();
    return res.status;
  };

  it("answers without a token", async () => {
    expect(await get(async () => false, "/livez")).toBe(200);
    expect(await get(async () => false, "/readyz")).toBe(503);
    expect(await get(async () => true, "/readyz")).toBe(200);
  });
});
