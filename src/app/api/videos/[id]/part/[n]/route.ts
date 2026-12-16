import { NextResponse } from "next/server";
import { MOST_PARTS, PART_BYTES } from "@/lib/videos/link";
import { no, sender } from "@/lib/videos/server";
import { listFiles, partKey, partsFolder, putFile, videosFolder, type Kept } from "@/lib/videos/store";

/* One piece of a video on its way into a post.

   POST /api/videos/<id>/part/<n>   n from 0; at most 4 MB of the file, as the body
     → 200 { ok } | 4xx { error }

   The pieces aren't a video anybody can watch: api/videos/<id>/finish
   puts them together, and looks at it first. */

export const maxDuration = 60;

/** Videos a person may add in a day, and have on the way at once. */
const MOST_A_DAY = 20;
const MOST_AT_ONCE = 5;
const DAY = 24 * 60 * 60 * 1000;

export async function POST(request: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const { id: raw, n: which } = await params;
  const n = /^\d{1,2}$/.test(which) ? Number(which) : -1;
  if (n < 0 || n >= MOST_PARTS) return no(400, "That video is too large.");
  const who = await sender(request, raw);
  if (who instanceof NextResponse) return who;
  const { env, uid, id } = who;

  if (Number(request.headers.get("content-length") ?? 0) > PART_BYTES) return no(413, "That video is too large.");
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length === 0 || bytes.length > PART_BYTES) return no(413, "That video is too large.");

  try {
    if (n === 0) {
      const today = (files: Kept[]) => files.filter((f) => Date.now() - f.at < DAY);
      const [up, coming] = await Promise.all([listFiles(env, videosFolder(uid)), listFiles(env, partsFolder(uid))]);
      const others = new Set(today(coming.files).map((f) => f.key.split("/")[2]).filter((x) => x !== id));
      if (today(up.files).filter((f) => f.key.endsWith(".mp4")).length >= MOST_A_DAY) return no(429, `That's ${MOST_A_DAY} videos today. Try again tomorrow.`);
      if (others.size >= MOST_AT_ONCE) return no(429, "Too many videos didn't finish sending today. Try again tomorrow.");
    }
    await putFile(env, partKey(uid, id, n), bytes, "application/octet-stream");
  } catch (e) {
    console.warn("[videos] piece not kept:", e instanceof Error ? e.message : e);
    return no(502, "The video couldn't be sent. Try again.");
  }
  return NextResponse.json({ ok: true });
}
