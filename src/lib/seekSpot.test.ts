import { describe, expect, it } from "vitest";
import { END_GAP, seekSpot } from "./seekSpot";

describe("where a recording can be moved to", () => {
  it("anywhere in it, as asked", () => {
    expect(seekSpot(0, 36.37)).toBe(0);
    expect(seekSpot(12.5, 36.37)).toBe(12.5);
  });

  it("never its very end, nor past it", () => {
    for (const t of [36.37, 36.3, 37, 500]) expect(seekSpot(t, 36.37)).toBeCloseTo(36.37 - END_GAP, 5);
  });

  it("never before its start, however short it is", () => {
    expect(seekSpot(-5, 36.37)).toBe(0);
    expect(seekSpot(0.2, 0.2)).toBe(0);
  });

  it("as asked while its length is not known", () => {
    expect(seekSpot(14, NaN)).toBe(14);
    expect(seekSpot(14, Infinity)).toBe(14);
  });
});
