/* A picture or a video the check wasn't sure of goes up, and into the
   moderators' queue (/mod) with its address. The report is filed in the
   name of whoever sent it, as the table wants a person; the queue says
   it was the check (lib/pictures/report). Server-only. */

import { createAdminClient, hasAdminCredentials } from "@/lib/supabase-admin";
import type { Concern } from "./check";
import { PICTURE_CHECK, VIDEO_CHECK } from "./report";

export async function tellModerators(uid: string, what: "picture" | "video", url: string, concern: Concern) {
  if (!hasAdminCredentials()) return;
  const admin = createAdminClient();
  const { data } = await admin.from("users").select("username").eq("id", uid).maybeSingle();
  const { error } = await admin.from("user_reports").insert({
    reporter_id: uid,
    reported_user_id: uid,
    reported_username: (data as { username?: string } | null)?.username ?? "(unknown)",
    reason: concern === "sexual" ? "sexual_content" : concern === "gore" ? "threats_violence" : "other",
    context: "profile",
    description: `${what === "picture" ? PICTURE_CHECK : VIDEO_CHECK} ${url}`,
    status: "open",
  });
  if (error) console.warn("[pictures] not put in the queue:", error.message);
}
