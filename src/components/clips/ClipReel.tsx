"use client";

/* The videos in posts, upright clips and uploaded ones, full screen, one
   after another (lib/clipReel): opened
   by tapping one in a post, and a swipe up, the wheel or the down arrow
   is the next from the feed. Whose it is, its votes, its comments and
   the discussion a clip was cut from sit under the video, never on it: a clip's
   captions and the amphitheater are in its lower part. */

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/icons";
import UserAvatar from "@/components/UserAvatar";
import VerifiedMark from "@/components/VerifiedMark";
import { InlineVotes, timeAgo } from "@/components/community/PostCard";
import ShareSheet from "@/components/community/ShareSheet";
import { createClient } from "@/lib/supabase-browser";
import { REEL_VOTE_EVENT, holdPage, moreVideos, playWithSound, withVideos, type ReelItem, type ReelPost, type ReelRequest, type ReelVote } from "@/lib/clipReel";
import { displayName } from "@/lib/names";
import { pathFor } from "@/lib/routes";
import { sessionUser } from "@/lib/session";
import { replayPath, userPath } from "@/lib/urls";
import useEscapeClose from "@/lib/useEscapeClose";
import "./clip-reel.css";

/** Pages of the feed looked through at once for another video. */
const PAGES = 4;
/** Watched this long, a clip counts as viewed (once a visit, as on its own page). */
const VIEW_AFTER = 2000;

export default function ClipReel({ start, onClose, onLeave }: {
  start: ReelRequest;
  onClose: () => void;
  /** To another page, the reel closing behind it. */
  onLeave: (href: string) => void;
}) {
  const [supabase] = useState(() => createClient());
  const [userId, setUserId] = useState<string | null>(null);
  const [items, setItems] = useState<ReelItem[] | null>(null);
  const [active, setActive] = useState(0);
  const [sound, setSound] = useState(true);
  const [sharing, setSharing] = useState<ReelPost | null>(null);
  const track = useRef<HTMLDivElement | null>(null);
  /* Where the feed has been read to, and the posts already in. */
  const feed = useRef<{ before: string | null; done: boolean; busy: boolean; seen: Set<string> }>({ before: null, done: false, busy: false, seen: new Set([start.post.id]) });

  useEscapeClose(!sharing, onClose);

  /* The page under it holds still and quiet; the keyboard is the reel's. */
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    holdPage(true);
    track.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = overflow;
      holdPage(false);
      was?.focus?.({ preventScroll: true });
    };
  }, []);

  const more = useCallback(async (uid: string | null) => {
    const f = feed.current;
    if (f.busy || f.done) return;
    f.busy = true;
    for (let i = 0; i < PAGES && !f.done; i++) {
      const got = await moreVideos(supabase, !!uid, f.before, f.seen).catch(() => ({ items: [] as ReelItem[], next: null }));
      f.before = got.next;
      f.done = got.next === null;
      got.items.forEach((it) => f.seen.add(it.post.id));
      if (got.items.length > 0) {
        setItems((list) => [...(list ?? []), ...got.items]);
        break;
      }
    }
    f.busy = false;
  }, [supabase]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [first, who] = await Promise.all([withVideos(supabase, [start.post]).catch(() => []), sessionUser(supabase)]);
      if (!alive) return;
      const uid = who.data.user?.id ?? null;
      setUserId(uid);
      setItems(first);
      await more(uid);
    })();
    return () => { alive = false; };
  }, [start, supabase, more]);

  const go = useCallback((to: number) => {
    const el = track.current;
    if (!el) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: to * el.clientHeight, behavior: still ? "auto" : "smooth" });
  }, []);

  const count = items?.length ?? 0;
  const onScroll = () => {
    const el = track.current;
    if (!el || el.clientHeight === 0) return;
    const at = Math.max(0, Math.min(count - 1, Math.round(el.scrollTop / el.clientHeight)));
    if (at === active) return;
    setActive(at);
    if (at >= count - 2) void more(userId);
  };

  useEffect(() => {
    if (sharing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const onButton = !!(e.target as HTMLElement | null)?.closest?.("button, a, input");
      if (e.key === "ArrowDown" || e.key === "j" || e.key === "PageDown") { e.preventDefault(); go(Math.min(count - 1, active + 1)); }
      else if (e.key === "ArrowUp" || e.key === "k" || e.key === "PageUp") { e.preventDefault(); go(Math.max(0, active - 1)); }
      else if (e.key === "m") setSound((s) => !s);
      else if (e.key === " " && !onButton) { e.preventDefault(); track.current?.querySelector<HTMLButtonElement>(".reel-slide.is-active .reel-tap")?.click(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, count, go, sharing]);

  const vote = async (post: ReelPost, value: number) => {
    if (!userId) { window.location.href = "/login"; return; }
    const put = (v: ReelVote) => {
      setItems((list) => list?.map((it) => (it.post.id === v.id ? { ...it, post: { ...it.post, score: v.score, my_vote: v.my_vote } } : it)) ?? list);
      window.dispatchEvent(new CustomEvent<ReelVote>(REEL_VOTE_EVENT, { detail: v }));
    };
    put({ id: post.id, score: post.score + value - (post.my_vote ?? 0), my_vote: value === 0 ? null : value });
    const { error } = await supabase.rpc("vote_post", { p_post: post.id, p_value: value });
    if (error) put({ id: post.id, score: post.score, my_vote: post.my_vote });
  };

  return createPortal(
    <div className="reel" role="dialog" aria-modal="true" aria-label="Videos">
      <div className="reel-track" ref={track} onScroll={onScroll} tabIndex={-1}>
        {items?.map((it, i) => (
          <Slide
            key={it.post.id}
            item={it}
            active={i === active}
            near={Math.abs(i - active) <= 1}
            from={i === 0 ? start.at : 0}
            sound={sound}
            onSound={setSound}
            onLeave={onLeave}
            onVote={vote}
            onShare={() => setSharing(it.post)}
          />
        ))}
        {items?.length === 0 && <p className="reel-none">This video isn&apos;t available any more.</p>}
      </div>
      <button type="button" className="reel-round reel-close" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
      {count > 1 && (
        <div className="reel-steps">
          <button type="button" className="reel-round" onClick={() => go(active - 1)} disabled={active === 0} aria-label="Previous video"><Icon name="chevron-up" size={20} /></button>
          <button type="button" className="reel-round" onClick={() => go(active + 1)} disabled={active >= count - 1} aria-label="Next video"><Icon name="chevron-down" size={20} /></button>
        </div>
      )}
      {sharing && <ShareSheet path={pathFor.post(sharing.id)} title={sharing.title} userId={userId} onClose={() => setSharing(null)} />}
    </div>,
    document.body,
  );
}

function Slide({ item, active, near, from, sound, onSound, onLeave, onVote, onShare }: {
  item: ReelItem;
  active: boolean;
  /** This one or the one either side: only these have their video in the page. */
  near: boolean;
  from: number;
  sound: boolean;
  onSound: (on: boolean) => void;
  onLeave: (href: string) => void;
  onVote: (post: ReelPost, value: number) => void;
  onShare: () => void;
}) {
  const { post, src, clip } = item;
  const clipId = clip?.id ?? null;
  const [supabase] = useState(() => createClient());
  const video = useRef<HTMLVideoElement | null>(null);
  const bar = useRef<HTMLInputElement | null>(null);
  const [paused, setPaused] = useState(false);
  const [gone, setGone] = useState(false);
  const wanted = useRef(sound);

  useEffect(() => {
    wanted.current = sound;
    if (video.current) video.current.muted = !sound;
  }, [sound]);

  /* Plays while it is the one on screen, and starts over when it is
     come back to. The bar follows it frame by frame. */
  useEffect(() => {
    const el = video.current;
    if (!active || !el || gone) return;
    void playWithSound(el, wanted.current).then((has) => { if (!has && wanted.current) onSound(false); });
    let frame = 0;
    const follow = () => {
      const part = el.duration > 0 ? el.currentTime / el.duration : 0;
      if (bar.current) {
        bar.current.value = String(part);
        bar.current.style.setProperty("--at", `${part * 100}%`);
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    const viewed = window.setTimeout(() => {
      if (!clipId) return;
      try {
        const key = `agora:clipViewed:${clipId}`;
        if (sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, "1");
        supabase.rpc("bump_clip_view", { p_clip: clipId }).then(undefined, () => {});
      } catch { /* no storage: not counted */ }
    }, VIEW_AFTER);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(viewed);
      el.pause();
      el.currentTime = 0;
    };
  }, [active, gone, clipId, supabase, onSound]);

  const toggle = () => {
    const el = video.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
  };
  /* An ordinary click closes the reel behind it; ⌘-click and the like
     still open a tab. */
  const leave = (href: string) => ({
    href,
    onClick: (e: React.MouseEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      onLeave(href);
    },
  });
  const name = displayName({ display_name: post.author_display_name, username: post.author_username });
  const comments = `${post.comment_count} comment${post.comment_count === 1 ? "" : "s"}`;

  return (
    <section className={`reel-slide${active ? " is-active" : ""}`} aria-label={post.title} aria-hidden={!active} inert={!active} style={{ "--ar": item.width / item.height } as React.CSSProperties}>
      <div className="reel-stage">
        {gone ? (
          <p className="reel-none">This video couldn&apos;t be loaded.</p>
        ) : near && (
          <video
            ref={video}
            src={src}
            poster={item.poster}
            loop
            playsInline
            preload="auto"
            onLoadedMetadata={(e) => { if (from > 0 && from < e.currentTarget.duration) e.currentTarget.currentTime = from; }}
            onPlay={() => setPaused(false)}
            onPause={() => setPaused(true)}
            onError={() => setGone(true)}
          />
        )}
        <button type="button" className="reel-tap" onClick={toggle} aria-label={paused ? "Play" : "Pause"}>
          {paused && active && !gone && <span className="fv-play"><Icon name="play" size={28} /></span>}
        </button>
      </div>
      <div className="reel-foot">
        <input
          ref={bar}
          className="reel-bar"
          type="range" min={0} max={1} step={0.001} defaultValue={0}
          aria-label="Position in the video"
          onChange={(e) => { const el = video.current; if (el && el.duration > 0) el.currentTime = Number(e.target.value) * el.duration; }}
        />
        <div className="reel-who">
          <UserAvatar size={32} username={post.author_username} avatarUrl={post.author_avatar_url ?? null} seed={post.author_id ?? post.author_username} />
          <div className="reel-words">
            <a className="reel-name" {...leave(userPath(post.author_username))}>
              {name}<VerifiedMark id={post.author_id} username={post.author_username} />
              <span>· {timeAgo(post.created_at)}</span>
            </a>
            <a className="reel-title" {...leave(pathFor.post(post.id))}>{post.title}</a>
          </div>
        </div>
        <div className="reel-acts">
          <InlineVotes post={post} onVote={onVote} />
          <a className="reel-act" aria-label={comments} title={comments} {...leave(pathFor.post(post.id))}><Icon name="message-circle" size={19} /> {post.comment_count}</a>
          <button type="button" className="reel-act" onClick={onShare} aria-label="Share" title="Share"><Icon name="share" size={19} /></button>
          <button type="button" className="reel-act" onClick={() => onSound(!sound)} aria-label={sound ? "Turn sound off" : "Turn sound on"} title={sound ? "Sound off (m)" : "Sound on (m)"}>
            <Icon name={sound ? "volume-2" : "volume-x"} size={19} />
          </button>
          {clip && <a className="reel-full" {...leave(replayPath({ id: clip.room.id, motion: clip.room.motion }))}>Full discussion</a>}
        </div>
      </div>
    </section>
  );
}
