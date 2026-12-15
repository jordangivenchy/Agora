import type { Metadata } from "next";
import { notFound } from "next/navigation";
import VerticalClipStage from "@/components/clips/VerticalClipStage";
import { createClient } from "@/lib/supabase-server";
import { readClipScript, readWindowScript } from "@/lib/clipVertical/read";

/* /clip/<id>/vertical — a clip as one upright 1080×1920 frame, for
   TikTok, Reels and Shorts: the amphitheater with the audience that was
   there, the people on stage, and the words being said
   (components/clips/VerticalClip). LiveKit's recorder films this page to
   make the clip's file (api/clips/<id>/vertical); a person who opens it
   sees the same frame, sized to their window.

   Everything it draws is read here, on the server, with the visitor's
   own standing: a clip of a recording they could not open is not found.

   /clip/sample/vertical on a dev server is a made-up clip:
     n         people on stage (1 to 13)
     audience  people in the seats
     at        hold the picture at this many seconds in
     film=1    drawn as the recorder is shown it (the amphitheater a picture)
   or, with `room`, a window of a real recording that has no clip yet:
     room      the discussion's id
     from, len the window, in the video's seconds (len 30 unless given) */

export const metadata: Metadata = { title: "Clip", robots: { index: false, follow: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function VerticalClipPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { id } = await params;
  const q = await searchParams;
  const one = (key: string) => (Array.isArray(q[key]) ? q[key]?.[0] : q[key]) ?? "";

  if (id === "sample") {
    if (process.env.NODE_ENV !== "development") notFound();
    const { sampleScript } = await import("@/lib/clipVertical/sample");
    const num = (key: string, fallback: number) => (one(key) !== "" && Number.isFinite(Number(one(key))) ? Number(one(key)) : fallback);
    if (UUID.test(one("room"))) {
      const from = num("from", 0);
      const window = await readWindowScript(await createClient(), { clipId: "sample", roomId: one("room"), start: from, end: from + num("len", 30) });
      if (!window) notFound();
      return <VerticalClipStage script={window} film={one("film") === "1"} />;
    }
    return <VerticalClipStage script={sampleScript(num("n", 4), num("audience", 80))} at={one("at") !== "" ? num("at", 0) : null} film={one("film") === "1"} />;
  }

  if (!UUID.test(id)) notFound();
  const script = await readClipScript(await createClient(), id);
  if (!script) notFound();
  return <VerticalClipStage script={script} film={one("film") === "1"} />;
}
