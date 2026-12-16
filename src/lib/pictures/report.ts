/* How a picture or a video the check was unsure of stands in the
   moderators' queue:
   this, then its address (api/images writes it, /mod reads it). */

export const PICTURE_CHECK = "Picture check:";
export const VIDEO_CHECK = "Video check:";

/** What such a report is about, and where it is; null for a report by a
    person. Only our own storage and our own videos: a person could write
    the same words in a report of their own. */
export function checked(report: { description: string | null; reporter_id?: string | null; reported_user_id?: string | null }): { what: "picture" | "video"; url: string } | null {
  if (!report.reporter_id || report.reporter_id !== report.reported_user_id) return null;
  const what = report.description?.startsWith(PICTURE_CHECK) ? "picture" : report.description?.startsWith(VIDEO_CHECK) ? "video" : null;
  if (!what) return null;
  const url = report.description!.slice((what === "picture" ? PICTURE_CHECK : VIDEO_CHECK).length).trim();
  if (what === "video") return /^\/videos\/[a-p]{32}\/[a-p]{32}\.mp4$/.test(url) ? { what, url } : null;
  const ours = process.env.NEXT_PUBLIC_SUPABASE_URL;
  return ours && url.startsWith(`${ours}/storage/v1/object/public/`) ? { what, url } : null;
}
