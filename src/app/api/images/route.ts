import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase-server";
import { createAdminClient, hasAdminCredentials } from "@/lib/supabase-admin";
import { isRoomUuid } from "@/lib/roomLifecycle";
import { REFUSAL, checkStills, pictureCheckOn, type Concern } from "@/lib/pictures/check";
import { readPicture } from "@/lib/pictures/read";
import { MOST_UPLOAD_BYTES, PICTURE_USES, type PictureUse } from "@/lib/pictures/uses";
import { PICTURE_CHECK } from "@/lib/pictures/report";

/* The one way a picture gets onto the site: looked at first
   (lib/pictures/check), kept only if it passes.

   POST /api/images?for=post|message|avatar|banner|thumbnail[&room=<room id>]
     the file itself as the body; signed in (cookie, or the app's bearer)
     → 200 { url }
     → 401 | 413 | 415   { error }   not signed in, too big, not a picture
     → 422 { error, refused: true }  it didn't pass
     → 503 { error }                 it couldn't be checked just now

   The server puts it away itself, in the folder of whoever sent it and
   no other, so storage can be closed to everyone else: while a browser
   or the phone app may still write to it directly, a picture sent that
   way is not checked. Without the server's own access (a local copy) it
   is put away as the person. */

export const maxDuration = 30;

const no = (status: number, error: string, more: object = {}) => NextResponse.json({ error, ...more }, { status });

function placeFor(use: PictureUse, uid: string, ext: string, room: string | null) {
  switch (use) {
    case "avatar": return { bucket: "avatars", path: `${uid}/${Date.now()}.${ext}`, fixed: false };
    case "banner": return { bucket: "avatars", path: `${uid}/banner.${ext}`, fixed: true };
    case "thumbnail": return { bucket: "thumbnails", path: `${uid}/${room}.${ext}`, fixed: true };
    default: return { bucket: "post-images", path: `${uid}/${crypto.randomUUID()}.${ext}`, fixed: false };
  }
}

/* A picture the check wasn't sure of goes up, and into the moderators'
   queue (/mod) with its address. The report is filed in the name of
   whoever sent it, as the table wants a person; the queue says it was
   the check. Never a picture from a message: those are between people. */
async function tellModerators(uid: string, url: string, concern: Concern) {
  if (!hasAdminCredentials()) return;
  const admin = createAdminClient();
  const { data } = await admin.from("users").select("username").eq("id", uid).maybeSingle();
  const { error } = await admin.from("user_reports").insert({
    reporter_id: uid,
    reported_user_id: uid,
    reported_username: (data as { username?: string } | null)?.username ?? "(unknown)",
    reason: concern === "sexual" ? "sexual_content" : concern === "gore" ? "threats_violence" : "other",
    context: "profile",
    description: `${PICTURE_CHECK} ${url}`,
    status: "open",
  });
  if (error) console.warn("[pictures] not put in the queue:", error.message);
}

export async function POST(request: Request) {
  const q = new URL(request.url).searchParams;
  const use = q.get("for") as PictureUse;
  const room = q.get("room");
  if (!PICTURE_USES.includes(use) || (use === "thumbnail" && !(room && isRoomUuid(room)))) return no(400, "That picture has nowhere to go.");

  const supabase = await createClient(request);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return no(401, "Sign in to add a picture.");

  if (Number(request.headers.get("content-length") ?? 0) > MOST_UPLOAD_BYTES) return no(413, "That picture is too large.");
  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.length > MOST_UPLOAD_BYTES) return no(413, "That picture is too large.");
  const picture = await readPicture(bytes);
  if (!picture) return no(415, "This picture couldn't be opened. Try a JPEG or PNG.");

  let unsure: Concern | null = null;
  if (pictureCheckOn()) {
    const verdict = await checkStills(picture.stills);
    if (!verdict) return no(503, "Pictures can't be checked right now. Try again in a minute.");
    if (verdict.is === "refused") return no(422, REFUSAL[verdict.concern], { refused: true });
    if (verdict.is === "unsure") unsure = verdict.concern;
  }

  const file = await picture.file(use !== "post" && use !== "message");
  const { bucket, path, fixed } = placeFor(use, user.id, file.ext, room);
  const store = (hasAdminCredentials() ? createAdminClient() : supabase).storage;
  const { error } = await store
    .from(bucket)
    .upload(path, file.bytes, { contentType: file.type, upsert: bucket !== "post-images", cacheControl: bucket === "post-images" ? "31536000" : "3600" });
  if (error) {
    console.warn(`[pictures] not stored in ${bucket}:`, error.message);
    return no(500, "The picture couldn't be saved. Try again.");
  }
  const { publicUrl } = store.from(bucket).getPublicUrl(path).data;
  if (unsure && use !== "message") await tellModerators(user.id, publicUrl, unsure).catch(() => {});
  /* One that is replaced in place is asked for anew, or the old one shows. */
  return NextResponse.json({ url: fixed && use === "banner" ? `${publicUrl}?v=${Date.now()}` : publicUrl });
}
