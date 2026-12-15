/* Where a recording can be moved to. Chrome plays these files with its
   own HLS reader (since version 142 or so), and that reader cannot go to
   the very end of one that has not played yet: it fails for good
   ("DEMUXER_ERROR_COULD_NOT_PARSE"), and within about a tenth of a
   second of the end it loads for ever. The same on five recordings of
   five (2026-12-14, Chrome 158); from 0.2 s before the end every one
   opened. The screen where a host trims a recording is such a place: its
   video waits, paused, while the handles are dragged. */

/** The last part of a recording nothing is sent into, in seconds. */
export const END_GAP = 0.3;

/** The nearest moment to `t` a recording this long can be sent to. */
export function seekSpot(t: number, duration: number): number {
  const last = Number.isFinite(duration) ? Math.max(0, duration - END_GAP) : Infinity;
  return Math.max(0, Math.min(t, last));
}
