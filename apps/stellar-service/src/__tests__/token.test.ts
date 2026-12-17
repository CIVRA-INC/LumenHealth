import { describe, expect, it } from "vitest";
import { assertServiceTokenConfigured, tokensMatch } from "../token.js";

describe("tokensMatch", () => {
  it("accepts only the exact token", () => {
    expect(tokensMatch("secret", "secret")).toBe(true);
    expect(tokensMatch("secreT", "secret")).toBe(false);
    expect(tokensMatch("secret-longer", "secret")).toBe(false);
  });

  it("rejects a missing header or unset server token", () => {
    expect(tokensMatch(undefined, "secret")).toBe(false);
    expect(tokensMatch("secret", undefined)).toBe(false);
    expect(tokensMatch("", "")).toBe(false);
  });

  it("fails startup when the token is unset or blank", () => {
    expect(() => assertServiceTokenConfigured(undefined)).toThrow();
    expect(() => assertServiceTokenConfigured("  ")).toThrow();
  });
});
