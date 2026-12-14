import { describe, expect, it } from "vitest";
import { SCENE_H, SCENE_W, bowlCrop, headInBand } from "./bowlCrop";

const W = 1080;
const BANDS = [710, 940]; // a grid of speakers below, and the three-person layout

describe("the part of the amphitheater an upright clip shows", () => {
  it("never shows past the scene's edges, whoever is in", () => {
    for (const band of BANDS) {
      for (const n of [0, 1, 5, 12, 30, 80, 140, 252, 600, 2000]) {
        const c = bowlCrop(n, W, band);
        expect(c.left, `${n}@${band} left`).toBeLessThanOrEqual(0.001);
        expect(c.top, `${n}@${band} top`).toBeLessThanOrEqual(0.001);
        expect(c.left + SCENE_W * c.scale, `${n}@${band} right`).toBeGreaterThanOrEqual(W - 0.001);
        expect(c.top + SCENE_H * c.scale, `${n}@${band} bottom`).toBeGreaterThanOrEqual(band - 0.001);
      }
    }
  });

  it("is centred on the room", () => {
    const c = bowlCrop(80, W, 710);
    expect(c.left + (SCENE_W * c.scale) / 2).toBeCloseTo(W / 2, 3);
  });

  it("comes in closer on a small room than a full one", () => {
    const scales = [12, 80, 252].map((n) => bowlCrop(n, W, 710).scale);
    expect(scales[0]).toBeGreaterThanOrEqual(scales[1]);
    expect(scales[1]).toBeGreaterThan(scales[2]);
  });

  it("starts the crowd at the band's top: the highest head is in its first tenth", () => {
    for (const n of [80, 140, 252, 600]) {
      let highest = Infinity;
      for (let i = 0; i < n; i++) highest = Math.min(highest, headInBand(n, i, W, 710)!.y);
      expect(highest, `${n} people`).toBeGreaterThan(0);
      expect(highest, `${n} people`).toBeLessThan(71);
    }
  });

  it("puts the first people to arrive in the picture, low enough for a chat line over them", () => {
    for (const band of BANDS) {
      for (const n of [2, 12, 30, 80, 252]) {
        for (const nth of [0, 1]) {
          const head = headInBand(n, nth, W, band)!;
          expect(head.x, `${n}@${band} x`).toBeGreaterThan(60);
          expect(head.x, `${n}@${band} x`).toBeLessThan(W - 60);
          /* 260 clear of the apps' tabs, and 45 for the line itself. */
          expect(head.y, `${n}@${band} y`).toBeGreaterThanOrEqual(305);
          expect(head.y, `${n}@${band} y`).toBeLessThan(band);
        }
      }
    }
  });

  it("knows nobody past the last arrival", () => {
    expect(headInBand(5, 5, W, 710)).toBeNull();
    expect(headInBand(0, 0, W, 710)).toBeNull();
    expect(headInBand(5, -1, W, 710)).toBeNull();
  });
});
