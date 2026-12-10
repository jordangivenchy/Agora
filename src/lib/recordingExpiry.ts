/* When a recording goes, in words for the replay pages (site and app).
   Recordings are deleted 30 days after the room ends
   (20261114_recording_retention.sql, lib/recordingRetention). Pure. */

export const RETENTION_DAYS = 30;

/** What the page says will be deleted, and when. */
export const EXPIRY_NOTE = `Recordings are deleted ${RETENTION_DAYS} days after the discussion ends, with their transcripts, fact checks and clips. The discussion and its comments stay.`;

/** "Deleted in 3 days", "Deleted on Dec 14": null without a date. */
export function expiryLabel(expiresAt: string | null | undefined, now = Date.now()): string | null {
  if (!expiresAt) return null;
  const at = Date.parse(expiresAt);
  if (!Number.isFinite(at)) return null;
  const days = Math.ceil((at - now) / 86_400_000);
  if (days <= 0) return "Deleted today";
  if (days === 1) return "Deleted tomorrow";
  if (days <= 7) return `Deleted in ${days} days`;
  return `Deleted on ${new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

/** The line where the video was, once it has gone. A recording gone
    well before its thirty days was deleted by its host
    (lib/recordingDelete): `endedAt`, when given, is how that is told. */
export function deletedNote(deletedAt: string | null | undefined, endedAt?: string | null): string {
  const at = deletedAt ? Date.parse(deletedAt) : NaN;
  const day = Number.isFinite(at) ? new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : null;
  const ended = endedAt ? Date.parse(endedAt) : NaN;
  const early = Number.isFinite(at) && Number.isFinite(ended) && at < ended + (RETENTION_DAYS - 1) * 86_400_000;
  if (early) return `The host deleted this recording${day ? ` on ${day}` : ""}, with its transcript. The discussion is still open.`;
  return `Recordings are kept for ${RETENTION_DAYS} days. This one was deleted${day ? ` on ${day}` : ""}, with its transcript. The discussion is still open.`;
}
