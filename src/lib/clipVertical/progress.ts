/* How far along a clip's upright film is (lib/clipVertical/export), for
   the button that asked for it. The recorder goes through three stages
   and says which one it is in; only the middle one has a length that is
   known, the clip's own. The other two close in on their end without
   reaching it, so the bar always moves and never says done before the
   file is there.

   Until 2026-12-14 the button said "Making the vertical video…" and
   nothing else, for as long as it took. Jordan, making the first one:
   "there's no progress indicator". */

export type FilmStage = "starting" | "filming" | "saving";

export interface FilmProgress {
  stage: FilmStage;
  /** How long it has been in this stage, in seconds. */
  seconds: number;
  /** The clip's length, in seconds: how long the filming takes. */
  length: number;
}

const STARTING = 0.2;
const FILMED = 0.9;
const MOST = 0.99;

const closingIn = (seconds: number, pace: number) => 1 - Math.exp(-Math.max(0, seconds) / pace);

/** How much of the whole is done, 0 to just under 1. */
export function filmShare({ stage, seconds, length }: FilmProgress): number {
  if (stage === "starting") return STARTING * closingIn(seconds, 12);
  if (stage === "filming") return STARTING + (FILMED - STARTING) * Math.min(1, Math.max(0, seconds) / Math.max(1, length));
  return FILMED + (MOST - FILMED) * closingIn(seconds, 8);
}

/** The stage in words. */
export function filmWords({ stage, seconds, length }: FilmProgress): string {
  if (stage === "starting") return "Getting the recorder ready";
  if (stage === "filming") {
    const whole = Math.max(1, Math.round(length));
    return `Filming, ${Math.min(whole, Math.max(0, Math.floor(seconds)))} of ${whole} s`;
  }
  return "Saving the video";
}

/** What the server said, read defensively; null when it said nothing of use. */
export function readFilmProgress(value: unknown): FilmProgress | null {
  const p = value as Partial<FilmProgress> | null;
  if (!p || typeof p !== "object") return null;
  if (p.stage !== "starting" && p.stage !== "filming" && p.stage !== "saving") return null;
  const seconds = Number(p.seconds);
  const length = Number(p.length);
  if (!Number.isFinite(seconds) || !(length > 0)) return null;
  return { stage: p.stage, seconds: Math.max(0, seconds), length };
}
