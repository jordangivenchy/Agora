/* The room's small motions, as arithmetic: how the mic spot warms, how
   someone in the line steps to their next place, and who has just sat
   down. No three.js and no clock in here, so each can be tested with
   numbers; AgoraScene3D draws what these say. */

import { ARRIVAL, MIC_FOCUS, QUEUE_WALK } from "./sceneTokens";

/** How lit the mic spot wants to be, 0 to 1: all the way while the
    person holding the mic is talking, faintly while they hold it in
    silence, not at all when nobody has it. */
export function micFocusWanted(mic: { occupied: boolean; live: boolean }): number {
  if (mic.live) return 1;
  return mic.occupied ? MIC_FOCUS.held : 0;
}

/** One frame of the mic spot's light on its way to what it wants: up
    fast, down slowly, and the same over a long frame as over the short
    ones that would have made it up. */
export function easeMicFocus(now: number, wanted: number, dt: number): number {
  if (!(dt > 0)) return now;
  const rate = wanted > now ? MIC_FOCUS.warm : MIC_FOCUS.cool;
  const next = wanted + (now - wanted) * Math.exp(-rate * dt);
  return Math.abs(next - wanted) < 0.002 ? wanted : next;
}

export interface Walk {
  /** How far along the floor this frame's step carries them. */
  step: number;
  /** How far the figure is lifted off the floor, and rocked, mid-step. */
  lift: number;
  rock: number;
}

/** One frame of someone in the line walking to their place: `left` is
    how far they still have to go, `walked` how far they have come since
    they last stood still. They keep a pace, shorten the last step so
    they land on the mark, and stand level once there. */
export function walkFrame(left: number, walked: number, dt: number): Walk {
  if (!(left > 1e-3) || !(dt > 0)) return { step: Math.max(0, left), lift: 0, rock: 0 };
  const step = Math.min(left, QUEUE_WALK.speed * dt);
  const phase = ((walked + step) / QUEUE_WALK.stride) * Math.PI;
  /* The last part of the way the steps die down, so they do not stop
     mid-air. */
  const settle = Math.min(1, (left - step) / (QUEUE_WALK.stride * 0.6));
  if (settle <= 0) return { step, lift: 0, rock: 0 };
  return {
    step,
    lift: Math.abs(Math.sin(phase)) * QUEUE_WALK.lift * settle,
    rock: Math.sin(phase) * QUEUE_WALK.rock * settle,
  };
}

/** More than this many at once, when they are most of the crowd, is the
    room loading (or a recording jumping to another moment), not people
    walking in. */
export const ARRIVE_TOGETHER = 12;

/** Who has just sat down: the seats now taken by someone who was not in
    the bowl the last time it was drawn. `who` is a member's id, or for a
    listener with no account the order they arrived in. Nobody, the first
    time the bowl is drawn (a room you walk into is already full), and
    nobody when most of the crowd turns up in one go. */
export function arrivals(
  occupancy: Map<number, { id: string } | number>,
  before: { ids: ReadonlySet<string>; nameless: number } | null
): Set<number> {
  const fresh = new Set<number>();
  if (!before) return fresh;
  occupancy.forEach((who, seat) => {
    const here = typeof who === "number" ? who < before.nameless : before.ids.has(who.id);
    if (!here) fresh.add(seat);
  });
  if (fresh.size > ARRIVE_TOGETHER && fresh.size * 2 > occupancy.size) return new Set();
  return fresh;
}

/** How far in an arrival is, 0 to 1, eased: quick at first, settling. */
export function arrivalAt(sinceMs: number): number {
  const k = Math.max(0, Math.min(1, sinceMs / ARRIVAL.ms));
  return 1 - Math.pow(1 - k, 3);
}

/** An arriving figure's size against full, and how lit, at `k` of the way in. */
export function arrivalLook(k: number): { size: number; lit: number } {
  return { size: ARRIVAL.from + (1 - ARRIVAL.from) * k, lit: ARRIVAL.dim + (1 - ARRIVAL.dim) * k };
}
