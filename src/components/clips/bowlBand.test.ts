import { describe, expect, it } from "vitest";
import { headInBand } from "./bowlBand";

const W = 1080;
const BANDS = [710, 940]; // a grid of speakers below, and the three-person layout
/* A chat line needs this much above its writer's head: 260 clear of the
   apps' tabs at the top of the frame, and 45 for the line itself. */
const LINE_ROOM = 305;

describe("the amphitheater in an upright clip's band", () => {
  it("has everyone in it, however many are in: nobody is off the band's sides, top or foot", () => {
    for (const band of BANDS) {
      for (const n of [1, 5, 12, 30, 80, 140, 252, 600, 2000]) {
        for (let i = 0; i < n; i++) {
          const head = headInBand(n, i, W, band);
          if (!head) break; // past the last seat: the rest stand behind the wall
          expect(head.x, `${n}@${band} x`).toBeGreaterThan(0);
          expect(head.x, `${n}@${band} x`).toBeLessThan(W);
          expect(head.y, `${n}@${band} y`).toBeGreaterThan(0);
          expect(head.y, `${n}@${band} y`).toBeLessThan(band);
        }
      }
    }
  });

  it("is the whole bowl, not a close look: a full room's rows run from the band's upper third to past its middle", () => {
    for (const band of BANDS) {
      const ys: number[] = [];
      for (let i = 0; i < 252; i++) ys.push(headInBand(252, i, W, band)!.y);
      expect(Math.min(...ys), `@${band}`).toBeLessThan(band * 0.34);
      expect(Math.max(...ys), `@${band}`).toBeGreaterThan(band * 0.5);
    }
  });

  it("spans the band's width: a full room reaches within a twentieth of each side", () => {
    for (const band of BANDS) {
      const xs: number[] = [];
      for (let i = 0; i < 252; i++) xs.push(headInBand(252, i, W, band)!.x);
      expect(Math.min(...xs), `@${band}`).toBeLessThan(W * 0.05);
      expect(Math.max(...xs), `@${band}`).toBeGreaterThan(W * 0.95);
    }
  });

  it("is centred on the room: the first two to arrive sit either side of the middle", () => {
    for (const band of BANDS) {
      const a = headInBand(12, 0, W, band)!;
      const b = headInBand(12, 1, W, band)!;
      expect((a.x + b.x) / 2, `@${band}`).toBeCloseTo(W / 2, 0);
      expect(a.y, `@${band}`).toBeCloseTo(b.y, 0);
    }
  });

  it("leaves room for a chat line over most of a small room, and over some of any room", () => {
    const roomy = (n: number, band: number) => {
      let count = 0;
      for (let i = 0; i < n; i++) {
        const head = headInBand(n, i, W, band)!;
        if (head.y >= LINE_ROOM && head.x >= 30 && head.x <= W - 30) count++;
      }
      return count;
    };
    for (const band of BANDS) {
      expect(roomy(12, band), `12@${band}`).toBeGreaterThanOrEqual(8);
      expect(roomy(40, band), `40@${band}`).toBeGreaterThanOrEqual(20);
      expect(roomy(252, band), `252@${band}`).toBeGreaterThanOrEqual(40);
    }
  });

  it("knows nobody past the last arrival", () => {
    expect(headInBand(5, 5, W, 710)).toBeNull();
    expect(headInBand(0, 0, W, 710)).toBeNull();
    expect(headInBand(5, -1, W, 710)).toBeNull();
  });
});
