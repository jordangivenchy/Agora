import { describe, it, expect } from "vitest";
import { ARRIVE_TOGETHER, arrivalAt, arrivalLook, arrivals, easeMicFocus, micFocusWanted, walkFrame } from "./sceneMotion";
import { ARRIVAL, MIC_FOCUS, QUEUE_WALK } from "./sceneTokens";
import { slotPosition } from "./queueLayout";

describe("the mic spot's light", () => {
  it("is all the way up while the person at the mic talks, faint while they hold it in silence, out when nobody has it", () => {
    expect(micFocusWanted({ occupied: true, live: true })).toBe(1);
    expect(micFocusWanted({ occupied: true, live: false })).toBe(MIC_FOCUS.held);
    expect(micFocusWanted({ occupied: false, live: false })).toBe(0);
    expect(MIC_FOCUS.held).toBeGreaterThan(0);
    expect(MIC_FOCUS.held).toBeLessThan(0.5);
  });

  it("comes up within a quarter of a second of the first word", () => {
    let lit = 0;
    for (let i = 0; i < 15; i++) lit = easeMicFocus(lit, 1, 1 / 60); // a quarter second of frames
    expect(lit).toBeGreaterThan(0.8);
  });

  it("does not go out in the gap between two sentences, and does once they have stopped", () => {
    let lit = 1;
    for (let i = 0; i < 18; i++) lit = easeMicFocus(lit, MIC_FOCUS.held, 1 / 60); // 0.3 s of quiet
    expect(lit).toBeGreaterThan(0.6);
    for (let i = 0; i < 180; i++) lit = easeMicFocus(lit, MIC_FOCUS.held, 1 / 60); // three more seconds
    expect(lit).toBe(MIC_FOCUS.held);
    for (let i = 0; i < 300; i++) lit = easeMicFocus(lit, 0, 1 / 60);
    expect(lit).toBe(0);
  });

  it("lands in the same place at 4 frames a second as at 60, and never overshoots", () => {
    let fast = 0;
    for (let i = 0; i < 60; i++) fast = easeMicFocus(fast, 1, 1 / 60);
    let slow = 0;
    for (let i = 0; i < 4; i++) slow = easeMicFocus(slow, 1, 1 / 4);
    expect(slow).toBeCloseTo(fast, 2);
    expect(easeMicFocus(0, 1, 30)).toBeLessThanOrEqual(1);
    expect(easeMicFocus(0.4, 0.4, 0.016)).toBe(0.4);
    expect(easeMicFocus(0.4, 1, 0)).toBe(0.4); // no time, no change
  });

  it("warms the pool by a share, not a flood", () => {
    expect(MIC_FOCUS.lift).toBeGreaterThan(0.1);
    expect(MIC_FOCUS.lift).toBeLessThanOrEqual(0.4);
  });
});

describe("the line stepping forward", () => {
  const place = Math.abs(slotPosition(1).z - slotPosition(0).z); // one place up the line

  const walkTo = (distance: number, fps: number) => {
    let left = distance;
    let walked = 0;
    let frames = 0;
    let highest = 0;
    let steps = 0;
    let wasUp = false;
    while (left > 1e-3 && frames < 10_000) {
      const w = walkFrame(left, walked, 1 / fps);
      left -= w.step;
      walked += w.step;
      frames++;
      highest = Math.max(highest, w.lift);
      const up = w.lift > QUEUE_WALK.lift * 0.5;
      if (up && !wasUp) steps++;
      wasUp = up;
    }
    return { seconds: frames / fps, highest, steps, left };
  };

  it("takes a place in under a second, at a walk and not a jump", () => {
    const w = walkTo(place, 60);
    expect(w.seconds).toBeGreaterThan(0.5);
    expect(w.seconds).toBeLessThan(1);
  });

  it("takes two or three steps to do it, each lifting the figure a little", () => {
    const w = walkTo(place, 60);
    expect(w.steps).toBeGreaterThanOrEqual(2);
    expect(w.steps).toBeLessThanOrEqual(3);
    expect(w.highest).toBeGreaterThan(QUEUE_WALK.lift * 0.8);
    expect(w.highest).toBeLessThanOrEqual(QUEUE_WALK.lift);
  });

  it("lands on the mark, level and upright, and stays there", () => {
    const w = walkTo(place, 60);
    expect(w.left).toBeLessThanOrEqual(1e-3);
    expect(walkFrame(0, 0, 1 / 60)).toEqual({ step: 0, lift: 0, rock: 0 });
    // the last frame of the way: down, or all but
    const last = walkFrame(0.004, place - 0.004, 1 / 60);
    expect(last.step).toBeCloseTo(0.004, 6);
    expect(last.lift).toBe(0);
    expect(last.rock).toBe(0);
  });

  it("never steps past the mark, however long the frame", () => {
    expect(walkFrame(0.3, 0, 5).step).toBeCloseTo(0.3, 9);
    expect(walkTo(place, 4).left).toBeLessThanOrEqual(1e-3);
    expect(walkTo(place, 4).seconds).toBeLessThanOrEqual(1);
  });

  it("walks the whole line up as fast as one place: everyone moves at once", () => {
    expect(walkTo(place, 30).seconds).toBeCloseTo(walkTo(place, 60).seconds, 1);
  });
});

describe("who has just sat down", () => {
  const seats = (members: string[], nameless = 0) => {
    const m = new Map<number, { id: string } | number>();
    members.forEach((id, i) => m.set(i, { id }));
    for (let i = 0; i < nameless; i++) m.set(members.length + i, i);
    return m;
  };
  const was = (ids: string[], nameless = 0) => ({ ids: new Set(ids), nameless });

  it("is nobody the first time the bowl is drawn", () => {
    expect(arrivals(seats(["a", "b", "c"]), null).size).toBe(0);
  });

  it("is the one who walked in, and not the people already there", () => {
    const fresh = arrivals(seats(["a", "b", "c"]), was(["a", "b"]));
    expect([...fresh]).toEqual([2]);
  });

  it("is the first person into an empty room", () => {
    expect([...arrivals(seats(["a"]), was([]))]).toEqual([0]);
  });

  it("counts a listener with no account by the order they came in", () => {
    const fresh = arrivals(seats(["a"], 3), was(["a"], 2));
    expect([...fresh]).toEqual([3]); // the third nameless figure: seat 1 + 2
  });

  it("is nobody when someone leaves and the rest move up a seat", () => {
    expect(arrivals(seats(["a", "c"]), was(["a", "b", "c"])).size).toBe(0);
  });

  it("is nobody when most of the crowd turns up at once: the room loading, not people walking in", () => {
    const many = Array.from({ length: 40 }, (_, i) => `p${i}`);
    expect(arrivals(seats(many), was([])).size).toBe(0);
    expect(arrivals(seats(many), was(many.slice(0, 5))).size).toBe(0);
    // a busy minute in a big room is still arrivals
    const big = Array.from({ length: 200 }, (_, i) => `p${i}`);
    expect(arrivals(seats(big), was(big.slice(0, 170))).size).toBe(30);
    // and a handful into a small room is too
    const few = many.slice(0, ARRIVE_TOGETHER);
    expect(arrivals(seats(few), was([])).size).toBe(ARRIVE_TOGETHER);
  });
});

describe("a figure rising into its seat", () => {
  it("starts small and dark, and ends at its own size and colour", () => {
    expect(arrivalLook(0)).toEqual({ size: ARRIVAL.from, lit: ARRIVAL.dim });
    expect(arrivalLook(1)).toEqual({ size: 1, lit: 1 });
    expect(ARRIVAL.from).toBeGreaterThan(0.3); // never a speck
  });

  it("takes about two thirds of a second, most of it early", () => {
    expect(arrivalAt(0)).toBe(0);
    expect(arrivalAt(ARRIVAL.ms)).toBe(1);
    expect(arrivalAt(ARRIVAL.ms * 5)).toBe(1);
    expect(arrivalAt(-50)).toBe(0);
    expect(arrivalAt(ARRIVAL.ms / 2)).toBeGreaterThan(0.8);
    expect(ARRIVAL.ms).toBeGreaterThanOrEqual(400);
    expect(ARRIVAL.ms).toBeLessThanOrEqual(900);
  });

  it("only ever grows and brightens", () => {
    let last = arrivalLook(arrivalAt(0));
    for (let ms = 10; ms <= ARRIVAL.ms; ms += 10) {
      const now = arrivalLook(arrivalAt(ms));
      expect(now.size).toBeGreaterThanOrEqual(last.size);
      expect(now.lit).toBeGreaterThanOrEqual(last.lit);
      last = now;
    }
  });
});
