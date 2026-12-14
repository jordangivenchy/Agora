import { describe, it, expect } from "vitest";
import {
  MIC_POS,
  PATH_HALF_WIDTH,
  PORTAL_Z,
  RENDER_CAP,
  SLOT_MARK_R,
  VISIBLE_SLOTS,
  overflowCount,
  renderedCount,
  slotMarks,
  slotPosition,
} from "./queueLayout";
import { STONE } from "./sceneTokens";

describe("speaker queue layout", () => {
  it("keeps every slot on the center aisle axis", () => {
    for (let i = 0; i < RENDER_CAP; i++) expect(slotPosition(i).x).toBe(0);
  });

  it("moves monotonically toward the mic as the index drops", () => {
    for (let i = 1; i < RENDER_CAP; i++) {
      expect(slotPosition(i - 1).z).toBeGreaterThan(slotPosition(i).z);
    }
    // Slot #1 is behind the mic, not on top of it.
    expect(slotPosition(0).z).toBeLessThan(MIC_POS.z);
  });

  it("puts the first slots on the open floor and the rest in the tunnel", () => {
    for (let i = 0; i < VISIBLE_SLOTS; i++) {
      const s = slotPosition(i);
      expect(s.tunnel).toBe(false);
      expect(s.y).toBe(0);
    }
    for (let i = VISIBLE_SLOTS; i < RENDER_CAP; i++) {
      const s = slotPosition(i);
      expect(s.tunnel).toBe(true);
      expect(s.y).toBeLessThan(0); // below grade
      expect(s.z).toBeLessThan(PORTAL_Z + 1); // at/past the portal
    }
  });

  it("ramps down into the tunnel without exceeding the floor depth", () => {
    let prevY = 0;
    for (let i = VISIBLE_SLOTS; i < RENDER_CAP; i++) {
      const { y } = slotPosition(i);
      expect(y).toBeLessThanOrEqual(prevY);
      expect(y).toBeGreaterThanOrEqual(-0.85);
      prevY = y;
    }
  });

  it("caps rendering and reports overflow", () => {
    expect(renderedCount(3)).toBe(3);
    expect(renderedCount(50)).toBe(RENDER_CAP);
    expect(overflowCount(3)).toBe(0);
    expect(overflowCount(50)).toBe(50 - RENDER_CAP);
  });
});

/* The path the line stands on: drawn into the marble where it crosses
   the tablet, laid on the ground between the tablet and the portal
   (AgoraScene3D: drawMicWay, buildQueuePath). */
describe("the way to the mic", () => {
  /* How far the marble's slabs reach from the mic spot. */
  const slabs = STONE.radius * STONE.slabShare;
  const marks = slotMarks(slabs);
  const ring = STONE.micRing * slabs;

  it("marks every open-floor place in line, nearest the mic first", () => {
    expect(marks.map((m) => m.index)).toEqual(Array.from({ length: VISIBLE_SLOTS }, (_, i) => i));
    for (let i = 1; i < marks.length; i++) expect(marks[i].fromMic).toBeGreaterThan(marks[i - 1].fromMic);
  });

  it("puts each mark exactly under the place it marks", () => {
    for (const m of marks) {
      const slot = slotPosition(m.index);
      expect(slot.x).toBe(0); // the path's centre line
      expect(MIC_POS.z - m.fromMic).toBeCloseTo(slot.z, 10);
    }
  });

  it("keeps a mark drawn on the marble wholly on its slabs", () => {
    const onMarble = marks.filter((m) => m.onTablet);
    expect(onMarble.length).toBeGreaterThan(0);
    for (const m of onMarble) expect(m.fromMic + SLOT_MARK_R).toBeLessThanOrEqual(slabs);
  });

  it("gives every place that stands on the marble its mark there", () => {
    /* A place whose feet are on the tablet must not lose its mark to the
       edge (the fourth stands 0.3 from the rim). */
    for (const m of marks) {
      if (m.fromMic < STONE.radius) expect(m.onTablet).toBe(true);
    }
  });

  it("lays the rest on the ground stretch: past the tablet's step, short of the portal", () => {
    const onGround = marks.filter((m) => !m.onTablet);
    expect(onGround.length).toBeGreaterThan(0);
    for (const m of onGround) {
      expect(m.fromMic - SLOT_MARK_R).toBeGreaterThan(STONE.stepRadius);
      expect(MIC_POS.z - m.fromMic - SLOT_MARK_R).toBeGreaterThan(PORTAL_Z);
    }
  });

  it("never splits a mark across the marble's edge", () => {
    for (const m of marks) {
      const inside = m.fromMic + SLOT_MARK_R <= slabs;
      const outside = m.fromMic - SLOT_MARK_R >= STONE.stepRadius;
      expect(inside || outside).toBe(true);
    }
  });

  it("ends at the ring around the mic spot, with the first place in line outside it", () => {
    expect(ring).toBeGreaterThan(0.5); // room to stand in
    expect(marks[0].fromMic - SLOT_MARK_R).toBeGreaterThan(ring);
  });

  it("is wider than a mark, with worn stone left on both sides", () => {
    expect(PATH_HALF_WIDTH).toBeGreaterThan(SLOT_MARK_R * 1.5);
  });

  it("stands the mic on the marble's surface", () => {
    expect(MIC_POS.y).toBe(STONE.topY);
  });
});
