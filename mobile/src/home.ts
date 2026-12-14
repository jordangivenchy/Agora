/* The home screen's data, read the way the website reads it: the news
   from the site's /api/news (cached there), the featured posts and the
   rooms straight from the tables under the viewer's own row security,
   and the standing questions from the same RPC (lib/homeData.ts and
   components/TopicsHome.tsx on the web). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { apiFetch, type ApiAuth } from "./api";
import type { DraftedMotion } from "./motions";
import type { AskedTopic, RoomRow, TopicLine } from "../../src/lib/newsTies";

/* ── News ── */
export interface NewsSource { name: string; domain: string }
export interface NewsStory {
  id: string;
  headline: string;
  url: string | null;
  publishedAt: string | null;
  sources: NewsSource[];
  imageUrl?: string | null;
  summary?: string | null;
  category?: string | null;
  major?: boolean;
  /* The questions to take a side on, drafted by the site as the feed
     refreshes (src/lib/newsMotions.ts there): absent until a draft is
     kept, empty for a story with no side to take. */
  motions?: DraftedMotion[];
}

export async function fetchNews(auth: ApiAuth): Promise<NewsStory[]> {
  const res = await apiFetch("/api/news", auth).catch(() => null);
  if (!res || !res.ok) return [];
  const body = (await res.json().catch(() => null)) as { sample?: boolean; stories?: NewsStory[] } | null;
  /* The placeholder feed (no provider configured) is never shown, as on
     the site: its stories have no pictures and drew as blank slides. */
  if (!body || body.sample) return [];
  if (!Array.isArray(body.stories)) return [];
  /* "Absent" and "empty" mean different things to the News tab, so
     anything that is not a list counts as absent: not drafted yet. */
  return body.stories
    .filter((s) => s && s.headline)
    .map((s) => (s.motions === undefined || (Array.isArray(s.motions) && s.motions.every((m) => m && typeof m.text === "string")) ? s : { ...s, motions: undefined }));
}

/* ── What is going on around each story ──
   A story has no row of its own; what ties it to a conversation is
   words (src/lib/newsTies.ts on the site, which the News tab imports).
   These are the site's own three small reads (components/NewsPage.tsx):
   who is waiting on which question, the questions people queued on from
   these articles, and the rooms that could be about them: live ones, and
   recordings of the last week. The recording's address is read only
   because that is how the site's roomsFor tells a room with a recording
   from one without (it passes on posted recordings alone, and never the
   address): the News tab opens a recording by the room's id. */
export interface NewsTies { lines: TopicLine[]; asked: AskedTopic[]; rooms: RoomRow[] }
export const NO_TIES: NewsTies = { lines: [], asked: [], rooms: [] };
/* A recording is tied to a story for as long as the story could be in the feed. */
const RECORDINGS_WITHIN_MS = 7 * 24 * 60 * 60_000;
const TIE_ROOM_COLS = "id, motion, status, viewer_count, thumbnail_url, recording_url, recording_visibility, recording_deleted_at, recording_started_at, recording_ended_at, started_at, ended_at";

export async function fetchNewsTies(supabase: SupabaseClient, urls: string[]): Promise<NewsTies> {
  const since = new Date(Date.now() - RECORDINGS_WITHIN_MS).toISOString();
  const [lines, asked, live, recorded] = await Promise.all([
    supabase.rpc("get_debate_topics"),
    supabase.from("debate_topics").select("id, question, source_url").in("source_url", urls),
    supabase.from("debate_rooms").select(TIE_ROOM_COLS).eq("status", "live").eq("is_private", false).limit(60),
    supabase.from("debate_rooms").select(TIE_ROOM_COLS).eq("status", "ended").eq("is_private", false)
      .not("recording_url", "is", null).is("recording_deleted_at", null)
      .gte("ended_at", since).order("ended_at", { ascending: false }).limit(60),
  ]);
  /* A read that failed leaves its part empty, as on the site: the
     stories still show, with whatever else is known about them. */
  return {
    lines: (lines.data ?? []) as TopicLine[],
    asked: (asked.data ?? []) as AskedTopic[],
    rooms: [...((live.data ?? []) as unknown as RoomRow[]), ...((recorded.data ?? []) as unknown as RoomRow[])],
  };
}

/* ── People and rooms, as the joins return them ── */
export interface Person { id?: string; username: string | null; display_name: string | null; avatar_url: string | null }
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

export function personName(p: Person | null): string {
  return p?.display_name?.trim() || (p?.username ? `@${p.username}` : "Someone");
}

/* ── Featured posts: the ones a moderator put on the home page ── */
const FEATURED_DAYS = 14;
const HERO_POSTS = 3;

/* A post a moderator featured on the home page, as the team's note under
   the hero (src/teamNote.tsx): its opening, links kept. */
export interface FeaturedPost {
  id: string;
  title: string;
  /** The opening paragraph, plain but for its links. */
  excerpt: string;
  createdAt: string;
}

type PostRow = {
  id: string;
  title: string;
  body: string | null;
  created_at: string;
};

/* Markdown as plain text — marks and images dropped, links kept: a link
   is the one piece of markup a reader can use, and the card renders it
   (src/lib/homeData.ts does the same on the site). Stripping runs
   between the links, never over them: an emphasis pass across a URL
   would eat its underscores. */
const NOTICE_LINK = /\[[^\]\n]+\]\([^)\s]+\)|https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/g;

function plain(md: string): string {
  const strip = (t: string) =>
    t
      .replace(/`+/g, "")
      .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
      .replace(/[*_~]+/g, "");
  const src = md.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  let out = "";
  let last = 0;
  for (const m of src.matchAll(NOTICE_LINK)) {
    out += strip(src.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  out += strip(src.slice(last));
  return out.replace(/\s+/g, " ").trim();
}

/** What the reader sees of a link: its label. Lengths are measured on this. */
function shown(text: string): string {
  return text.replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, "$1");
}

/* Cut on a word, counting what shows rather than what is written — and
   never inside a link, since half of one is no longer a link. */
function cutAtWord(text: string, max: number): string {
  if (shown(text).length <= max) return text;
  let out = "";
  let len = 0;
  for (const tok of text.split(/(\s+)/)) {
    const add = shown(tok).length;
    if (len + add > max) break;
    out += tok;
    len += add;
  }
  return (out.trimEnd() || shown(text).slice(0, max).trimEnd()) + "…";
}
/* The note's opening: the first block that is neither a heading nor a
   list, plain but for its links, cut on a word. */
function noteExcerpt(md: string): string {
  const blocks = md.replace(/\r/g, "").split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const isItem = (line: string) => /^([-*+]|\d+\.)\s+/.test(line);
  const isList = (b: string) => b.split("\n").map((l) => l.trim()).filter(Boolean).every(isItem);
  const isHeading = (b: string) => /^#{1,6}\s/.test(b) || (!b.includes("\n") && b.length <= 60 && !/[.!?]$/.test(b));
  const opening = blocks.find((b) => !isList(b) && !isHeading(b)) ?? blocks[0] ?? "";
  return cutAtWord(plain(opening), 320);
}

export async function fetchFeatured(supabase: SupabaseClient): Promise<FeaturedPost[]> {
  const since = new Date(Date.now() - FEATURED_DAYS * 86400000).toISOString();
  const { data } = await supabase
    .from("community_posts")
    .select("id, title, body, created_at")
    .not("featured_at", "is", null)
    .eq("listed", true)
    .gte("featured_at", since)
    .or("is_repost.is.null,is_repost.eq.false")
    .order("featured_at", { ascending: false })
    .limit(HERO_POSTS);
  return ((data ?? []) as unknown as PostRow[]).map((p) => {
    return { id: p.id, title: p.title, excerpt: noteExcerpt(p.body ?? ""), createdAt: p.created_at };
  });
}

/* ── The hero's rooms: live ones, the most watched first ── */
/* One side's speaker, with the colour the hero draws their initial on,
   and who they are for their verified mark. */
export interface HeroSpeaker { name: string; color: string; open: boolean; id?: string | null; username?: string | null }

export interface HeroRoom {
  id: string;
  motion: string;
  topicKey: string;
  /* The room's other topics (the database's keys). */
  secondaryTopics: string[];
  /* "Open", "Oxford", "1v1" or "Panel". */
  format: string;
  /* Two letters: "EN". */
  language: string;
  /* The community hosting the room, when one is. */
  community: { name: string; color: string | null } | null;
  /* For and against, as the site's panel lists them: the first always
     (an open seat when nobody holds it), the second when taken. */
  speakers: HeroSpeaker[];
  viewers: number;
  speakerCount: number;
  audience: number;
  host: Person | null;
  imageUrl: string | null;
  liveSince: string | null;
}

type HeroRoomRow = {
  id: string;
  motion: string;
  topic_key: string;
  secondary_topics: string[] | null;
  format: string | null;
  language: string | null;
  community_id: string | null;
  viewer_count: number | null;
  thumbnail_url: string | null;
  started_at: string | null;
  created_at: string | null;
  host: Person | Person[] | null;
  participants: { role: string; left_at: string | null; stance: string | null; user: Person | Person[] | null }[] | null;
};

/* The site's colours for the speakers' initials (lib/homeData.ts). */
const SPEAKER_PALETTE = ["#00b894", "#e17055", "#e2b96b", "#fd79a8", "#4a9eff", "#00cec9", "#64B5F6", "#1976D2"];
const FORMAT_LABEL: Record<string, string> = { open: "Open", oxford: "Oxford", "1v1": "1v1", panel: "Panel" };
const safeColor = (c: string | null | undefined) => (c && /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : null);

export async function fetchHeroRooms(supabase: SupabaseClient): Promise<HeroRoom[]> {
  const { data } = await supabase
    .from("debate_rooms")
    .select("id, motion, topic_key, secondary_topics, format, language, community_id, viewer_count, thumbnail_url, started_at, created_at, host:users!host_id(id, username, display_name, avatar_url), participants:debate_participants(role, left_at, stance, user:users(id, username, display_name, avatar_url))")
    .eq("status", "live")
    .order("viewer_count", { ascending: false, nullsFirst: false })
    .limit(4);
  const rows = (data ?? []) as unknown as HeroRoomRow[];
  /* A community-hosted room goes under the community's name, as on the site. */
  const communities = new Map<string, { name: string; color: string | null }>();
  const ids = [...new Set(rows.map((r) => r.community_id).filter(Boolean))] as string[];
  if (ids.length) {
    const { data: comms } = await supabase.from("communities").select("id, name, color").in("id", ids);
    for (const c of (comms ?? []) as { id: string; name: string; color: string | null }[]) communities.set(c.id, { name: c.name, color: safeColor(c.color) });
  }
  return rows.map((r, i) => {
    const host = one(r.host);
    const active = (r.participants ?? []).filter((p) => !p.left_at);
    const debaters = active.filter((p) => p.role === "debater");
    const side = (stance: string) => one(debaters.find((p) => p.stance === stance)?.user ?? null);
    const pro = side("PRO");
    const con = side("CON");
    const speakers: HeroSpeaker[] = [{ name: pro ? personName(pro) : "Open seat", color: SPEAKER_PALETTE[i % SPEAKER_PALETTE.length], open: !pro, id: pro?.id ?? null, username: pro?.username ?? null }];
    if (con) speakers.push({ name: personName(con), color: SPEAKER_PALETTE[(i + 3) % SPEAKER_PALETTE.length], open: false, id: con.id ?? null, username: con.username });
    const pick = r.thumbnail_url || host?.avatar_url || null;
    return {
      id: r.id,
      motion: r.motion,
      topicKey: r.topic_key,
      secondaryTopics: r.secondary_topics ?? [],
      format: FORMAT_LABEL[r.format ?? ""] ?? "Open",
      language: (r.language ?? "EN").toUpperCase().slice(0, 2),
      community: r.community_id ? communities.get(r.community_id) ?? null : null,
      speakers,
      viewers: r.viewer_count ?? 0,
      speakerCount: debaters.length,
      audience: active.filter((p) => p.role === "spectator").length,
      host,
      imageUrl: pick && /^https:\/\//.test(pick) ? pick : null,
      liveSince: r.started_at ?? r.created_at ?? null,
    };
  });
}

/* ── The board under "Browse": rooms by field, and the standing questions ── */
export interface TopicRow {
  id: string;
  question: string;
  topic_key: string;
  queue_count: number;
  pro_count: number;
  con_count: number;
  am_queued: boolean;
  my_stance: "PRO" | "CON" | null;
}

export interface BoardRoom {
  id: string;
  motion: string;
  topic_key: string;
  status: string;
  format: string;
  scheduled_start: string | null;
  created_at: string;
  viewer_count: number | null;
  thumbnail_url: string | null;
  is_private?: boolean | null;
  host: Person | Person[] | null;
  community: { id: string; name: string; color: string | null } | { id: string; name: string; color: string | null }[] | null;
}

export const isScheduled = (r: { status: string; scheduled_start: string | null }) =>
  r.status !== "live" && !!r.scheduled_start;

export async function fetchBoard(supabase: SupabaseClient): Promise<{ topics: TopicRow[]; rooms: BoardRoom[] }> {
  const [t, r] = await Promise.all([
    supabase.rpc("get_debate_topics"),
    supabase
      .from("debate_rooms")
      .select("id, motion, topic_key, status, format, scheduled_start, created_at, viewer_count, thumbnail_url, is_private, host:users!host_id(id, username, display_name, avatar_url), community:communities!community_id(id, name, color)")
      .in("status", ["live", "created", "scheduled"])
      /* Queue-matched duels (1/1 seats) are pairings, not shows. */
      .or("pro_size.neq.1,con_size.neq.1")
      .order("created_at", { ascending: false })
      .limit(80),
  ]);
  return {
    topics: t.error ? [] : ((t.data ?? []) as TopicRow[]),
    rooms: r.error ? [] : ((r.data ?? []) as unknown as BoardRoom[]),
  };
}

export function roomHost(r: BoardRoom): Person | null {
  return one(r.host);
}
export function roomCommunity(r: BoardRoom): { id: string; name: string; color: string | null } | null {
  return one(r.community);
}

/* The daily rotation: how long until the next set of questions. */
export function msToUtcMidnight(): number {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(0, next - now.getTime());
}
export function fmtRotate(ms: number): string {
  const m = Math.floor(ms / 60000);
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}
