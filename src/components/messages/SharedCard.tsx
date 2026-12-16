"use client";

/* Something someone sent you from a Share window (ShareSheet), drawn in
   the message thread as the thing itself rather than its address:

     a post (or one of its comments): who wrote it and where, its title,
       first lines and picture;
     a recording: its picture, title and host;
     a clip: its picture, title, length and who made it.

   The whole card opens it. The message is an ordinary one ending in the
   link (lib/postShare); something since deleted, or out of your reach
   (a private community, a recording kept private), says so instead. */

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase-browser";
import UserAvatar from "@/components/UserAvatar";
import VerifiedMark from "@/components/VerifiedMark";
import { Icon, type IconName } from "@/components/icons";
import { pathFor } from "@/lib/routes";
import { parseRoomParam, replayPath } from "@/lib/urls";
import { progressOnClick } from "@/lib/progress";
import { displayName } from "@/lib/names";
import type { SharedThing } from "@/lib/postShare";
import { stripClipLink } from "@/lib/clipVertical/link";
import { videoInBody } from "@/lib/videos/link";
import { formatClipDuration } from "@/components/clips/ClipTile";
import type { PostRow } from "@/components/community/PostCard";
import "@/components/community/post-list.css";
import "./shared-post.css";

type Person = { id: string | null; username: string; display_name: string | null; avatar_url: string | null };

/* What every kind of card draws. */
type Card = {
  href: string;
  /** A small line over the title: "Comment on a post", "Video", "Clip · 0:32". */
  kicker: { icon: IconName; text: string } | null;
  by: Person;
  /** Where it lives, after the author: a community's name. */
  where: string | null;
  title: string;
  body: string | null;
  picture: string | null;
  /** Pictures of videos are 16:9 and cropped; a post's is shown whole-ish. */
  video: boolean;
};

const cache = new Map<string, Promise<Card | null>>();
/* The answers, once in: a card already loaded draws at once, with no
   flash of its placeholder when the thread re-renders. */
const resolved = new Map<string, Card | null>();

async function loadPost(postId: string, commentId: string | null): Promise<Card | null> {
  const supabase = createClient();
  const { data } = await supabase.rpc("get_community_post", { p_post: postId });
  const row = (data as PostRow[] | null)?.[0];
  if (!row) return null;
  const { data: who } = row.author_id
    ? await supabase.from("users").select("avatar_url").eq("id", row.author_id).maybeSingle()
    : { data: null };
  const video = videoInBody(row.body);
  const body = stripClipLink(row.body).replace(/\s+/g, " ").trim();
  return {
    href: pathFor.post(row.id, commentId),
    kicker: commentId ? { icon: "message-circle", text: "Comment on a post" } : video ? { icon: "video", text: "Video in a post" } : null,
    by: {
      id: row.author_id, username: row.author_username, display_name: row.author_display_name,
      avatar_url: (who as { avatar_url: string | null } | null)?.avatar_url ?? null,
    },
    where: row.community_name.startsWith("@") ? null : row.community_name,
    title: row.title,
    body: body || null,
    picture: row.image_url ?? video?.poster ?? null,
    video: false,
  };
}

type RoomRow = {
  id: string; motion: string | null; thumbnail_url: string | null; status: string | null;
  host: { id: string; username: string; display_name: string | null; avatar_url: string | null } | null;
};

async function loadRecording(param: string): Promise<Card | null> {
  const supabase = createClient();
  const { uuid, prefix } = parseRoomParam(param);
  let id = uuid ?? null;
  if (!id && prefix) {
    const { data } = await supabase.rpc("resolve_room_prefix", { p_prefix: prefix });
    id = (data as string | null) ?? null;
  }
  if (!id) return null;
  const { data } = await supabase
    .from("debate_rooms")
    .select("id, motion, thumbnail_url, status, host:users!debate_rooms_host_id_fkey(id, username, display_name, avatar_url)")
    .eq("id", id)
    .maybeSingle();
  const r = data as RoomRow | null;
  if (!r) return null;
  const live = r.status === "live";
  return {
    href: replayPath(r),
    kicker: { icon: live ? "zap" : "monitor-play", text: live ? "Live now" : "Video" },
    by: r.host ? { ...r.host } : { id: null, username: "someone", display_name: null, avatar_url: null },
    where: null,
    title: r.motion?.trim() || "Discussion",
    body: null,
    picture: r.thumbnail_url ?? r.host?.avatar_url ?? null,
    video: true,
  };
}

type ClipRow = {
  id: string; title: string; duration_seconds: number | null;
  uploader: { username: string; display_name: string | null; avatar_url: string | null } | null;
  uploader_id: string;
  room: { thumbnail_url: string | null } | null;
};

async function loadClip(clipId: string): Promise<Card | null> {
  const supabase = createClient();
  const { data } = await supabase
    .from("clips")
    .select("id, title, duration_seconds, uploader_id, uploader:users!clips_uploader_id_fkey(username, display_name, avatar_url), room:debate_rooms(thumbnail_url)")
    .eq("id", clipId)
    .maybeSingle();
  const c = data as ClipRow | null;
  if (!c) return null;
  const length = formatClipDuration(c.duration_seconds);
  return {
    href: `/clips/${c.id}`,
    kicker: { icon: "scissors", text: length ? `Clip · ${length}` : "Clip" },
    by: c.uploader ? { id: c.uploader_id, ...c.uploader } : { id: null, username: "someone", display_name: null, avatar_url: null },
    where: null,
    title: c.title?.trim() || "Clip",
    body: null,
    picture: c.room?.thumbnail_url ?? null,
    video: true,
  };
}

/* One fetch per thing per visit: a thread re-renders often, and the same
   thing may be sent more than once. */
function keyOf(thing: SharedThing): string {
  return thing.kind === "post" ? `p:${thing.postId}:${thing.commentId ?? ""}`
    : thing.kind === "recording" ? `r:${thing.param}` : `c:${thing.clipId}`;
}
function load(thing: SharedThing): Promise<Card | null> {
  const key = keyOf(thing);
  let hit = cache.get(key);
  if (!hit) {
    hit = (thing.kind === "post" ? loadPost(thing.postId, thing.commentId)
      : thing.kind === "recording" ? loadRecording(thing.param)
      : loadClip(thing.clipId))
      .catch(() => null)
      .then((c) => { resolved.set(key, c); return c; });
    cache.set(key, hit);
  }
  return hit;
}

export default function SharedCard({ thing, wide = false }: { thing: SharedThing; wide?: boolean }) {
  const key = keyOf(thing);
  const [, setLoaded] = useState(0);
  useEffect(() => {
    if (resolved.has(key)) return;
    let live = true;
    void load(thing).then(() => { if (live) setLoaded((n) => n + 1); });
    return () => { live = false; };
  }, [key, thing]);

  const width = wide ? 340 : 270;
  const what = thing.kind === "post" ? (thing.commentId ? "comment" : "post") : thing.kind === "recording" ? "video" : "clip";

  if (!resolved.has(key)) {
    return (
      <span className="dm-shared dm-shared--loading" style={{ width }} role="status" aria-label={`Loading the ${what}`}>
        <span className="post-sk post-sk-line" style={{ width: "45%" }} />
        <span className="post-sk post-sk-line" style={{ width: "90%" }} />
        <span className="post-sk post-sk-line" style={{ width: "70%", marginBottom: 0 }} />
      </span>
    );
  }
  const c = resolved.get(key);
  if (!c) {
    return (
      <span className="dm-shared dm-shared--gone" style={{ width }}>
        <Icon name="file-text" size={15} /> This {what} isn&apos;t available
      </span>
    );
  }

  return (
    <Link href={c.href} onClick={progressOnClick} className={`dm-shared${c.video ? " is-video" : ""}`} style={{ width }}>
      {c.video && c.picture && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img className="dm-shared-pic" src={c.picture} alt="" loading="lazy" />
      )}
      {c.kicker && (
        <span className="dm-shared-kicker"><Icon name={c.kicker.icon} size={12} /> {c.kicker.text}</span>
      )}
      <span className="dm-shared-by">
        <UserAvatar size={20} username={c.by.username} avatarUrl={c.by.avatar_url} seed={c.by.id ?? c.by.username} />
        <span className="dm-shared-name">
          {displayName(c.by)}
          <VerifiedMark id={c.by.id} username={c.by.username} />
        </span>
        {c.where && <span className="dm-shared-where">· {c.where}</span>}
      </span>
      <span className="dm-shared-title">{c.title}</span>
      {c.body && <span className="dm-shared-body">{c.body}</span>}
      {!c.video && c.picture && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img className="dm-shared-pic" src={c.picture} alt="" loading="lazy" />
      )}
    </Link>
  );
}
