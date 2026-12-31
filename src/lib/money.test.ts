import { describe, expect, it } from "vitest";
import { formatEuro } from "./money";

describe("formatEuro", () => {
  it("prints whole euros without decimals", () => {
    expect(formatEuro(64)).toBe("€64");
  });

  it("prints cents with a comma", () => {
    expect(formatEuro(52.99)).toBe("€52,99");
  });

  it("ignores nonsense", () => {
    expect(formatEuro(Number.NaN)).toBe("");
    expect(formatEuro(-1)).toBe("");
  });
});
