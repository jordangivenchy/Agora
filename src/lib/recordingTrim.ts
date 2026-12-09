/* Trimming a recording without cutting it: the host picks where the
   posted recording starts and ends (recording_trim_start / _end, video
   seconds), and the player plays just that window. The files stay whole,
   the way clips are ranges over them. Null at an end means it isn't
   trimmed there. */

/** The shortest a trim can leave a recording, in seconds. */
export const MIN_KEEP = 5;
/** A handle this near an end of the recording counts as not trimmed. */
const EDGE = 0.5;

export type Trim = { start: number | null; end: number | null };

/** How far along a recording's playlist is: finished (EXT-X-ENDLIST, the
    recorder has let go of it) and how many seconds of video it holds. */
export function playlistState(m3u8: string): { final: boolean; duration: number } {
  let duration = 0;
  for (const raw of m3u8.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("#EXTINF:")) duration += parseFloat(line.slice(8)) || 0;
  }
  return { final: /^#EXT-X-ENDLIST\s*$/m.test(m3u8), duration };
}

const tenth = (n: number) => Math.round(n * 10) / 10;

/** The two handles, kept inside the recording and at least MIN_KEEP apart
    (or the whole recording, when it's shorter than that). `moved` is the
    handle that gives way: the one being dragged. */
export function clampHandles(
  start: number,
  end: number,
  duration: number,
  moved: "start" | "end" = "end"
): { start: number; end: number } {
  if (!(duration > 0)) return { start: 0, end: 0 };
  const keep = Math.min(MIN_KEEP, duration);
  let s = Math.max(0, Math.min(start, duration));
  let e = Math.max(0, Math.min(end, duration));
  if (e - s < keep) {
    if (moved === "start") s = Math.max(0, e - keep);
    else e = Math.min(duration, s + keep);
    /* Pinned against an end of the recording: the other handle moves. */
    if (e - s < keep) {
      if (moved === "start") e = Math.min(duration, s + keep);
      else s = Math.max(0, e - keep);
    }
  }
  return { start: s, end: e };
}

/** The handles as saved: null at an end that isn't trimmed. */
export function toTrim(start: number, end: number, duration: number): Trim {
  if (!(duration > 0)) return { start: null, end: null };
  const h = clampHandles(start, end, duration);
  return {
    start: h.start > EDGE ? tenth(h.start) : null,
    end: h.end < duration - EDGE ? tenth(h.end) : null,
  };
}

/** A saved trim read back, or null when there isn't one. */
export function readTrim(start: unknown, end: unknown): Trim | null {
  const s = typeof start === "number" && Number.isFinite(start) && start > 0 ? start : null;
  const e = typeof end === "number" && Number.isFinite(end) && end > (s ?? 0) ? end : null;
  return s === null && e === null ? null : { start: s, end: e };
}

/** The window the player plays (ReplayPlayer's `range`): an end at or
    before the start plays on to the end of the recording. */
export function trimRange(t: Trim | null): { start: number; end: number } | null {
  if (!t || (t.start === null && t.end === null)) return null;
  return { start: t.start ?? 0, end: t.end ?? 0 };
}

/** How long a trimmed recording is, in seconds. */
export function keptLength(t: Trim | null, duration: number): number {
  const s = t?.start ?? 0;
  const e = t?.end ?? duration;
  return Math.max(0, e - s);
}

/** The stretch a player's own seek bar covers, and how long it is: the
    range when there is one (ending where the recording does, when the
    range has no end of its own or runs past it), else the whole
    recording. For a player that draws its bar itself, as the phone app's
    does; the site's ReplayPlayer does this sum inline. `end` is null when
    it plays on to the recording's end. */
export function playWindow(
  range: { start: number; end: number } | null | undefined,
  duration: number
): { start: number; end: number | null; length: number } {
  const start = range ? Math.max(0, range.start) : 0;
  const end = range && range.end > start ? range.end : null;
  const total = duration > 0 ? duration : 0;
  const upTo = end === null ? total : total > 0 ? Math.min(end, total) : end;
  return { start, end, length: Math.max(0, upTo - start) };
}
