import { describe, expect, it } from "vitest";
import { anchoringImplausibility, anchoringState, type AuditEntry } from "@lumen/types";

const base = { sha256Hash: "a", createdAt: "2026-01-01T00:00:00.000Z" } as AuditEntry;
const anchored: AuditEntry = {
  ...base,
  stellarTxHash: "tx",
  merkleRoot: "a",
  merkleProof: [],
  anchorMode: "immediate",
  anchoredAt: "2026-01-02T00:00:00.000Z",
};

describe("anchoringState", () => {
  it("flags every partial combination", () => {
    expect(anchoringState(base)).toBe("unanchored");
    expect(anchoringState(anchored)).toBe("anchored");
    for (const partial of [{ stellarTxHash: "tx" }, { merkleRoot: "a" }, { merkleProof: [] }, { anchoredAt: "x" }]) {
      expect(anchoringState({ ...base, ...partial })).toBe("inconsistent");
    }
  });
});

describe("anchoringImplausibility", () => {
  it("catches relabelling and moved timestamps", () => {
    expect(anchoringImplausibility(anchored, "2026-01-03T00:00:00.000Z")).toBeNull();
    expect(anchoringImplausibility({ ...anchored, merkleRoot: "b" })).toContain("immediate");
    expect(anchoringImplausibility({ ...anchored, anchoredAt: "2025-01-01T00:00:00.000Z" })).toContain("earlier");
    expect(anchoringImplausibility(anchored, "2026-01-01T12:00:00.000Z")).toContain("later");
    expect(anchoringImplausibility({ ...anchored, anchorMode: "batched" })).toBeNull();
  });
});
