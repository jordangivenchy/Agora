/* The upright clip's captions: a few words at a time, low on the
   screen, the word being said lit. The transcript times lines, not
   words (lib/replayTranscribe), so a word's moment is worked out: a
   line's words share its time, longer words taking longer. Close enough
   to read along with; it is not a measurement. */

import type { Turn } from "@/lib/floor";

/** The most a caption holds: two short lines of bold text at the size
    the frame draws it (VerticalClip). */
const MOST_CHARS = 64;
const MOST_WORDS = 10;
/** A caption stays this long after its last word, unless the next comes sooner. */
const LINGER = 0.45;

export interface Caption {
  /** Seconds, on the clip's clock. */
  from: number;
  to: number;
  words: { text: string; at: number }[];
}

/** How long a word takes to say, against the others in its line. */
function weight(word: string): number {
  return word.replace(/[^\p{L}\p{N}]/gu, "").length + 2 + (/[.!?,;:]$/.test(word) ? 2 : 0);
}

/** A line's words cut into captions: at a sentence's end or a comma
    where there is one near, and before it gets too long to read. */
export function captionsOf(turn: Turn): Caption[] {
  const words = (turn.text ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length || !(turn.to > turn.from)) return [];
  const total = words.reduce((sum, w) => sum + weight(w), 0);
  const span = turn.to - turn.from;
  let passed = 0;
  const timed = words.map((text) => {
    const at = turn.from + (passed / total) * span;
    passed += weight(text);
    return { text, at };
  });
  const out: Caption[] = [];
  let open: { text: string; at: number }[] = [];
  let chars = 0;
  const close = (endsAt: number) => {
    if (open.length) out.push({ from: open[0].at, to: endsAt, words: open });
    open = [];
    chars = 0;
  };
  timed.forEach((w, i) => {
    if (open.length && (chars + 1 + w.text.length > MOST_CHARS || open.length >= MOST_WORDS)) close(w.at);
    open.push(w);
    chars += (chars ? 1 : 0) + w.text.length;
    const next = timed[i + 1];
    /* A natural stop with enough said already: the caption ends there. */
    if (next && /[.!?]$/.test(w.text) && open.length >= 3) close(next.at);
    else if (next && /[,;:]$/.test(w.text) && chars > MOST_CHARS * 0.4) close(next.at);
  });
  close(turn.to);
  return out;
}

/** Every caption of a clip, in order. A "[laughs]" is not a caption. */
export function captionsFor(turns: readonly Turn[]): Caption[] {
  return turns
    .filter((t) => !/^\[[^\]]*\]$/.test((t.text ?? "").trim()))
    .flatMap(captionsOf)
    .sort((a, b) => a.from - b.from);
}

/** The caption on screen at `t` and the word being said in it. Null
    between captions. `captions` in order. */
export function captionAt(captions: readonly Caption[], t: number): { caption: Caption; lit: number } | null {
  let lo = 0;
  let hi = captions.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (captions[mid].from <= t) lo = mid + 1;
    else hi = mid;
  }
  const caption = lo ? captions[lo - 1] : null;
  if (!caption || t > caption.to + LINGER) return null;
  let lit = 0;
  for (let i = 0; i < caption.words.length; i++) if (caption.words[i].at <= t) lit = i;
  return { caption, lit };
}
