import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { MIN_SEAT_SCALE, REST_LAYOUT, ROW_STEP, SEAT_DEPTH, VANTAGE, closeUpFor, fillOrder, generateSeats, layoutFor, lensFor, seatCount } from "./AgoraScene3D";
import { MIC_POS } from "./queueLayout";
import { RIM, RIM_ANGLES } from "./sceneTokens";

/* The bowl's stone never changes; how many sit on it does. */
describe("the bowl's seats", () => {
  const base = generateSeats();

  it("holds about two hundred and fifty at rest, one row a step, more at the back", () => {
    expect(base.length).toBeGreaterThan(240);
    expect(base.length).toBeLessThan(260);
    expect(seatCount(REST_LAYOUT)).toBe(base.length);
    const perRow = Array.from({ length: 8 }, (_, r) => base.filter((s) => s.row === r).length);
    for (let r = 1; r < perRow.length; r++) expect(perRow[r]).toBeGreaterThan(perRow[r - 1]);
    expect(base.every((s) => s.scale === 1 && s.sub === 0)).toBe(true);
  });

  it("stays full size until the bowl is full, then tightens — all rows alike", () => {
    expect(layoutFor(1)).toEqual(REST_LAYOUT);
    expect(layoutFor(base.length)).toEqual(REST_LAYOUT);
    const next = layoutFor(base.length + 1);
    expect(next.scale).toBeLessThan(1);
    expect(next.scale).toBeGreaterThan(0.95);
    const seats = generateSeats(next);
    expect(seats.length).toBeGreaterThanOrEqual(base.length + 1);
    expect(new Set(seats.map((s) => s.scale)).size).toBe(1);
  });

  it("every arrival draws the bowl a hair closer — the chairs never jump", () => {
    let last = 1;
    for (let count = base.length; count <= base.length * 12; count += 7) {
      const layout = layoutFor(count);
      expect(layout.scale).toBeLessThanOrEqual(last + 1e-6);
      expect(last - layout.scale).toBeLessThan(0.05);
      expect(layout.spacing).toBeGreaterThanOrEqual(layout.scale - 1e-9); // chairs never overlap
      last = layout.scale;
    }
  });

  it("puts more rows on every step as the chairs shrink, and every row fits its step", () => {
    let rows = 1;
    for (const count of [300, 600, 1000, 2000, 5000, 9000]) {
      const layout = layoutFor(count);
      const seats = generateSeats(layout);
      expect(seats.length).toBeGreaterThanOrEqual(count);
      expect(layout.subRows).toBeGreaterThanOrEqual(rows);
      rows = layout.subRows;
      for (let row = 0; row < 8; row++) {
        expect(new Set(seats.filter((s) => s.row === row).map((s) => s.sub)).size).toBe(layout.subRows);
      }
      expect(layout.subRows * SEAT_DEPTH * layout.scale).toBeLessThanOrEqual(ROW_STEP + 1e-9);
    }
    expect(layoutFor(2000).subRows).toBeGreaterThanOrEqual(3);
    expect(rows).toBeGreaterThanOrEqual(6);
  });

  it("keeps the chairs as large as it can: a new row before smaller chairs", () => {
    let two = base.length;
    while (layoutFor(two).subRows < 2) two++;
    // Where a second row first fits, the chairs are still nearly full size.
    expect(layoutFor(two).scale).toBeGreaterThan(0.85);
    expect(layoutFor(two - 1).subRows).toBe(1);
  });

  it("seats everyone it says it can, down to a fifth, then stops", () => {
    expect(layoutFor(100000).scale).toBe(MIN_SEAT_SCALE);
    const most = seatCount(layoutFor(100000));
    expect(most).toBeGreaterThan(base.length * 30);
    expect(most).toBeLessThan(base.length * 60);
    expect(generateSeats(layoutFor(10000)).length).toBeGreaterThanOrEqual(10000);
  });

  it("stays symmetrical at every size: each row mirrors about the centre, evenly spaced", () => {
    for (const count of [1, 300, 700, 2000, 6000, 100000]) {
      const seats = generateSeats(layoutFor(count));
      for (let row = 0; row < 8; row++) {
        const subs = new Set(seats.filter((s) => s.row === row).map((s) => s.sub));
        for (const sub of subs) {
          const angles = seats.filter((s) => s.row === row && s.sub === sub).map((s) => s.angle).sort((a, b) => a - b);
          // Mirror: the chairs read the same from either end of the arc.
          const n = angles.length;
          for (let i = 0; i < n; i++) expect(Math.abs(angles[i] - (Math.PI - angles[n - 1 - i]))).toBeLessThan(1e-6);
          // Even: the front rows are two blocks split by the aisle, so one
          // side's chairs are one block — every gap in it the same, however
          // many chairs it holds.
          if (row < 2) {
            const side = angles.filter((a) => a < Math.PI / 2);
            const gaps = side.slice(1).map((a, i) => a - side[i]);
            for (const g of gaps) expect(Math.abs(g - gaps[0])).toBeLessThan(1e-6);
          }
        }
      }
    }
  });

  it("slots each new row into the gaps of the one in front", () => {
    const seats = generateSeats(layoutFor(3000));
    const front = seats.filter((s) => s.row === 0 && s.sub === 0 && s.side === "con").map((s) => s.angle).sort((a, b) => a - b);
    const behind = seats.filter((s) => s.row === 0 && s.sub === 1 && s.side === "con").map((s) => s.angle).sort((a, b) => a - b);
    expect(behind.length).toBe(front.length - 1);
    behind.forEach((a, i) => expect(Math.abs(a - (front[i] + front[i + 1]) / 2)).toBeLessThan(1e-6));
    // And each row sits deeper into the step than the one before it.
    const radii = [0, 1, 2].map((sub) => seats.find((s) => s.row === 0 && s.sub === sub)!.radius);
    expect(radii[1]).toBeGreaterThan(radii[0]);
    expect(radii[2]).toBeGreaterThan(radii[1]);
  });

  it("fills front and centre first, and the same way every time", () => {
    const order = fillOrder(base);
    const first = base[order[0]];
    expect(first.row).toBe(0);
    expect(first.center).toBe(Math.min(...base.filter((s) => s.row === 0).map((s) => s.center)));
    const rows = order.map((i) => base[i].row);
    for (let i = 1; i < rows.length; i++) expect(rows[i]).toBeGreaterThanOrEqual(rows[i - 1]);
    expect(fillOrder(base)).toEqual(order);
  });
});

describe("how far in the room cam's vantage comes", () => {
  it("shows the whole bowl when nobody is in", () => {
    expect(closeUpFor(null)).toBe(0);
  });

  it("is all the way in while the first two rows hold everyone", () => {
    expect(closeUpFor(0)).toBe(1);
    expect(closeUpFor(1)).toBe(1);
  });

  it("backs out a quarter for each row after, to the whole bowl", () => {
    expect(closeUpFor(2)).toBe(0.75);
    expect(closeUpFor(3)).toBe(0.5);
    expect(closeUpFor(4)).toBe(0.25);
    expect(closeUpFor(5)).toBe(0);
    expect(closeUpFor(7)).toBe(0);
  });

  it("is all the way in for as many as the front rows seat", () => {
    const seats = generateSeats(REST_LAYOUT);
    const order = fillOrder(seats);
    const furthest = (n: number) => Math.max(...order.slice(0, n).map((i) => seats[i].row));
    expect(closeUpFor(furthest(1))).toBe(1);
    expect(closeUpFor(furthest(12))).toBe(1);
    expect(closeUpFor(furthest(seats.length))).toBe(0);
  });
});

/* Where the camera stands. The numbers were tuned by eye; these hold
   what the eye was after, so a later nudge that loses it shows up here. */
describe("where the audience's camera stands", () => {
  type V = { pos: readonly [number, number, number]; look: readonly [number, number, number] };
  const WIDE = [16 / 10, 16 / 9];
  const shot = (v: V, aspect: number) => {
    const cam = new THREE.PerspectiveCamera(lensFor(aspect), aspect, 0.1, 300);
    cam.position.set(...v.pos);
    cam.lookAt(...v.look);
    cam.updateMatrixWorld();
    return cam;
  };
  /* A seated figure's head and feet, as the scene places them. */
  const head = (s: { x: number; y: number; z: number; scale: number }) => new THREE.Vector3(s.x, s.y + 1.72 * s.scale, s.z);
  const feet = (s: { x: number; y: number; z: number; scale: number }) => new THREE.Vector3(s.x, s.y + 0.32 * s.scale, s.z);
  const seen = (cam: THREE.Camera, p: THREE.Vector3) => {
    const v = p.clone().project(cam);
    return Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1 && v.z > -1 && v.z < 1;
  };
  const seated = (count: number) => {
    const seats = generateSeats(layoutFor(count));
    return fillOrder(seats).slice(0, count).map((i) => seats[i]);
  };
  const mic = new THREE.Vector3(MIC_POS.x, MIC_POS.y, MIC_POS.z);
  /* A lantern's flame on the top of the back wall (RIM). */
  const WALL_TOP = 0.5 + 8 * 0.55 + 0.8;
  const flame = (deg: number) => {
    const a = (deg * Math.PI) / 180;
    const r = 28.4 + 0.45;
    return new THREE.Vector3(r * Math.cos(a), WALL_TOP + 0.66 * RIM.size, -r * Math.sin(a));
  };

  describe("in the room: the whole amphitheater, from above", () => {
    it("has every seat in the picture, empty or full, however many are in", () => {
      for (const aspect of WIDE) {
        const cam = shot(VANTAGE.audience, aspect);
        expect(generateSeats().every((s) => seen(cam, head(s)))).toBe(true);
        for (const count of [1, 40, 120, seatCount(REST_LAYOUT), 1000]) {
          expect(seated(count).every((s) => seen(cam, head(s)))).toBe(true);
        }
      }
    });

    it("has the lanterns on the top wall in it: the ones at the middle of the back, and all of them on a wide screen", () => {
      for (const aspect of WIDE) {
        const cam = shot(VANTAGE.audience, aspect);
        expect(seen(cam, flame(90))).toBe(true);
        expect(seen(cam, flame(RIM_ANGLES[5]))).toBe(true);
      }
      const wide = shot(VANTAGE.audience, 16 / 9);
      expect(RIM_ANGLES.every((deg) => seen(wide, flame(deg)))).toBe(true);
    });

    it("looks down into the bowl: from well above the top row, more down than across", () => {
      const [, y, z] = VANTAGE.audience.pos;
      const [, ly, lz] = VANTAGE.audience.look;
      expect(y).toBeGreaterThan(30);
      expect(y - ly).toBeGreaterThan(z - lz);
    });

    it("keeps the mic spot in the lower half, clear of the buttons at the foot", () => {
      for (const aspect of WIDE) {
        const y = mic.clone().project(shot(VANTAGE.audience, aspect)).y;
        expect(y).toBeLessThan(-0.2);
        expect(y).toBeGreaterThan(-0.6);
      }
    });

    it("comes lower and nearer for the room cam's close look, with both front rows and the mic spot in it", () => {
      expect(VANTAGE.close.pos[1]).toBeLessThan(VANTAGE.audience.pos[1]);
      expect(VANTAGE.close.pos[2]).toBeLessThan(VANTAGE.audience.pos[2]);
      const front = generateSeats().filter((s) => s.row <= 1);
      expect(closeUpFor(1)).toBe(1); // these are the rows it comes all the way in for
      const cam = shot(VANTAGE.close, 16 / 10); // the room cam's shape
      expect(front.every((s) => seen(cam, head(s)))).toBe(true);
      expect(seen(cam, mic)).toBe(true);
      const far = shot(VANTAGE.audience, 16 / 10);
      const tall = (c: THREE.Camera, s: (typeof front)[number]) => Math.abs(head(s).project(c).y - feet(s).project(c).y);
      for (const s of front) expect(tall(cam, s)).toBeGreaterThan(tall(far, s));
    });
  });

  /* The band of an upright clip is the one place that still looks from
     across the floor (VANTAGE.floor): a strip that wants the people. */
  describe("in an upright clip's band: from across the floor", () => {
    it("has everyone in the picture while the first three rows and the middle of the fourth hold them", () => {
      for (const aspect of WIDE) {
        const cam = shot(VANTAGE.floor, aspect);
        for (const count of [1, 12, 40, 61, 86]) {
          expect(seated(count).every((s) => seen(cam, head(s)))).toBe(true);
        }
      }
    });

    it("loses only the ends of the rows after that: 19 in 20 at 120, 4 in 5 of a full bowl and of a packed one", () => {
      const share = (cam: THREE.Camera, count: number) => {
        const people = seated(count);
        return people.filter((s) => seen(cam, head(s))).length / people.length;
      };
      for (const aspect of WIDE) {
        const cam = shot(VANTAGE.floor, aspect);
        expect(share(cam, 120)).toBeGreaterThanOrEqual(0.95);
        expect(share(cam, seatCount(REST_LAYOUT))).toBeGreaterThan(0.8);
        expect(share(cam, 1000)).toBeGreaterThan(0.8);
        // and the ones it loses are off the sides, never the top or the foot
        for (const s of seated(seatCount(REST_LAYOUT))) expect(Math.abs(head(s).project(cam).y)).toBeLessThan(1);
      }
    });

    it("shows people far taller than the room's view does: every one of a hundred by 1.7 times or more", () => {
      const tall = (cam: THREE.Camera, s: { x: number; y: number; z: number; scale: number }) =>
        Math.abs(head(s).project(cam).y - feet(s).project(cam).y);
      for (const aspect of WIDE) {
        const low = shot(VANTAGE.floor, aspect);
        const high = shot(VANTAGE.audience, aspect);
        const gains = seated(100).map((s) => tall(low, s) / tall(high, s));
        expect(Math.min(...gains)).toBeGreaterThan(1.7);
      }
    });

    it("has both front rows in its close look, end to end, with the mic spot", () => {
      const front = generateSeats().filter((s) => s.row <= 1);
      const cam = shot(VANTAGE.floorClose, 16 / 10);
      expect(front.every((s) => seen(cam, head(s)))).toBe(true);
      expect(seen(cam, mic)).toBe(true);
      expect(VANTAGE.floorClose.pos[1]).toBeLessThan(VANTAGE.floor.pos[1]);
    });
  });
});
