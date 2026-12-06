/* Where a recording opens (Jordan, 2026-11-15): at the first moment
   someone speaks, not on the silence while people get set up. The
   recorder films from the moment the room goes live, so nothing is cut;
   the quiet start is still there to scrub back to. Shared by the site's
   recording page (DebateReplay → ReplayPlayer's startAt) and the app's
   (app/replay/[id]). Pure. */

/** A beat before the first words, by how the first line was timed:
    the full transcript stamps a line where its words start, give or take
    a little; a live caption is stamped when the phrase was recognized,
    seconds after it began. */
export const LEAD_SECONDS = { transcript: 2, caption: 6 } as const;

/** Less quiet than this at the start isn't worth jumping over. */
export const MIN_SKIP_SECONDS = 4;

/** Video seconds to open at, or null to open at the start. `lines` are
    the page's transcript lines (offsets in the recording_started_at
    frame; full-transcript lines have ids starting "pt-"); `toVideo` maps
    an offset to video time (lib's hlsTimeline.videoTime). */
export function firstSpeechAt(
  lines: ReadonlyArray<{ id: string; offset_seconds: number | null }>,
  toVideo: (offset: number) => number
): number | null {
  let first: { id: string; offset_seconds: number } | null = null;
  for (const l of lines) {
    const o = l.offset_seconds;
    if (typeof o !== "number" || !Number.isFinite(o)) continue;
    if (!first || o < first.offset_seconds) first = { id: l.id, offset_seconds: o };
  }
  if (!first) return null;
  const lead = first.id.startsWith("pt-") ? LEAD_SECONDS.transcript : LEAD_SECONDS.caption;
  const at = toVideo(first.offset_seconds) - lead;
  return Number.isFinite(at) && at >= MIN_SKIP_SECONDS ? at : null;
}
