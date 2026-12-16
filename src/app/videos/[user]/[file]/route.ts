import { NextResponse } from "next/server";
import { readHlsEnv } from "@/lib/recordingEgress";
import { fromLetters } from "@/lib/videos/link";
import { videoKey } from "@/lib/videos/store";

/* Where an uploaded video is (lib/videos/link). Posts hold this address
   and not the bucket's, so the bucket can move. With no ending it is the
   video itself: the phone app and other places show the bare link. */

export async function GET(_request: Request, { params }: { params: Promise<{ user: string; file: string }> }) {
  const { user, file } = await params;
  const [, name, kind = "mp4"] = /^([a-p]+)(?:\.(mp4|jpg))?$/i.exec(file) ?? [];
  const uid = fromLetters(user);
  const id = fromLetters(name ?? "");
  const env = readHlsEnv();
  if (!uid || !id || !env) return new NextResponse("Not found", { status: 404 });
  return NextResponse.redirect(`${env.publicBase.replace(/\/$/, "")}/${videoKey(uid, id, kind.toLowerCase() as "mp4" | "jpg")}`, {
    status: 307,
    headers: { "Cache-Control": "private, max-age=3600" },
  });
}
