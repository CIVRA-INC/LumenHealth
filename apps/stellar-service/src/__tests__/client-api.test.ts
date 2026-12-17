import { afterEach, describe, expect, it, vi } from "vitest";
import { Networks } from "@stellar/stellar-sdk";
import { parseAnchoringHealthReport } from "@lumen/types";
import { fetchUnanchoredEntries, persistAnchorResult } from "../api-client.js";
import { StellarClient, InvalidMerkleRootError } from "../client.js";
import { loadNetworkConfig } from "../config.js";
import { createServer } from "../server.js";

afterEach(() => vi.unstubAllGlobals());

const stubFetch = (status: number, body: unknown) => {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
};

describe("api-client", () => {
  it("sends the service token and returns entries", async () => {
    const fn = stubFetch(200, { entries: [] });
    await expect(fetchUnanchoredEntries()).resolves.toEqual([]);
    const [, init] = fn.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(init.headers["x-internal-service-token"]).toBeTruthy();
  });

  it("throws on non-2xx", async () => {
    stubFetch(500, {});
    await expect(fetchUnanchoredEntries()).rejects.toThrow("500");
    await expect(persistAnchorResult({} as never)).rejects.toThrow("500");
  });
});

// Shaped like a Horizon manage_data operation as the SDK returns it.
const operation = (value: Buffer) => ({
  id: "1",
  type: "manage_data",
  type_i: 10,
  name: "audit_merkle_root",
  transaction_hash: "t",
  value,
});

describe("StellarClient.getManageDataValue", () => {
  const clientReturning = (value: Buffer) => {
    const client = new StellarClient(loadNetworkConfig());
    Object.assign(client, {
      server: { operations: () => ({ forTransaction: () => ({ call: async () => ({ records: [operation(value)] }) }) }) },
    });
    return client;
  };

  it("decodes a 64-hex root", async () => {
    const root = "ab".repeat(32);
    await expect(clientReturning(Buffer.from(root)).getManageDataValue("t", "audit_merkle_root")).resolves.toBe(root);
  });

  it("raises a typed error for a value that is not a root", async () => {
    const encoded = Buffer.from(Buffer.from("ab".repeat(32)).toString("base64"));
    await expect(clientReturning(encoded).getManageDataValue("t", "audit_merkle_root")).rejects.toBeInstanceOf(
      InvalidMerkleRootError,
    );
  });
});

describe("loadNetworkConfig", () => {
  it("defaults to testnet", () => {
    expect(loadNetworkConfig().networkPassphrase).toBe(Networks.TESTNET);
  });
});

describe("server module", () => {
  it("can be imported without starting anything", () => {
    expect(typeof createServer).toBe("function");
  });
});

describe("parseAnchoringHealthReport", () => {
  it("rejects malformed responses", () => {
    expect(() => parseAnchoringHealthReport({})).toThrow("lastSuccessfulTickAt");
    expect(() => parseAnchoringHealthReport(null)).toThrow();
  });
});
