"use client";

/* Inline clip player for community posts. A post created from a clip's
   "Post to community" button carries the clip URL as its body; this
   component spots a /clips/<uuid> link in the body, fetches the clip,
   and embeds the range player. Renders nothing for ordinary posts, so
   it's safe to mount on every open post.

   A link marked as the clip's upright video (lib/clipVertical/link)
   plays that instead, here and in the feed's card (FeedClip). If the
   video isn't there, the post shows the clip as any other.

   A video somebody uploaded (lib/videos/link) plays the same way, in
   its own shape. */

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import ReplayPlayer from "@/components/agora/ReplayPlayer";
import FeedVideo, { videoBox } from "@/components/clips/FeedVideo";
import { Icon } from "@/components/icons";
import type { ReelPost } from "@/lib/clipReel";
import { clipIdInBody, verticalFileFor, verticalInBody } from "@/lib/clipVertical/link";
import { videoInBody, type UploadedVideo } from "@/lib/videos/link";

type PostClip = {
  id: string;
  src: string;
  range: { start: number; end: number } | null;
  href: string;
  /** Where its upright video would be. */
  tall: string | null;
};

/** The clip a post shows, once it has been looked up. */
function usePostClip(clipId: string | null): PostClip | null {
  const [supabase] = useState(() => createClient());
  /* The clip loaded for an id, kept with that id: a body without a clip,
     or with another one, shows nothing until its own lookup answers. */
  const [loaded, setClip] = useState<PostClip | null>(null);

  useEffect(() => {
    if (!clipId) return;
    let alive = true;
    supabase
      .from("clips")
      .select("id, room_id, start_seconds, end_seconds, room:debate_rooms(recording_url, recording_visibility)")
      .eq("id", clipId)
      .maybeSingle()
      .then(({ data }) => {
        if (!alive || !data) return;
        /* A clip is a window of its recording; once the recording has
           been deleted, the clip has gone with it and nothing shows. */
        const row = data as unknown as {
          room_id: string | null; start_seconds: number | null; end_seconds: number | null;
          room: { recording_url: string | null; recording_visibility?: string | null } | null;
        };
        /* Nor while the host keeps the recording to themselves. */
        const src = (row.room?.recording_visibility ?? "posted") === "posted" ? row.room?.recording_url ?? null : null;
        if (!src) return;
        setClip({
          id: clipId,
          src,
          range: row.start_seconds !== null && row.end_seconds !== null
            ? { start: row.start_seconds, end: row.end_seconds }
            : null,
          href: `/clips/${clipId}`,
          tall: verticalFileFor(src, row.room_id, clipId),
        });
      });
    return () => { alive = false; };
  }, [clipId, supabase]);

  return clipId && loaded?.id === clipId ? loaded : null;
}

/** Whether something has come near the screen yet. */
function useNear() {
  const spot = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = spot.current;
    if (!el || near) return;
    const seen = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setNear(true); }, { rootMargin: "600px 0px" });
    seen.observe(el);
    return () => seen.disconnect();
  }, [near]);
  return [spot, near] as const;
}

/** An uploaded video, playing where a picture would show. */
function OwnVideo({ post, video, height }: { post: ReelPost; video: UploadedVideo; height: string }) {
  const [spot, near] = useNear();
  const [gone, setGone] = useState<string | null>(null);
  if (gone === video.src) return <p className="fv-gone">This video couldn&apos;t be loaded.</p>;
  return (
    /* Its own presses: the rest of the card opens the post. */
    <div ref={spot} onClick={(e) => e.stopPropagation()} style={{ marginTop: 8, cursor: "default" }}>
      {near
        ? <FeedVideo key={video.src} src={video.src} own={video} post={post} height={height} onGone={() => setGone(video.src)} />
        : <div className="fv" style={videoBox(height, video)} />}
    </div>
  );
}

/** The picture of a post's uploaded video, with a play mark, where there
    is no room to play it: a press is the card's. Nothing for other posts. */
export function VideoStill({ body }: { body: string | null | undefined }) {
  const video = videoInBody(body);
  if (!video) return null;
  return (
    <span className="fv-still">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={video.poster} alt="A video" loading="lazy" />
      <span className="fv-play" aria-hidden><Icon name="play" size={15} /></span>
    </span>
  );
}

/** The feed's card: an uploaded video or an upright clip plays right
    there, as a picture would show; any other clip is what the card shows
    for one (`otherwise`). */
export function FeedClip({ post, otherwise }: { post: ReelPost; otherwise: React.ReactNode }) {
  const video = videoInBody(post.body);
  return (
    <>
      {video && <OwnVideo post={post} video={video} height="520px" />}
      <TallClip post={post} otherwise={otherwise} />
    </>
  );
}

/* Looked up only as it comes near the screen. */
function TallClip({ post, otherwise }: { post: ReelPost; otherwise: React.ReactNode }) {
  const tall = verticalInBody(post.body);
  const [spot, near] = useNear();
  const [gone, setGone] = useState(false);
  const clip = usePostClip(tall && near ? clipIdInBody(post.body) : null);

  if (!tall || gone) return <>{otherwise}</>;
  return (
    <div ref={spot} onClick={(e) => e.stopPropagation()} style={{ marginTop: 8, cursor: "default" }}>
      {clip?.tall ? <FeedVideo src={clip.tall} post={post} height="520px" onGone={() => setGone(true)} /> : otherwise}
    </div>
  );
}

/** What the opened post shows of its video or clip. */
export default function ClipEmbed({ post }: { post: ReelPost }) {
  const video = videoInBody(post.body);
  return (
    <>
      {video && <OwnVideo post={post} video={video} height="min(620px, 74vh)" />}
      <ClipPlayer post={post} />
    </>
  );
}

function ClipPlayer({ post }: { post: ReelPost }) {
  const { body } = post;
  const clip = usePostClip(clipIdInBody(body));
  /* The upright video that could not be loaded, if one could not. */
  const [gone, setGone] = useState<string | null>(null);

  if (!clip) return null;
  const tall = verticalInBody(body) && clip.tall !== gone ? clip.tall : null;
  return (
    <div className="mt-2">
      {tall ? (
        <FeedVideo src={tall} post={post} height="min(620px, 74vh)" onGone={() => setGone(tall)} />
      ) : (
        <ReplayPlayer src={clip.src} range={clip.range} />
      )}
      <a href={clip.href} style={{ display: "inline-block", marginTop: 6, fontSize: 12, color: "#8b8b94", textDecoration: "none" }}>
        Open clip page →
      </a>
    </div>
  );
}
