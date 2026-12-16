/* Upright clips and uploaded videos in posts, the way X plays video (Jordan, 2026-12-15):
   one plays by itself, without sound, as it is scrolled to
   (components/clips/FeedVideo); tapping it fills the screen, with sound,
   and a swipe up is the next one (components/clips/ClipReel). Nothing is
   stored for it: a clip's video is the one made on the clip's page, and
   what comes next is the home feed's own order, so the people and boards
   somebody has blocked stay out of it. */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { PostRow } from "@/components/community/PostCard";
import { clipIdInBody, verticalFileFor, verticalInBody } from "@/lib/clipVertical/link";
import { videoInBody } from "@/lib/videos/link";

export type ReelPost = PostRow & { author_avatar_url?: string | null };
export type ReelItem = {
  post: ReelPost;
  src: string;
  width: number;
  height: number;
  poster?: string;
  /** The clip it is, and the discussion that was cut from; null for a
      video somebody uploaded (lib/videos/link). */
  clip: { id: string; room: { id: string; motion: string | null } } | null;
};

/* ── Opening it ── */

export const REEL_EVENT = "agora:clip-reel";
/** `at`: the second the post's video had reached, so it goes on from there. */
export type ReelRequest = { post: ReelPost; at: number };
export function openReel(post: ReelPost, at = 0) {
  window.dispatchEvent(new CustomEvent<ReelRequest>(REEL_EVENT, { detail: { post, at } }));
}

/** A vote cast in the reel, for the card of the same post behind it. */
export const REEL_VOTE_EVENT = "agora:clip-reel-vote";
export type ReelVote = { id: string; score: number; my_vote: number | null };

/* ── What is in it ── */

/** The posts with a video of their own to play, an upright clip or one
    that was uploaded: once each, in the order given. */
export function videoPosts(posts: ReelPost[], seen: ReadonlySet<string> = new Set()): ReelPost[] {
  const had = new Set(seen);
  return posts.filter((p) => {
    if (p.is_repost || (!verticalInBody(p.body) && !videoInBody(p.body)) || had.has(p.id)) return false;
    had.add(p.id);
    return true;
  });
}

/** Those posts with their videos. A clip whose recording has gone, or
    is kept private by its host, has nothing to show and is left out. */
export async function withVideos(supabase: SupabaseClient, posts: ReelPost[]): Promise<ReelItem[]> {
  const ids = [...new Set(posts.map((p) => (videoInBody(p.body) ? null : clipIdInBody(p.body))).filter((x): x is string => !!x))];
  const { data } = ids.length === 0 ? { data: [] } : await supabase.from("clips").select("id, room:debate_rooms(id, motion, recording_url, recording_visibility)").in("id", ids);
  type Row = { id: string; room: { id: string; motion: string | null; recording_url: string | null; recording_visibility: string | null } | null };
  const rows = new Map(((data ?? []) as unknown as Row[]).map((r) => [r.id, r]));
  return posts.flatMap((post): ReelItem[] => {
    const own = videoInBody(post.body);
    if (own) return [{ post, src: own.src, poster: own.poster, width: own.width, height: own.height, clip: null }];
    const clipId = clipIdInBody(post.body);
    const room = clipId ? rows.get(clipId)?.room : null;
    if (!clipId || !room || (room.recording_visibility ?? "posted") !== "posted") return [];
    const src = verticalFileFor(room.recording_url, room.id, clipId);
    return src ? [{ post, src, width: 9, height: 16, clip: { id: clipId, room: { id: room.id, motion: room.motion } } }] : [];
  });
}

const PAGE = 100;

/** The next stretch of the home feed with videos in it. `before`
    is null for the first, and the answer's `next` after that; `next` is
    null at the end. Signed out, the feed has only what is popular. */
export async function moreVideos(supabase: SupabaseClient, signedIn: boolean, before: string | null, seen: ReadonlySet<string>): Promise<{ items: ReelItem[]; next: string | null }> {
  const { data, error } = await supabase.rpc("get_home_feed", { p_filter: signedIn ? "all" : "popular", p_limit: PAGE, p_before: before });
  if (error) return { items: [], next: null };
  const rows = (data ?? []) as { kind: string; created_at: string; payload: unknown }[];
  const dated = rows.filter((r) => r.kind !== "live" && r.kind !== "scheduled");
  const posts = videoPosts(rows.filter((r) => r.kind === "post").map((r) => r.payload as ReelPost), seen);
  const oldest = dated.reduce<string | null>((min, r) => (min === null || r.created_at < min ? r.created_at : min), null);
  return { items: await withVideos(supabase, posts), next: dated.length >= PAGE * 0.8 && oldest !== before ? oldest : null };
}

/* ── One plays at a time ── */

/** Which of the videos on the page should be playing: of those mostly
    in view, the one nearest the middle of the screen. -1 for none. */
export function pickPlaying(videos: { top: number; height: number }[], screen: number): number {
  let best = -1;
  let nearest = Infinity;
  videos.forEach((v, i) => {
    if (v.height <= 0) return;
    const seen = Math.min(v.top + v.height, screen) - Math.max(v.top, 0);
    if (seen < Math.min(v.height, screen) * 0.6) return;
    const off = Math.abs(v.top + v.height / 2 - screen / 2);
    if (off < nearest) { nearest = off; best = i; }
  });
  return best;
}

type Turn = { el: HTMLElement; play: () => void; pause: () => void };
const turns: Turn[] = [];
let playing: Turn | null = null;
let held = false;
let asked = 0;

function settle() {
  asked = 0;
  const rects = turns.map((t) => t.el.getBoundingClientRect());
  const i = held || document.hidden ? -1 : pickPlaying(rects, window.innerHeight);
  const next = i < 0 ? null : turns[i];
  if (next === playing) return;
  playing?.pause();
  playing = next;
  next?.play();
}
const look = () => { if (!asked) asked = requestAnimationFrame(settle); };

/** A video in the page joins in: told to play when it is its turn, to
    stop when it isn't. Returns how it leaves. */
export function takeTurns(turn: Turn): () => void {
  if (turns.length === 0) {
    window.addEventListener("scroll", look, { passive: true, capture: true });
    window.addEventListener("resize", look);
    document.addEventListener("visibilitychange", look);
  }
  turns.push(turn);
  look();
  return () => {
    turns.splice(turns.indexOf(turn), 1);
    if (playing === turn) playing = null;
    if (turns.length === 0) {
      window.removeEventListener("scroll", look, { capture: true });
      window.removeEventListener("resize", look);
      document.removeEventListener("visibilitychange", look);
    } else look();
  };
}

/** While the reel covers the page, nothing under it plays. */
export function holdPage(on: boolean) {
  held = on;
  look();
}

/* ── Sound in the page: off until somebody turns it on, then on for
   every video they scroll to. ── */

let sound = false;
const hearers = new Set<() => void>();
export const pageSound = {
  get: () => sound,
  set: (on: boolean) => { sound = on; hearers.forEach((h) => h()); },
  subscribe: (h: () => void) => { hearers.add(h); return () => { hearers.delete(h); }; },
};

/** Play it with sound where the browser lets it start that way, and
    without where it doesn't. Says whether it has sound. */
export async function playWithSound(el: HTMLVideoElement, wanted: boolean): Promise<boolean> {
  el.muted = !wanted;
  try {
    await el.play();
    return wanted;
  } catch (e) {
    /* Paused again before it began: not a refusal. */
    if (!wanted || (e as DOMException)?.name !== "NotAllowedError") return wanted;
    el.muted = true;
    await el.play().catch(() => {});
    return false;
  }
}

/** "0:22", counting down. */
export function leftLabel(duration: number, at: number): string {
  const s = Number.isFinite(duration) ? Math.max(0, Math.ceil(duration - at)) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
