import { NextResponse } from "next/server";
import { VIDEO, checkStills, refusal } from "@/lib/pictures/check";
import { tellModerators } from "@/lib/pictures/tell";
import { MAX_VIDEO_SECONDS, MOST_PARTS, videoPath } from "@/lib/videos/link";
import { lookAtVideo } from "@/lib/videos/look";
import { no, sender } from "@/lib/videos/server";
import { deleteFiles, getFile, partKey, putFile, videoKey } from "@/lib/videos/store";

/* The pieces are all here: put the video together, look at it, and only
   then keep it where a post can show it.

   POST /api/videos/<id>/finish   { parts: how many }
     → 200 { path, width, height }       the post links to path (lib/videos/link)
     → 422 { error, refused: true }      it didn't pass the check
     → 4xx, 503 { error }                not a video, or it couldn't be checked

   Whatever comes of it, the pieces go. */

export const maxDuration = 300;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const who = await sender(request, (await params).id);
  if (who instanceof NextResponse) return who;
  const { env, uid, id } = who;
  const { parts } = ((await request.json().catch(() => null)) ?? {}) as { parts?: unknown };
  if (typeof parts !== "number" || !Number.isInteger(parts) || parts < 1 || parts > MOST_PARTS) return no(400, "That isn't a video.");
  const keys = Array.from({ length: parts }, (_, n) => partKey(uid, id, n));

  try {
    const sent = Buffer.concat(await Promise.all(keys.map((k) => getFile(env, k))));
    const seen = await lookAtVideo(sent);
    if (!seen.ok) return no(415, seen.why === "too-big" ? "That video's picture is too large." : "This video couldn't be opened. Try another one.");

    const verdict = await checkStills(seen.stills, VIDEO);
    if (!verdict) return no(503, "Videos can't be checked right now. Try again in a minute.");
    if (verdict.is === "refused") return no(422, refusal(verdict.concern, "video"), { refused: true });

    await Promise.all([
      putFile(env, videoKey(uid, id, "mp4"), seen.file, "video/mp4"),
      putFile(env, videoKey(uid, id, "jpg"), seen.poster, "image/jpeg"),
    ]);
    if (verdict.is === "unsure") await tellModerators(uid, "video", `${videoPath(uid, id)}.mp4`, verdict.concern).catch(() => {});
    console.log(`[videos] ${Math.round(Math.min(seen.seconds, MAX_VIDEO_SECONDS))}s, ${Math.round(seen.file.length / 1e6)} MB, ${seen.stills.length} stills: ${verdict.is}`);
    return NextResponse.json({ path: videoPath(uid, id), width: seen.width, height: seen.height });
  } catch (e) {
    console.error("[videos] not finished:", e instanceof Error ? e.message : e);
    return no(502, "The video couldn't be saved. Try again.");
  } finally {
    await deleteFiles(env, keys).catch(() => {});
  }
}
