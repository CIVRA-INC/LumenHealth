import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileOutbox } from "../outbox.js";
import { findOrphanedAnchors } from "../orphans.js";
import type { StellarClient } from "../client.js";

let dir: string | undefined;
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

const result = { merkleRoot: "r", stellarTxHash: "tx", anchoredAt: "2026-01-01T00:00:00.000Z", mode: "batched" as const, entries: [] };

describe("FileOutbox", () => {
  it("survives a restart", () => {
    dir = mkdtempSync(join(tmpdir(), "outbox-"));
    const path = join(dir, "outbox.json");
    new FileOutbox(path).save({ records: [{ state: "anchored", result, recordedAt: result.anchoredAt }], completed: [] });
    expect(new FileOutbox(path).load().records).toHaveLength(1);
  });
});

describe("findOrphanedAnchors", () => {
  it("reports on-chain anchors with no persisted result", async () => {
    const records = [
      { type: "manage_data", name: "audit_merkle_root", transaction_hash: "known", value: Buffer.from("a"), created_at: "t" },
      { type: "manage_data", name: "audit_merkle_root", transaction_hash: "orphan", value: Buffer.from("b"), created_at: "t" },
    ];
    const chain = { forAccount: () => chain, order: () => chain, limit: () => chain, call: vi.fn(async () => ({ records })) };
    const client = { raw: () => ({ operations: () => chain }) } as unknown as StellarClient;
    const orphans = await findOrphanedAnchors(client, "G", "audit_merkle_root", new Set(["known"]));
    expect(orphans.map((o) => o.txHash)).toEqual(["orphan"]);
  });
});
