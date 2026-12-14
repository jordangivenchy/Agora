/* The roundtable's camera: which shot is on screen.

   A handful of people sit around a table and the picture goes to
   whoever is talking. What keeps that honest is that nobody chooses the
   shot: it follows who is really making sound (voiceLevel's gate, the
   same one that draws the ring round a talker), by rules written down
   here and nowhere else.

     - A shot holds for at least `hold`. Nothing cuts sooner, whoever
       speaks.
     - It goes to one person once they have been talking for `takes`: a
       "yeah", a laugh or a cough is over before that, and the picture
       stays where it was.
     - Two people talking at once, each past `takes`: the wide shot,
       with everyone in it. Nobody is picked.
     - Nobody talking for `quiet`: the wide shot.
     - A breath between sentences (`breath`) is not a silence, and does
       not end an overlap.

   The same rules as the upright clip's tiles (lib/floor: move at the
   start of a turn, not for a back-channel, never twice in a moment),
   with the camera's longer hold. `TableDirector` is fed as the call
   goes; `shotsFor` runs it over a finished recording's turns.

   Pure: no scene, no clock of its own. Shared with the phone app when
   it draws a table (Metro watches this folder). */

import type { Turn } from "@/lib/floor";

export type Shot = { kind: "wide" } | { kind: "close"; id: string };

export const TABLE_CUTS = {
  /** A shot stays up at least this long, ms. */
  hold: 2500,
  /** Talking for this long takes the picture: longer than a "yeah". */
  takes: 700,
  /** Nobody talking for this long: the wide shot. */
  quiet: 2000,
  /** A pause shorter than this is the same sentence going on. */
  breath: 600,
} as const;

export const WIDE: Shot = { kind: "wide" };

export function sameShot(a: Shot, b: Shot): boolean {
  return a.kind === b.kind && (a.kind === "wide" || a.id === (b as { id: string }).id);
}

interface Voice {
  /** When this stretch of talking began, ms. */
  since: number;
  /** When they were last heard, ms. */
  last: number;
}

export class TableDirector {
  private shot: Shot = WIDE;
  /** When the shot on screen was cut to; -Infinity before the first. */
  private cutAt = -Infinity;
  private voices = new Map<string, Voice>();
  /** When anyone was last heard. */
  private heardAt = -Infinity;
  /** When it was last asked. */
  private askedAt = -Infinity;

  /** The shot on screen at `now` (ms, never going backwards), given who
      is talking at this instant. Call it as often as the picture is
      drawn, or whenever the set changes: the answer is the same. */
  step(now: number, talking: Iterable<string>): Shot {
    for (const id of talking) {
      const v = this.voices.get(id);
      /* The same stretch of talking if they were talking a breath ago,
         or the last time anyone asked: a page drawn twice a second (a
         struggling laptop) still hears a sentence as one sentence. */
      if (v && (now - v.last <= TABLE_CUTS.breath || v.last >= this.askedAt)) v.last = now;
      else this.voices.set(id, { since: now, last: now });
      this.heardAt = now;
    }
    this.askedAt = now;
    /* Who has the weight to be cut to: talking now (or only drawing
       breath), and for long enough. */
    const holding: string[] = [];
    for (const [id, v] of this.voices) {
      if (now - v.last > TABLE_CUTS.breath) {
        if (now - v.last > TABLE_CUTS.quiet) this.voices.delete(id);
        continue;
      }
      if (v.last - v.since >= TABLE_CUTS.takes) holding.push(id);
    }

    let want: Shot = this.shot;
    if (holding.length >= 2) want = WIDE;
    else if (holding.length === 1) want = { kind: "close", id: holding[0] };
    else if (now - this.heardAt >= TABLE_CUTS.quiet) want = WIDE;
    /* else: a breath, or someone saying "yeah": the shot stays. */

    if (!sameShot(want, this.shot) && now - this.cutAt >= TABLE_CUTS.hold) {
      this.shot = want;
      this.cutAt = now;
    }
    return this.shot;
  }

  /** The shot on screen, without hearing anything new. */
  current(): Shot {
    return this.shot;
  }
}

/** Who is talking now, kept from readings that arrive one person at a
    time (useVoiceOutlines' `onReading`, a few dozen a second each) and
    stop without a word when someone leaves the call. A reading older
    than `stale` is not believed: nobody who has left is still talking. */
export class TalkingNow {
  private heard = new Map<string, number>();
  constructor(private stale = 500) {}

  hear(id: string, talking: boolean, now: number): void {
    if (talking) this.heard.set(id, now);
    else this.heard.delete(id);
  }

  at(now: number): string[] {
    const ids: string[] = [];
    for (const [id, last] of this.heard) {
      if (now - last > this.stale) this.heard.delete(id);
      else ids.push(id);
    }
    return ids;
  }
}

export interface Cut {
  /** Seconds. */
  at: number;
  shot: Shot;
}

/** Every cut of a finished discussion, from its turns (who spoke from
    when to when): the live rules, run over the record. `turns` in any
    order; `length` in seconds. The first entry is the opening shot. */
export function shotsFor(turns: readonly Turn[], length: number, stepMs = 100): Cut[] {
  const spoken = turns.filter((t) => t.id && t.to > t.from).map((t) => ({ id: t.id as string, from: t.from * 1000, to: t.to * 1000 }));
  const director = new TableDirector();
  const cuts: Cut[] = [{ at: 0, shot: WIDE }];
  let shot: Shot = WIDE;
  const end = Math.max(0, length) * 1000;
  for (let now = 0; now <= end; now += stepMs) {
    const talking = spoken.filter((t) => t.from <= now && now < t.to).map((t) => t.id);
    const next = director.step(now, talking);
    if (!sameShot(next, shot)) {
      cuts.push({ at: now / 1000, shot: next });
      shot = next;
    }
  }
  return cuts;
}
