/* Who has the floor. A discussion is a run of turns (someone speaking
   from here to there, and how much they said); the picture should not
   follow every sound. These are the rules for when it does move, shared
   by the upright clip (whose tile is lit, and who moves up the grid) and
   the roundtable's camera (lib/roundtable):

     - it moves at the start of a sentence, not in the middle of one;
     - a "yeah", a laugh or a cough is not a turn: the floor stays where
       it is;
     - it never moves twice within `minGap` seconds.

   Pure: a list of turns in, a list of changes out. */

export interface Turn {
  /** Who spoke; null when nobody could be named. */
  id: string | null;
  /** Seconds, start and end. */
  from: number;
  to: number;
  /** What was said, when it is known. */
  text?: string;
}

/** Words that keep a conversation going without taking it over. */
const BACKCHANNEL = /^(?:y(?:eah|ep|es|up)|no(?:pe)?|ok(?:ay)?|right|sure|true|exactly|totally|wow|oh|ah|uh|um+|hm+|mm+(?:-?hm+)?|uh-?huh|ha(?:ha)*|lol|i see|got it|for sure|of course|\[?(?:laughs?|laughter|laughing|coughs?|sighs?|applause)\]?)$/i;

/** A turn too slight to take the floor: a word or two of agreement, a
    laugh, or a sound shorter than a second with nothing said in it. */
export function isBackchannel(turn: Turn): boolean {
  const text = (turn.text ?? "").trim().replace(/[.!?,…]+$/g, "").trim();
  const length = turn.to - turn.from;
  if (!text) return length < 1;
  const words = text.split(/\s+/);
  if (words.length > 3) return false;
  if (BACKCHANNEL.test(text)) return true;
  /* Each word one of them: "yeah, yeah", "oh wow". */
  return words.every((w) => BACKCHANNEL.test(w.replace(/[.!?,…]+$/g, "")));
}

export interface FloorChange { at: number; id: string }

/** Every time the floor changes hands, in order. `turns` in order of
    start. A turn that would take the floor too soon after the last
    change takes it once `minGap` has passed, if it is still going then. */
export function floorChanges(turns: readonly Turn[], { minGap = 1 }: { minGap?: number } = {}): FloorChange[] {
  const out: FloorChange[] = [];
  let holder: string | null = null;
  let last = -Infinity;
  for (const turn of turns) {
    if (!turn.id || turn.id === holder || !(turn.to > turn.from) || isBackchannel(turn)) continue;
    let at = turn.from;
    if (at - last < minGap) {
      at = last + minGap;
      if (at >= turn.to) continue; // over before the floor could move
    }
    out.push({ at, id: turn.id });
    holder = turn.id;
    last = at;
  }
  return out;
}

/** Who holds the floor at `t`: the last change at or before it. */
export function floorAt(changes: readonly FloorChange[], t: number): string | null {
  let lo = 0;
  let hi = changes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (changes[mid].at <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo ? changes[lo - 1].id : null;
}

/** Is `id` in the middle of saying something at `t`? Their own turns
    only, a "yeah" included: this lights the tile of whoever is making
    sound, where `floorAt` says whose turn it is. */
export function speakingAt(turns: readonly Turn[], id: string, t: number, { lead = 0.1, trail = 0.3 }: { lead?: number; trail?: number } = {}): boolean {
  for (const turn of turns) {
    if (turn.from - lead > t) break;
    if (turn.id === id && t <= turn.to + trail) return true;
  }
  return false;
}
