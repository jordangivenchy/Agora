/* How a picture the check was unsure of stands in the moderators' queue:
   this, then its address (api/images writes it, /mod reads it). */

export const PICTURE_CHECK = "Picture check:";

/** The address of the picture such a report is about, or null for a
    report by a person. Only our own storage: a person could write the
    same words in a report of their own. */
export function checkedPicture(report: { description: string | null; reporter_id?: string | null; reported_user_id?: string | null }): string | null {
  if (!report.description?.startsWith(PICTURE_CHECK) || !report.reporter_id || report.reporter_id !== report.reported_user_id) return null;
  const url = report.description.slice(PICTURE_CHECK.length).trim();
  const ours = process.env.NEXT_PUBLIC_SUPABASE_URL;
  return ours && url.startsWith(`${ours}/storage/v1/object/public/`) ? url : null;
}
