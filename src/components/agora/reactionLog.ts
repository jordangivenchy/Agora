/* What the page LiveKit films for a recording notes of the emoji people
   send, to be kept with the recording (useRecorderReactions sends it on;
   the room cam beside the recording plays it back, each emoji from its
   sender's seat: roomCamPlan `CamReaction`).

   A reaction lives on the call's data channel and nowhere else, so
   until 2026-12-10 the only trace of one in a recording was the emoji
   filmed rising along the bottom of the picture. Jordan: "the emojis
   aren't coming from the chat. They're just kind of bubbling up from
   the bottom."

   Bounded for a room of thousands: one sender's taps on one emoji
   within a second are one entry, a second holds so many entries and no
   more (the cam could not draw more), and what has not been sent on is
   capped, oldest dropped first. */

import { MAX_PER_PACKET } from "./crowdTalk";

/** One entry: who (their id in the call), which emoji, how many taps,
    and when on this page's clock (epoch ms). */
export interface LoggedReaction { id: string; e: string; n: number; t: number }

/** Entries noted in one second, at most. */
export const LOG_PER_SECOND = 20;
/** Entries held between two reports, at most: two minutes of the above. */
export const LOG_HELD = 2400;
/** An id in the call: an account's, or a guest's. Not the stand-in the
    call makes up for a packet with no sender (`name:…`). */
const SENDER = /^[A-Za-z0-9_-]{1,64}$/;
export function isSender(id: unknown): id is string {
  return typeof id === "string" && SENDER.test(id);
}

export class ReactionLog {
  private rows: LoggedReaction[] = [];
  private second = -1;
  private inSecond = new Map<string, LoggedReaction>();

  add(id: string, emoji: string, n: number, now: number): void {
    if (!isSender(id) || !emoji) return;
    const taps = Math.max(1, Math.min(MAX_PER_PACKET, Math.floor(n) || 1));
    const second = Math.floor(now / 1000);
    if (second !== this.second) {
      this.second = second;
      this.inSecond.clear();
    }
    const key = `${id}|${emoji}`;
    const had = this.inSecond.get(key);
    if (had) {
      had.n = Math.min(MAX_PER_PACKET, had.n + taps);
      return;
    }
    if (this.inSecond.size >= LOG_PER_SECOND) return;
    const row = { id, e: emoji, n: taps, t: now };
    this.inSecond.set(key, row);
    this.rows.push(row);
    if (this.rows.length > LOG_HELD) this.rows.splice(0, this.rows.length - LOG_HELD);
  }

  /** Everything noted so far, handed over: the log starts again. */
  take(): LoggedReaction[] {
    const out = this.rows;
    this.rows = [];
    this.inSecond.clear();
    this.second = -1;
    return out;
  }

  /** A report that did not arrive: back in front of what came since. */
  restore(batch: readonly LoggedReaction[]): void {
    this.rows = [...batch, ...this.rows].slice(-LOG_HELD);
  }
}
