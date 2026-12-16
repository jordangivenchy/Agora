/* What the video routes share (api/videos). Server-only. */

import { NextResponse } from "next/server";
import { pictureCheckOn } from "@/lib/pictures/check";
import { readHlsEnv, type HlsEnv } from "@/lib/recordingEgress";
import { isRoomUuid } from "@/lib/roomLifecycle";
import { hasAdminCredentials } from "@/lib/supabase-admin";
import { createClient } from "@/lib/supabase-server";

export const no = (status: number, error: string, more: object = {}) => NextResponse.json({ error, ...more }, { status });

/** Where videos are kept, or null while the site doesn't take them.
    Unlike a picture, a video never goes up unlooked at: no key, no videos. */
export function videosOn(): HlsEnv | null {
  return pictureCheckOn() && hasAdminCredentials() ? readHlsEnv() : null;
}

/** Who is sending video `id`, and where it goes; or the answer that turns them away. */
export async function sender(request: Request, id: string): Promise<{ env: HlsEnv; uid: string; id: string } | NextResponse> {
  const env = videosOn();
  if (!env) return no(503, "Videos can't be added right now.");
  if (!isRoomUuid(id)) return no(400, "That isn't a video.");
  const supabase = await createClient(request);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return no(401, "Sign in to add a video.");
  return { env, uid: user.id, id: id.toLowerCase() };
}
