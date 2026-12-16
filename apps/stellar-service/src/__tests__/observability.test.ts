import { describe, expect, it, vi } from "vitest";
import { findEntryProblem } from "../entries.js";
import { withRetry } from "../retry.js";
import { StellarClient } from "../client.js";

const good = { auditId: "a", sha256Hash: "a".repeat(64), createdAt: "2026-01-01T00:00:00.000Z" };

describe("findEntryProblem", () => {
  it("names the index and field", () => {
    expect(findEntryProblem([good])).toBeNull();
    expect(findEntryProblem([good, { ...good, auditId: "" }])).toEqual({ index: 1, field: "auditId" });
    expect(findEntryProblem([{ ...good, sha256Hash: "h1" }])).toEqual({ index: 0, field: "sha256Hash" });
    expect(findEntryProblem([{ ...good, createdAt: "yesterday" }])).toEqual({ index: 0, field: "createdAt" });
  });
});

describe("withRetry onRetry", () => {
  it("fires once per scheduled retry, and a throwing hook changes nothing", async () => {
    const onRetry = vi.fn(() => {
      throw new Error("hook");
    });
    const fn = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue("ok");
    await expect(withRetry(fn, { onRetry, sleep: async () => {} })).resolves.toBe("ok");
    expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ attempt: 1, delayMs: 100 }));
  });
});

describe("getManageDataValue", () => {
  const clientWith = (call: () => Promise<unknown>) => {
    const client = new StellarClient({ network: "testnet", networkPassphrase: "p", horizonUrl: "https://horizon-testnet.stellar.org" });
    Object.assign(client, { server: { operations: () => ({ forTransaction: () => ({ call }) }) } });
    return client;
  };
  const op = (value: Buffer | null) => async () => ({ records: [{ type: "manage_data", name: "n", value }] });

  it("covers found, empty, absent, 404 and other errors", async () => {
    await expect(clientWith(op(Buffer.from("root"))).getManageDataValue("t", "n")).resolves.toBe("root");
    await expect(clientWith(op(null)).getManageDataValue("t", "n")).resolves.toBeNull();
    await expect(clientWith(async () => ({ records: [] })).getManageDataValue("t", "n")).resolves.toBeNull();
    const fail = (status: number) => async () => {
      throw Object.assign(new Error("h"), { response: { status } });
    };
    await expect(clientWith(fail(404)).getManageDataValue("t", "n")).resolves.toBeNull();
    await expect(clientWith(fail(500)).getManageDataValue("t", "n")).rejects.toThrow("h");
  });
});
