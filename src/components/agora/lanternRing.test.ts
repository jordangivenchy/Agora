import { describe, expect, it } from "vitest";
import { LANTERN_ANGLES, RIM, RIM_ANGLES } from "./sceneTokens";

/* The lantern ring must be provably uniform — twice a hand-tuned list
   shipped rotated off-axis or with a lopsided gap, and it read as
   unevenly placed lights from the audience seats. */
describe("lantern ring", () => {
  it("covers the full circle with a constant 36° step", () => {
    expect(LANTERN_ANGLES.length).toBe(10);
    const sorted = [...LANTERN_ANGLES].sort((a, b) => a - b);
    for (let i = 0; i < sorted.length; i++) {
      const next = sorted[(i + 1) % sorted.length];
      const gap = ((next - sorted[i]) % 360 + 360) % 360;
      expect(gap).toBe(36);
    }
  });

  it("is mirror-symmetric about the center axis", () => {
    const set = new Set(LANTERN_ANGLES.map((a) => ((a % 360) + 360) % 360));
    for (const a of set) {
      const mirror = ((180 - a) % 360 + 360) % 360;
      expect(set.has(mirror)).toBe(true);
    }
  });
});


/* The lanterns along the top of the back wall: the same care. */
describe("the wall's lanterns", () => {
  it("stand evenly from one end of the wall to the other", () => {
    expect(RIM_ANGLES.length).toBe(RIM.count);
    expect(RIM_ANGLES[0]).toBeCloseTo(RIM.from, 6);
    expect(RIM_ANGLES[RIM_ANGLES.length - 1]).toBeCloseTo(RIM.to, 6);
    const step = RIM_ANGLES[1] - RIM_ANGLES[0];
    for (let i = 1; i < RIM_ANGLES.length; i++) expect(RIM_ANGLES[i] - RIM_ANGLES[i - 1]).toBeCloseTo(step, 6);
  });

  it("are the same on both sides of the middle of the back", () => {
    for (const a of RIM_ANGLES) {
      expect(RIM_ANGLES.some((b) => Math.abs(b - (180 - a)) < 1e-6)).toBe(true);
    }
  });

  it("stay over the seats: inside the wall's own span, not out past the stairs", () => {
    // The wall runs from 10° to 170° (the seats from 13°, less 3°).
    expect(RIM.from).toBeGreaterThanOrEqual(10);
    expect(RIM.to).toBeLessThanOrEqual(170);
  });

  it("light the top rows and leave the front ones to the stage: gone before the floor", () => {
    // From the line of lanterns to the top row is a few units; to the front row, most of the bowl.
    const rim = { r: 28.4 + 0.45, y: 0.5 + 8 * 0.55 + 0.8 + RIM.lift };
    const reach = (r: number, y: number) => Math.max(0, 1 - Math.hypot(rim.r - r, rim.y - y) / RIM.reach) ** 1.5;
    const top = reach(10 + 7 * 2.3 + 1, 0.5 + 8 * 0.55);
    const front = reach(10 + 1, 0.5 + 0.55);
    const floor = reach(4, 0.17);
    expect(top).toBeGreaterThan(0.6);
    expect(front).toBeLessThan(top / 5);
    expect(floor).toBe(0);
  });
});
