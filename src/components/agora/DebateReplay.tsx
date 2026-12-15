"use client";

/* Ended-room replay: the HLS VOD recording (when the host streamed),
   the stage transcript synced to playback, and the post-debate
   discussion thread. Rendered by /agora/<room> once status === 'ended'
   so every existing room link becomes the replay link.

   Data comes from three RPCs (20260851_debate_recordings.sql):
     get_debate_replay(p_room)          — room + host + speakers + recording
     get_debate_transcript(p_room)      — ordered utterances with offsets
     ensure_debate_discussion(p_room)   — lazily creates the discussion post */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { preconnect } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase-browser";
import { replayPath, roomPath, userPath } from "@/lib/urls";
import { pathFor } from "@/lib/routes";
import { displayName } from "@/lib/names";
import { TOPICS } from "@/types/database";
import { Icon } from "@/components/icons";
import UserAvatar from "@/components/UserAvatar";
import ReplayPlayer, { type ClipButton, type ClipState } from "./ReplayPlayer";
import ReplayDescription from "./ReplayDescription";
import RecordingPostScreen from "./RecordingPostScreen";
import { keptLength, readTrim, trimRange } from "@/lib/recordingTrim";
import "./debate-replay.css";
import { sessionUser } from "@/lib/session";
import { navigateTo, progressOnClick } from "@/lib/progress";
import { BODY_MIN, cleanTextError } from "@/lib/cleanText";
import { fmtAgo, fmtViews, replayLength } from "@/lib/duration";
import VerifiedMark from "@/components/VerifiedMark";
import ShareSheet from "@/components/community/ShareSheet";
import { parseTimeline, recordingOffset, timelineEnd, videoTime, type TimelineSpan } from "./hlsTimeline";
import { RoomCamOverVideo } from "./RoomCam";
import { useRoomCam } from "./useRoomCam";
import RichEditor from "@/components/community/RichEditor";
import RichText from "@/components/community/RichText";
import { FACT_CHECK_SELECT, VERDICT_COLOR, VERDICT_LABEL, currentCheck, readFactChecks, type FactCheck } from "@/lib/factCheck/verdicts";
import { firstSpeechAt } from "@/lib/recordingStart";
import { seekSpot } from "@/lib/seekSpot";
import { timelineText } from "@/lib/recordingTimeline";
import { EXPIRY_NOTE, deletedNote, expiryLabel } from "@/lib/recordingExpiry";
import { FACT_CHECK_NOTE, FactCheckItem, FactCheckOverlay, InlineCheck, MarkedLine } from "./FactChecks";
import { checksByLine } from "@/lib/factCheck/inline";

/* Theater view, as on YouTube: the player across the page's whole width,
   the title and everything else right below it. Remembered on this
   browser, like YouTube does. A tiny store rather than state set from an
   effect: the first paint on the client is already the right layout. */
const THEATER_KEY = "agora:replay-theater";
let theaterNow: boolean | null = null;
const theaterListeners = new Set<() => void>();
function readTheater(): boolean {
  if (theaterNow === null) {
    try { theaterNow = localStorage.getItem(THEATER_KEY) === "1"; } catch { theaterNow = false; }
  }
  return theaterNow;
}
function writeTheater(next: boolean) {
  theaterNow = next;
  try { localStorage.setItem(THEATER_KEY, next ? "1" : "0"); } catch { /* private window: this visit only */ }
  theaterListeners.forEach((f) => f());
}
function subscribeTheater(f: () => void) {
  theaterListeners.add(f);
  return () => { theaterListeners.delete(f); };
}

/* The audience's cam over the picture (RoomCam): showing unless this
   browser was told otherwise. The same kind of store as theater view. */
const CAM_KEY = "agora:replay-audience";
let camNow: boolean | null = null;
const camListeners = new Set<() => void>();
function readCam(): boolean {
  if (camNow === null) {
    try { camNow = localStorage.getItem(CAM_KEY) !== "0"; } catch { camNow = true; }
  }
  return camNow;
}
function writeCam(next: boolean) {
  camNow = next;
  try { localStorage.setItem(CAM_KEY, next ? "1" : "0"); } catch { /* private window: this visit only */ }
  camListeners.forEach((f) => f());
}
function subscribeCam(f: () => void) {
  camListeners.add(f);
  return () => { camListeners.delete(f); };
}

type Person = {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
};

export type ReplayRoom = {
  id: string;
  motion: string;
  topic_key: string | null;
  status: string;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  viewer_count: number | null;
  community_id: string | null;
  thumbnail_url: string | null;
  host: Person | null;
  speakers: (Person & { role: "host" | "cohost" | "speaker"; side: "pro" | "con" | null })[];
  recording_url: string | null;
  recording_started_at: string | null;
  recording_ended_at: string | null;
  /** When the recording deletes itself (30 days after the room ends). */
  recording_expires_at?: string | null;
  /** Set once it has: recording_url is null from then on. */
  recording_deleted_at?: string | null;
  /** There is a recording, whether or not this viewer gets its address:
      until the host posts it (recording_visibility 'pending' or
      'private') only the host does (get_debate_replay). */
  has_recording?: boolean;
  recording_visibility?: "pending" | "posted" | "private" | null;
  /** Where the posted recording starts and ends, in video seconds. */
  recording_trim_start?: number | null;
  recording_trim_end?: number | null;
  /** The host's choice when posting: false leaves the audience's cam
      off this recording for everyone. Absent (a database from before
      20261210_recording_cam) reads as on. */
  recording_cam?: boolean | null;
  discussion_post_id: string | null;
  discussion_comment_count: number;
  transcript_count: number;
};

type Line = {
  id: string;
  user_id: string | null;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  content: string;
  created_at: string;
  offset_seconds: number | null;
};

type Comment = {
  id: string;
  parent_id: string | null;
  author_id: string | null;
  author_username: string;
  author_display_name: string | null;
  body: string;
  created_at: string;
};

/** No playlist timeline (yet): transcript offsets are video time. */
const NO_SPANS: TimelineSpan[] = [];
const NO_LINES: Line[] = [];
const NO_CHECKS: FactCheck[] = [];

function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
    : `${m}:${String(r).padStart(2, "0")}`;
}

function fmtDuration(ms: number): string {
  const min = Math.round(ms / 60000);
  if (min < 1) return "under a minute";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
}

function highlight(text: string, q: string) {
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark>{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  );
}

type Client = ReturnType<typeof createClient>;

/* The page's first read: the recording, its transcript (the live lines
   and the full one), its views and description, and what was checked. */
function readReplay(supabase: Client, roomId: string) {
  return Promise.all([
    supabase.rpc("get_debate_replay", { p_room: roomId }),
    supabase.rpc("get_debate_transcript", { p_room: roomId, p_limit: 2000 }),
    supabase.from("replay_transcripts").select("status, lines").eq("room_id", roomId).maybeSingle(),
    supabase.from("debate_rooms").select("replay_views, framing").eq("id", roomId).maybeSingle(),
    /* Only checked claims are readable (RLS); none before the table exists. */
    supabase.from("recording_fact_checks").select(FACT_CHECK_SELECT).eq("room_id", roomId).order("offset_seconds", { ascending: true }).limit(200),
  ]);
}

/* That read, begun before the page is up. Pressing a recording's card
   shows the route's loading state at once (replays/[id]/loading.tsx),
   but React then holds the page itself back for about a third of a
   second, so a stand-in never flashes by. The loading state starts the
   read (and the playlist's) the moment it appears, and the page picks
   the same one up when it mounts, with most of the wait already spent. */
const earlyReads = new Map<string, { at: number; read: ReturnType<typeof readReplay> }>();
const EARLY_READ_MS = 10_000;

export function startReplayRead(roomId: string): void {
  const had = earlyReads.get(roomId);
  if (had && Date.now() - had.at < EARLY_READ_MS) return;
  const read = readReplay(createClient(), roomId);
  read.catch(() => { /* the page's own read reports it */ });
  earlyReads.set(roomId, { at: Date.now(), read });
  void timelineText(roomId);
}

function takeReplayRead(supabase: Client, roomId: string): ReturnType<typeof readReplay> {
  const early = earlyReads.get(roomId);
  earlyReads.delete(roomId);
  return early && Date.now() - early.at < EARLY_READ_MS ? early.read : readReplay(supabase, roomId);
}

async function loadFallback(supabase: Client, roomId: string): Promise<{ room: ReplayRoom | null; lines: Line[] }> {
  const { data: row } = await supabase.from("debate_rooms").select("*").eq("id", roomId).maybeSingle();
  if (!row) return { room: null, lines: [] };
  const [{ data: host }, { data: parts }, { data: utt }] = await Promise.all([
    supabase.from("users").select("id, username, display_name, avatar_url").eq("id", row.host_id).maybeSingle(),
    supabase
      .from("debate_participants")
      .select("user_id, role, stance, stage_role, joined_at, user:users(id, username, display_name, avatar_url)")
      .eq("room_id", roomId)
      .order("joined_at", { ascending: true }),
    supabase
      .from("debate_utterances")
      .select("id, user_id, content, created_at, user:users(username, display_name, avatar_url)")
      .eq("room_id", roomId)
      .order("created_at", { ascending: true })
      .limit(2000),
  ]);
  const seen = new Set<string>();
  const speakers: ReplayRoom["speakers"] = [];
  type PRow = {
    user_id: string;
    role: string;
    stance: "pro" | "con" | null;
    stage_role?: string | null;
    user: Person | Person[] | null;
  };
  for (const p of ((parts ?? []) as unknown as PRow[])) {
    const u = Array.isArray(p.user) ? p.user[0] : p.user;
    if (!u || seen.has(p.user_id)) continue;
    const isHost = p.user_id === row.host_id;
    const staged = p.stage_role && ["host", "cohost", "speaker"].includes(p.stage_role);
    if (!isHost && p.role !== "debater" && !staged) continue;
    seen.add(p.user_id);
    speakers.push({
      ...u,
      role: isHost ? "host" : p.stage_role === "cohost" ? "cohost" : "speaker",
      side: p.stance ?? null,
    });
  }
  speakers.sort((a, b) => (a.role === "host" ? -1 : b.role === "host" ? 1 : 0));
  const startedAt: string | null = row.recording_started_at ?? null;
  type URow = { id: string; user_id: string; content: string; created_at: string; user: Partial<Person> | Partial<Person>[] | null };
  const lines: Line[] = ((utt ?? []) as unknown as URow[]).map((x) => {
    const u = Array.isArray(x.user) ? x.user[0] : x.user;
    return {
      id: x.id,
      user_id: x.user_id,
      username: u?.username ?? "(deleted)",
      display_name: u?.display_name ?? null,
      avatar_url: u?.avatar_url ?? null,
      content: x.content,
      created_at: x.created_at,
      offset_seconds: startedAt
        ? Math.max(0, (new Date(x.created_at).getTime() - new Date(startedAt).getTime()) / 1000)
        : null,
    };
  });
  return {
    room: {
      id: row.id,
      motion: row.motion,
      topic_key: row.topic_key,
      status: row.status,
      created_at: row.created_at,
      started_at: row.started_at,
      ended_at: row.ended_at,
      viewer_count: row.viewer_count,
      community_id: row.community_id ?? null,
      thumbnail_url: row.thumbnail_url ?? null,
      host: (host as Person | null) ?? null,
      speakers,
      /* No viewer check here: an unposted recording is nobody's. */
      recording_url: (row.recording_visibility ?? "posted") === "posted" ? row.recording_url ?? null : null,
      has_recording: !!row.recording_url,
      recording_visibility: row.recording_visibility ?? "posted",
      recording_trim_start: row.recording_trim_start ?? null,
      recording_trim_end: row.recording_trim_end ?? null,
      recording_cam: row.recording_cam ?? true,
      recording_started_at: startedAt,
      recording_ended_at: row.recording_ended_at ?? null,
      recording_expires_at: row.recording_expires_at ?? null,
      recording_deleted_at: row.recording_deleted_at ?? null,
      discussion_post_id: row.discussion_post_id ?? null,
      discussion_comment_count: 0,
      transcript_count: lines.length,
    },
    lines,
  };
}

/* What to watch next, as grey stand-ins: the heading and four cards (a
   picture, its title, who hosted it), so the column beside the video is
   as full while it loads as it will be once it has (Jordan, 2026-12-08:
   the loading screen showed "one of the recommended" only). */
function MoreSkeleton() {
  return (
    <section className="dr-more" aria-hidden>
      <div className="dr-skel-line dr-skel-heading" />
      <div className="dr-more-grid">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="dr-more-card">
            <div className="dr-skel-block dr-skel-thumb" />
            <div className="dr-skel-line dr-skel-title" />
            <div className="dr-skel-line dr-skel-sub" />
          </div>
        ))}
      </div>
    </section>
  );
}

/** What the card that was clicked already had (lib/urls knownRecording):
    shown at once, while the page's own data is on its way. */
export interface ReplayPreview {
  title?: string | null;
  poster?: string | null;
}

/* Where the videos are kept, remembered on this browser from the last
   recording opened, so the next one can open a connection there as the
   page opens and not when the player finally asks for the video. */
const RECORDINGS_ORIGIN_KEY = "agora:recordings-origin";

/* The replay page's own shape, painted instantly while the recording and
   transcript load — replaces the old centered spinner so there's no
   blocking "loading" screen. Shared by the /replays route (prefix
   resolution) and DebateReplay's own initial load. Opened from a card,
   it starts as YouTube's does: the card's picture in the player's place
   with a spinner over it, and the title under it (Jordan, 2026-12-09). */
export function ReplaySkeleton({ title, poster }: ReplayPreview = {}) {
  const theater = useSyncExternalStore(subscribeTheater, readTheater, () => false);
  return (
    <div className={`dr-root${theater ? " is-theater" : ""}`}>
      <div className="dr-wrap">
        {/* The page's own grid: the video, the title and its row under
            it, the column beside — so nothing moves as the real page
            fills in. */}
        <div className="dr-watch">
          <div className="dr-stage">
            {poster ? (
              <div className="dr-player">
                <div className="rp-cover" aria-hidden>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={poster} alt="" />
                </div>
                <span className="rp-spinner" role="status" aria-label="Loading" />
              </div>
            ) : (
              <div className="dr-skel-player dr-skel-block" />
            )}
          </div>
          <div className="dr-head dr-skel-head">
            {title ? <h1 className="dr-motion">{title}</h1> : <div className="dr-skel-line dr-skel-motion" />}
            <div className="dr-skel-line dr-skel-metaline" />
            <div className="dr-skel-people">
              <div className="dr-skel-line dr-skel-chip" />
              <div className="dr-skel-line dr-skel-chip" />
            </div>
          </div>
          <div className="dr-discussion" aria-hidden>
            <div className="dr-skel-line dr-skel-heading" />
            <div className="dr-skel-block dr-skel-composer" />
          </div>
          <div className="dr-side">
            <MoreSkeleton />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function DebateReplay({
  roomId,
  initialRoom,
  preview,
  eager = false,
}: {
  roomId: string;
  /** Optional: pass the already-loaded room row to skip the header flash. */
  initialRoom?: { motion: string; topic_key: string; ended_at: string | null } | null;
  /** What the card this was opened from already had. */
  preview?: ReplayPreview | null;
  /** A recording's own page (/replays/…): ask for its playlist as the
      page opens. Not where this shows an ended room that may never have
      been recorded (/agora/…), which would be asking for nothing. */
  eager?: boolean;
}) {
  const router = useRouter();
  const [supabase] = useState(() => createClient());
  const [room, setRoom] = useState<ReplayRoom | null>(null);
  const [allLines, setLines] = useState<Line[]>([]);
  /* What was checked in the recording (lib/factCheck): shown as playback
     reaches each moment, marked on the seek bar, listed in the panel. */
  const [allChecks, setChecks] = useState<FactCheck[]>([]);
  /* The post screen, opened from here (Post it / Edit), or, on a dev
     server with ?sample=ended, as it opens over the room when the host
     ends the live: to look at it without ending one. */
  const [postFrom, setPostFrom] = useState<"page" | "ended" | null>(null);
  /* Opened by the page's Delete button: the screen starts on its
     "Delete this recording?" question. */
  const [postDelete, setPostDelete] = useState(false);
  /* ?sample=host on a dev server: the page as the recording's host sees
     it (Edit, Delete), without being signed in as them. */
  const [sampleHost, setSampleHost] = useState(false);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const [sideTab, setSideTab] = useState<"transcript" | "checks">("transcript");
  const [comments, setComments] = useState<Comment[]>([]);
  const [loaded, setLoaded] = useState(false);
  /* Views: read with the page, then the total the view bump returns. */
  const [replayViews, setReplayViews] = useState<number | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  /* Who's watching, for the host's own controls (the description). */
  const [viewerId, setViewerId] = useState<string | null>(null);
  /* The description: the room's "About this room" (framing.about). */
  const [about, setAbout] = useState("");
  const [query, setQuery] = useState("");
  const [transcriptOpen, setTranscriptOpen] = useState<boolean | null>(null);
  const theater = useSyncExternalStore(subscribeTheater, readTheater, () => false);
  const [currentTime, setCurrentTime] = useState(0);
  const [discussBusy, setDiscussBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lineRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const transcriptRef = useRef<HTMLDivElement | null>(null);

  const recordingUrl = room?.recording_url ?? null;
  /* Load errors surface from the shared ReplayPlayer (which owns the
     HLS attach); seeking from the transcript is gated on them. */
  const [playerError, setPlayerError] = useState<string | null>(null);
  /* "Try again" on a recording that couldn't be loaded: a fresh player. */
  const [playerTry, setPlayerTry] = useState(0);
  const clipButton = useRef<ClipButton | null>(null);
  const [clipState, setClipState] = useState<ClipState>("wait");

  const load = useCallback(async () => {
    try {
      /* Who is watching, from the session the browser already holds
         (lib/session). auth.getUser() asks the auth server, and supabase-js
         makes every other request wait behind that one: a quarter of a
         second with nothing else moving, each time a recording opened. */
      sessionUser(supabase)
        .then(({ data }) => {
          setSignedIn(!!data.user);
          setViewerId(data.user?.id ?? null);
        })
        .catch(() => setSignedIn(false));
      const [{ data: replay, error: rErr }, { data: tx }, { data: polishedRow }, { data: viewsRow }, { data: checkRows }] = await takeReplayRead(supabase, roomId);
      setChecks(readFactChecks(checkRows));
      const roomRow = viewsRow as { replay_views?: number | null; framing?: { about?: string | null } | null } | null;
      const views = roomRow?.replay_views;
      if (typeof views === "number") setReplayViews((cur) => cur ?? views);
      setAbout(roomRow?.framing?.about ?? "");
      let r = (replay as ReplayRoom | null) ?? null;
      let txLines = (tx as Line[] | null) ?? [];
      /* The post-run Gemini transcript (full coverage, punctuation,
         speaker attribution aligned from the live utterances) replaces
         the patchy live Web-Speech lines whenever it exists. Offsets are
         in the same recording_started_at frame, so the timeline math
         below applies unchanged. */
      const polished = polishedRow as {
        status: string;
        lines: Array<{
          offset_seconds: number; text: string; user_id: string | null;
          username: string | null; display_name: string | null; avatar_url: string | null;
        }> | null;
      } | null;
      if (polished?.status === "done" && Array.isArray(polished.lines) && polished.lines.length > 0) {
        txLines = polished.lines.map((pl, i) => ({
          id: `pt-${i}`,
          user_id: pl.user_id,
          username: pl.username ?? "speaker",
          display_name: pl.display_name ?? (pl.username ? null : "Speaker"),
          avatar_url: pl.avatar_url,
          content: pl.text,
          created_at: "",
          offset_seconds: pl.offset_seconds,
        }));
      }
      /* ?sample=pending / ?sample=unposted on a dev server: this recording
         as its host sees it before posting it, and as everyone else does. */
      const sample = process.env.NODE_ENV !== "production" ? new URLSearchParams(window.location.search).get("sample") : null;
      if (r && (sample === "pending" || sample === "unposted")) {
        r = { ...r, recording_visibility: "pending", has_recording: !!r.recording_url, recording_url: sample === "pending" ? r.recording_url : null };
      }
      if (rErr || !r) {
        /* Migration drift (20260851 not applied yet): assemble the header
           from the base tables so an ended room still opens. */
        if (rErr) console.warn("get_debate_replay unavailable, falling back", rErr.message);
        const fb = await loadFallback(supabase, roomId);
        r = fb.room;
        if (!tx && !(polished?.status === "done" && polished.lines?.length)) txLines = fb.lines;
      }
      setRoom(r);
      setLines(txLines.filter((l) => l && l.content));
      if (process.env.NODE_ENV !== "production" && new URLSearchParams(window.location.search).getAll("sample").includes("host")) {
        setSampleHost(true);
      }
      /* ?sample=factchecks on a dev server: sample checks on this
         recording's moments, to look at the fact-check UI. */
      if (process.env.NODE_ENV !== "production" && new URLSearchParams(window.location.search).get("sample") === "factchecks") {
        const { sampleFactChecks } = await import("@/lib/factCheck/sample");
        setChecks(sampleFactChecks(txLines, r));
      }
      if (process.env.NODE_ENV !== "production" && new URLSearchParams(window.location.search).get("sample") === "ended") {
        setPostFrom("ended");
        setTimeout(() => videoRef.current?.pause(), 1500);
      }
      /* The thread under the video arrives after it, as it does on
         YouTube. Waited for here, it kept the player back for as long as
         the comments took (a third of a second on the live site) on
         every recording that has a thread. */
      if (r?.discussion_post_id) {
        void supabase
          .rpc("get_post_comments", { p_post: r.discussion_post_id, p_limit: 60, p_offset: 0 })
          .then(({ data: cs }) => {
            /* Full thread inline, newest first — YouTube-style under the VOD. */
            const list = ((cs as Comment[] | null) ?? [])
              .slice()
              .sort((a, b) => b.created_at.localeCompare(a.created_at));
            setComments(list);
          }, () => undefined);
      } else {
        setComments([]);
      }
    } catch (e) {
      console.error("replay load failed", e);
    } finally {
      setLoaded(true);
    }
  }, [roomId, supabase]);

  useEffect(() => {
    let alive = true;
    queueMicrotask(() => {
      if (alive) void load();
    });
    return () => {
      alive = false;
    };
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  /* Replay views are raw counts — every watch increments, repeats and
     signed-out viewers included. Bumped once per page load (ref-guarded
     against StrictMode double-effects); the RPC returns the new total. */
  /* Likes, the way a video is liked: one per account, toggled
     (replay_like_state / toggle_replay_like). */
  const [likes, setLikes] = useState<{ count: number; liked: boolean } | null>(null);
  const [likeBusy, setLikeBusy] = useState(false);
  useEffect(() => {
    if (!loaded || !room || room.status !== "ended") return;
    let alive = true;
    supabase.rpc("replay_like_state", { p_room: room.id }).then(({ data }) => {
      const d = data as { count?: number; liked?: boolean } | null;
      if (alive && d) setLikes({ count: Number(d.count ?? 0), liked: !!d.liked });
    });
    return () => { alive = false; };
  }, [loaded, room, supabase]);
  const toggleLike = useCallback(async () => {
    if (!room || likeBusy) return;
    if (!signedIn) { window.location.href = "/login"; return; }
    setLikeBusy(true);
    const { data, error } = await supabase.rpc("toggle_replay_like", { p_room: room.id });
    setLikeBusy(false);
    if (error) return;
    const d = data as { count?: number; liked?: boolean } | null;
    if (d) setLikes({ count: Number(d.count ?? 0), liked: !!d.liked });
  }, [room, likeBusy, signedIn, supabase]);
  const viewBumpedRef = useRef(false);
  useEffect(() => {
    if (!loaded || !room?.recording_url || room.status !== "ended" || viewBumpedRef.current) return;
    /* Only its host watches an unposted recording: no views until it's up. */
    if ((room.recording_visibility ?? "posted") !== "posted") return;
    viewBumpedRef.current = true;
    supabase.rpc("bump_replay_view", { p_room: room.id }).then(({ data }) => {
      if (typeof data === "number") setReplayViews(data);
    });
  }, [loaded, room, supabase]);

  /* ── Transcript↔video sync ─────────────────────────────────────────
     Line offsets are measured from recording_started_at, which is
     stamped when the recorder is REQUESTED — but its first frame lands
     several seconds later, and a recording in parts skips the gaps
     between parts. Every segment's EXT-X-PROGRAM-DATE-TIME places it on
     the wall clock (./hlsTimeline), which maps every match, seek and
     printed timestamp. The playlist comes through our own origin: the
     bucket sends no CORS headers, so the browser can't read it there.
     No tags → offsets are video time. */
  /* `spans` is null when the playlist couldn't be read: an answer too. */
  const [loadedTimeline, setLoadedTimeline] = useState<{ url: string; spans: TimelineSpan[] | null } | null>(null);
  const startedAt = room?.recording_started_at ?? null;
  /* As the page opens, alongside its own data and not after it: a
     connection to where the videos are kept, and, on a recording's own
     page, the playlist (lib/recordingTimeline). */
  useEffect(() => {
    if (eager) void timelineText(roomId);
    try {
      const origin = localStorage.getItem(RECORDINGS_ORIGIN_KEY);
      if (origin) preconnect(origin);
    } catch { /* private mode */ }
  }, [eager, roomId]);
  useEffect(() => {
    if (!recordingUrl) return;
    try { localStorage.setItem(RECORDINGS_ORIGIN_KEY, new URL(recordingUrl).origin); } catch { /* private mode */ }
  }, [recordingUrl]);
  useEffect(() => {
    if (!recordingUrl || !startedAt) return;
    let alive = true;
    void timelineText(roomId).then((txt) => {
      if (alive) setLoadedTimeline({ url: recordingUrl, spans: txt ? parseTimeline(txt) : null });
    });
    return () => { alive = false; };
  }, [recordingUrl, startedAt, roomId]);
  const timelineIn = loadedTimeline?.url === recordingUrl;
  const timeline = (timelineIn && loadedTimeline?.spans) || NO_SPANS;
  /* Where the recording opens (openAt, below) isn't known until the
     playlist is in: the player holds its start for it, so the video
     never begins at 0:00 only to jump to the first words a moment later
     (ReplayPlayer's startPending; it stops waiting after a couple of
     seconds). */
  const startPending = !!recordingUrl && !!startedAt && !timelineIn;
  const startedAtMs = startedAt ? Date.parse(startedAt) : NaN;
  /** A line's position in the VIDEO's own timeline. */
  const videoOffset = useCallback(
    (sec: number) => videoTime(timeline, startedAtMs, sec),
    [timeline, startedAtMs]
  );

  /* Where the video ends. A line timed past it has nothing to play — a
     jump there ran the player off its end (an early transcript, before
     the transcriber worked in short pieces, stretched its times past the
     audio). */
  const videoEnd = timelineEnd(timeline);
  const playable = useCallback(
    (sec: number) => videoEnd === null || videoOffset(sec) < videoEnd - 0.5,
    [videoEnd, videoOffset]
  );

  /* A recording the host hasn't posted (recording_visibility): only they
     get its address (get_debate_replay), and everything timed against it
     waits with it, the transcript and the fact checks. */
  const unposted = !!room && (room.has_recording ?? !!room.recording_url) && (room.recording_visibility ?? "posted") !== "posted";
  const hiddenFromMe = unposted && !room?.recording_url;
  /* Trimmed (RecordingPostScreen): the player plays just the part kept,
     and what was said outside it isn't listed. */
  const trimStart = room?.recording_trim_start ?? null;
  const trimEnd = room?.recording_trim_end ?? null;
  const trim = useMemo(() => readTrim(trimStart, trimEnd), [trimStart, trimEnd]);
  const range = useMemo(() => trimRange(trim), [trim]);
  const inTrim = useCallback(
    (sec: number) => {
      if (!trim) return true;
      const t = videoOffset(sec);
      return t >= (trim.start ?? 0) - 1 && (trim.end === null || t <= trim.end + 1);
    },
    [trim, videoOffset]
  );
  const lines = useMemo(
    () => (hiddenFromMe ? NO_LINES : trim ? allLines.filter((l) => l.offset_seconds === null || inTrim(l.offset_seconds)) : allLines),
    [hiddenFromMe, trim, allLines, inTrim]
  );
  const checks = useMemo(
    () => (hiddenFromMe ? NO_CHECKS : trim ? allChecks.filter((c) => inTrim(c.offset_seconds)) : allChecks),
    [hiddenFromMe, trim, allChecks, inTrim]
  );

  /* Open where someone first speaks (lib/recordingStart). Only once the
     playlist's clock is in: without it an offset is only roughly video
     time, and the jump could land after the first words. */
  const openAt = useMemo(
    () => (timeline.length ? firstSpeechAt(lines, videoOffset) : null),
    [timeline, lines, videoOffset]
  );

  /* ── The room cam: the amphitheater with the audience in it, beside
     the picture and in step with it (roomCamPlan.ts). Read after the
     page is up, never in its way. Only a recording filmed with room for
     it has one (useRoomCam); one nobody sat in shows the seats empty,
     and one this viewer can't watch has none. ── */
  const camOn = useSyncExternalStore(subscribeCam, readCam, () => true);
  const [camFits, setCamFits] = useState<{ key: string; fits: boolean } | null>(null);
  const camEnd = room?.recording_ended_at ?? room?.ended_at ?? null;
  /* Not on a recording whose host posted it without the audience
     (recording_cam, 20261210_recording_cam): the column beside the
     windows is then left as it was filmed. */
  const camKey = recordingUrl && startedAt && !hiddenFromMe && room?.recording_cam !== false ? `${roomId}|${startedAt}|${camEnd ?? ""}` : null;
  const cam = useRoomCam(supabase, roomId, { hostId: room?.host?.id ?? null, startedAt, endedAt: camEnd, enabled: !!camKey });
  const camWallAt = useCallback(
    (videoSeconds: number) => (Number.isFinite(startedAtMs) ? startedAtMs + recordingOffset(timeline, startedAtMs, videoSeconds) * 1000 : null),
    [timeline, startedAtMs]
  );
  const noteCamFits = useCallback((fits: boolean) => {
    if (camKey) setCamFits((had) => (had?.key === camKey && had.fits === fits ? had : { key: camKey, fits }));
  }, [camKey]);
  /* Its button, once there is a cam to show or hide. */
  const camOffered = !!cam?.data && !!camKey && camFits?.key === camKey && camFits.fits;

  /* Follow playback: the line whose offset most recently passed is current. */
  const seekable = lines.some((l) => l.offset_seconds !== null);
  const currentId = useMemo(() => {
    if (!seekable || !recordingUrl) return null;
    let found: string | null = null;
    for (const l of lines) {
      if (l.offset_seconds !== null && videoOffset(l.offset_seconds) <= currentTime + 0.5) found = l.id;
      else if (l.offset_seconds !== null && videoOffset(l.offset_seconds) > currentTime) break;
    }
    return found;
  }, [lines, currentTime, seekable, recordingUrl, videoOffset]);

  const [userScrolled, setUserScrolled] = useState(false);
  /* Scrolling the transcript by hand stops it following playback; it
     follows again after a few quiet seconds while the video plays (or at
     once on a seek), so it never stays behind the speech. */
  const followTimer = useRef<number | null>(null);
  const scrolledByHand = useCallback(() => {
    setUserScrolled(true);
    if (followTimer.current !== null) window.clearTimeout(followTimer.current);
    const rest = () => {
      if (videoRef.current && !videoRef.current.paused) setUserScrolled(false);
      else followTimer.current = window.setTimeout(rest, 4000);
    };
    followTimer.current = window.setTimeout(rest, 6000);
  }, []);
  useEffect(() => () => { if (followTimer.current !== null) window.clearTimeout(followTimer.current); }, []);
  useEffect(() => {
    if (!currentId || userScrolled || query) return;
    const el = lineRefs.current.get(currentId);
    const box = transcriptRef.current;
    if (!el || !box) return;
    const top = el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2;
    box.scrollTo({ top, behavior: "smooth" });
  }, [currentId, userScrolled, query]);

  /* ── Fact checks, following playback the same way ──────────────────
     The check whose moment is playing shows over the video until a
     little after it (or until closed); every check is a mark on the
     seek bar, in its verdict's colour. */
  const liveCheck = useMemo(
    () => (recordingUrl ? currentCheck(checks, currentTime, videoOffset) : null),
    [checks, currentTime, videoOffset, recordingUrl]
  );
  const marks = useMemo(
    () => checks.map((c) => ({ at: videoOffset(c.offset_seconds), color: VERDICT_COLOR[c.verdict], label: `${VERDICT_LABEL[c.verdict]}: ${c.claim}` })),
    [checks, videoOffset]
  );
  /* And in the transcript: each check under the line it was said in. */
  const checksOnLine = useMemo(() => checksByLine(lines, checks), [lines, checks]);
  const checksRef = useRef<HTMLDivElement | null>(null);
  const checkRefs = useRef<Map<string, HTMLElement>>(new Map());
  const panelRef = useRef<HTMLElement | null>(null);
  /* From the card over the video: the list, in view — out of full screen
     first, and down the page where the panel sits under the video. */
  const openChecks = useCallback(() => {
    setSideTab("checks");
    setTranscriptOpen(true);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    setTimeout(() => panelRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 60);
  }, []);
  /* The panel waits behind a button, as on YouTube, unless there's no
     video — then the transcript is the page. Its list of checks keeps the
     playing one in view, as the transcript does its line. */
  const panelShown = transcriptOpen ?? (!recordingUrl && lines.length > 0);
  const liveCheckId = liveCheck?.id ?? null;
  useEffect(() => {
    if (!liveCheckId || sideTab !== "checks" || !panelShown) return;
    const el = checkRefs.current.get(liveCheckId);
    const box = checksRef.current;
    if (!el || !box) return;
    box.scrollTo({ top: el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2, behavior: "smooth" });
  }, [liveCheckId, sideTab, panelShown]);
  const nameFor = useCallback(
    (id: string | null): string => {
      if (!id) return "A speaker";
      const p = room?.speakers.find((s) => s.id === id) ?? (room?.host?.id === id ? room.host : null);
      if (p) return displayName(p);
      const l = lines.find((x) => x.user_id === id);
      return l ? displayName(l) : "A speaker";
    },
    [room, lines]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return lines;
    return lines.filter(
      (l) =>
        l.content.toLowerCase().includes(q) ||
        displayName(l).toLowerCase().includes(q) ||
        l.username.toLowerCase().includes(q)
    );
  }, [lines, query]);

  /* The post screen has a player of its own: this one waits. */
  const openPost = () => {
    videoRef.current?.pause();
    setPostDelete(false);
    setPostFrom("page");
  };
  /* The same screen, straight on its "Delete this recording?" question. */
  const openDelete = () => {
    videoRef.current?.pause();
    setPostDelete(true);
    setPostFrom("page");
  };

  const seekTo = (sec: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = seekSpot(Math.max(trim?.start ?? 0, videoOffset(sec) - 1), v.duration);
    v.play().catch(() => {});
    setUserScrolled(false);
  };

  /* Share opens the share window (ShareSheet): send the video to
     friends and groups, or copy its link. */
  const [sharing, setSharing] = useState(false);

  const openDiscussion = async () => {
    if (!room) return;
    if (room.discussion_post_id) {
      navigateTo(router, pathFor.post(room.discussion_post_id));
      return;
    }
    if (!signedIn) {
      navigateTo(router, `/login?next=${encodeURIComponent(roomPath({ id: room.id, motion: room.motion }))}`);
      return;
    }
    setDiscussBusy(true);
    const { data, error } = await supabase.rpc("ensure_debate_discussion", { p_room: room.id });
    setDiscussBusy(false);
    if (error || !data) {
      console.error("ensure_debate_discussion failed", error);
      setToast("Couldn't open the discussion — try again in a moment.");
      return;
    }
    navigateTo(router, pathFor.post(data as string));
  };

  /* ── Inline comments (YouTube-style, under the VOD) ────────────────
     Same thread as the community post: comments written here land in
     community_comments on the room's discussion post, lazily creating
     the post on the first comment. Top-level only — replies and voting
     live in the full thread. */
  const [commentDraft, setCommentDraft] = useState("");
  /* The comments RPC carries no avatars; one lookup per set of authors. */
  const [avatars, setAvatars] = useState<Record<string, string | null>>({});
  const authorKey = comments.map((c) => c.author_id).filter(Boolean).sort().join(",");
  useEffect(() => {
    if (!authorKey) return;
    let alive = true;
    supabase.from("users").select("id, avatar_url").in("id", authorKey.split(",")).then(({ data }) => {
      if (!alive || !data) return;
      setAvatars((prev) => { const next = { ...prev }; for (const u of data as { id: string; avatar_url: string | null }[]) next[u.id] = u.avatar_url; return next; });
    });
    return () => { alive = false; };
  }, [authorKey, supabase]);
  const [commentBusy, setCommentBusy] = useState(false);
  const submitReplayComment = async () => {
    if (!room || commentBusy) return;
    const text = commentDraft.trim();
    if (!text) return;
    if (!signedIn) {
      navigateTo(router, `/login?next=${encodeURIComponent(roomPath({ id: room.id, motion: room.motion }))}`);
      return;
    }
    const issue = cleanTextError(text, BODY_MIN);
    if (issue) {
      setToast(issue);
      return;
    }
    setCommentBusy(true);
    try {
      let postId = room.discussion_post_id;
      if (!postId) {
        const { data, error } = await supabase.rpc("ensure_debate_discussion", { p_room: room.id });
        if (error || !data) throw error ?? new Error("no post");
        postId = data as string;
        setRoom((r) => (r ? { ...r, discussion_post_id: postId } : r));
      }
      const { data: auth } = await sessionUser(supabase);
      if (!auth.user) throw new Error("not signed in");
      const { error: insErr } = await supabase.from("community_comments").insert({
        post_id: postId,
        parent_id: null,
        author_id: auth.user.id,
        body: text,
      });
      if (insErr) throw insErr;
      setCommentDraft("");
      setRoom((r) => (r ? { ...r, discussion_comment_count: r.discussion_comment_count + 1 } : r));
      const { data: cs } = await supabase.rpc("get_post_comments", {
        p_post: postId,
        p_limit: 60,
        p_offset: 0,
      });
      setComments(
        ((cs as Comment[] | null) ?? []).slice().sort((a, b) => b.created_at.localeCompare(a.created_at))
      );
    } catch (e) {
      console.error("replay comment failed", e);
      setToast(
        e instanceof Error && /rate_limited/.test(e.message)
          ? "Slow down — you're commenting too quickly."
          : e instanceof Error && /don't allow/.test(e.message)
            ? e.message
            : "Couldn't post the comment — try again."
      );
    } finally {
      setCommentBusy(false);
    }
  };

  /* ── More replays: the screen shouldn't be a dead end ──────────────
     Recent recorded discussions, this room's field first. */
  type MoreReplay = {
    id: string;
    motion: string;
    topic_key: string | null;
    thumbnail_url: string | null;
    started_at: string | null;
    ended_at: string | null;
    recording_started_at: string | null;
    recording_ended_at: string | null;
    replay_views: number | null;
    host: { id: string; username: string; display_name: string | null; avatar_url: string | null } | null;
  };
  /* Kept with the room it was fetched for: until this room's list is in,
     `more` is null and the column shows its stand-ins. */
  const [moreFor, setMoreFor] = useState<{ room: string; rows: MoreReplay[] } | null>(null);
  const selfId = room?.id ?? null;
  const more = moreFor && moreFor.room === selfId ? moreFor.rows : null;
  const topicKey = room?.topic_key ?? null;
  useEffect(() => {
    if (!selfId) return;
    let alive = true;
    supabase
      .from("debate_rooms")
      .select("id, motion, topic_key, thumbnail_url, started_at, ended_at, recording_started_at, recording_ended_at, replay_views, host:users!debate_rooms_host_id_fkey(id, username, display_name, avatar_url)")
      .eq("status", "ended")
      .eq("is_private", false)
      .not("recording_url", "is", null)
      .eq("recording_visibility", "posted")
      .neq("id", selfId)
      .order("ended_at", { ascending: false })
      .limit(12)
      .then(({ data }) => {
        if (!alive) return;
        // A failed read ends the stand-ins too: an empty list, not a forever-loading column.
        const rows = ((data as unknown as MoreReplay[] | null) ?? []).slice();
        // stable sort: same-field replays first, recency preserved within
        rows.sort((a, b) => Number(b.topic_key === topicKey) - Number(a.topic_key === topicKey));
        setMoreFor({ room: selfId, rows: rows.slice(0, 6) });
      });
    return () => { alive = false; };
  }, [selfId, topicKey, supabase]);

  if (!loaded) {
    return <ReplaySkeleton {...preview} />;
  }

  if (!room) {
    return (
      <div className="dr-root">
        <div className="dr-wrap">
          <div className="dr-empty" style={{ paddingTop: 80 }}>
            This discussion isn&apos;t available.
            <div style={{ marginTop: 16 }}>
              <button className="dr-btn" onClick={() => navigateTo(router, "/")}>
                ← Back to home
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const motion = room.motion || initialRoom?.motion || "Discussion";
  const topic = TOPICS.find((t) => t.key === (room.topic_key ?? initialRoom?.topic_key));
  const recorded = !!room.recording_url;
  const isHost = (!!viewerId && viewerId === room.host?.id) || sampleHost;
  const startMs = room.recording_started_at ?? room.started_at;
  const endMs = room.recording_ended_at ?? room.ended_at;
  const fullMs = startMs && endMs ? new Date(endMs).getTime() - new Date(startMs).getTime() : null;
  /* A trimmed recording is as long as the part kept. */
  const keptMs = !trim || !recorded
    ? fullMs
    : videoEnd !== null
      ? keptLength(trim, videoEnd) * 1000
      : fullMs !== null
        ? Math.max(0, (trim.end !== null ? trim.end * 1000 : fullMs) - (trim.start ?? 0) * 1000)
        : null;
  const durationLabel = keptMs !== null ? fmtDuration(keptMs) : null;
  const when = room.ended_at ?? room.started_at ?? room.created_at;
  const hasTranscript = lines.length > 0;
  const hasChecks = checks.length > 0;
  const showPanel = panelShown && (hasTranscript || hasChecks);
  /* The tab asked for, or the one there is. */
  const tab: "transcript" | "checks" = sideTab === "checks" && hasChecks ? "checks" : hasTranscript ? "transcript" : "checks";
  const showTranscript = showPanel && tab === "transcript";
  const deleted = !recorded && !!room.recording_deleted_at;
  const expiry = recorded ? expiryLabel(room.recording_expires_at) : null;
  /* The buttons with the title open the panel on their tab, or close it. */
  const togglePanel = (which: "transcript" | "checks") => {
    if (showPanel && tab === which) setTranscriptOpen(false);
    else {
      setSideTab(which);
      setTranscriptOpen(true);
    }
  };
  const overlayCheck = liveCheck && !dismissed.has(liveCheck.id) && !playerError ? liveCheck : null;
  /* The picture behind the box only when there's no video: a playing one
     carries its own poster, and a picture under it leaked a faint arc
     along each rounded corner, where the two edges are smoothed
     differently (Jordan, 2026-12-08: "whats with this"). */
  const posterStyle = !recorded && room.thumbnail_url
    ? { backgroundImage: `url(${room.thumbnail_url})`, backgroundSize: "cover", backgroundPosition: "center" }
    : undefined;

  return (
    <div className={`dr-root${theater && recorded ? " is-theater" : ""}`}>
      <div className="dr-wrap">
        {/* As on YouTube: the video, sized so the title, its buttons and
            the start of the discussion are on screen with it; the
            transcript and what to watch next beside it. Theater lays the
            video across the whole width, everything else just below. The
            player never moves in the page (only its place in the grid
            changes), so switching views never restarts it. */}
        <div className={`dr-watch${showPanel || more === null || more.length > 0 ? "" : " dr-watch--solo"}`}>
          <div className="dr-stage">
            <div className="dr-player" style={posterStyle}>
              {recorded ? (
                <>
                  <ReplayPlayer
                    key={playerTry}
                    ref={videoRef}
                    src={recordingUrl}
                    clipRoomId={room.id}
                    clipButton={clipButton}
                    onClipState={setClipState}
                    poster={room.thumbnail_url ?? room.host?.avatar_url ?? undefined}
                    onTimeUpdate={setCurrentTime}
                    onSeeking={() => setUserScrolled(false)}
                    onError={setPlayerError}
                    theater={theater}
                    onTheaterChange={writeTheater}
                    audience={camOn}
                    onAudienceChange={camOffered ? writeCam : undefined}
                    marks={marks}
                    range={range}
                    startAt={openAt}
                    startPending={startPending}
                    autoPlay
                    overlay={
                      <>
                        {/* Mounted even while hidden, so the player knows whether to offer its button. */}
                        {cam?.data && (
                          <RoomCamOverVideo video={videoRef} layout={cam.layout} roomId={roomId} data={cam.data} wallAt={camWallAt} onFits={noteCamFits} shown={camOn} />
                        )}
                        {overlayCheck ? (
                          <FactCheckOverlay
                            key={overlayCheck.id}
                            check={overlayCheck}
                            speaker={nameFor(overlayCheck.speaker_id)}
                            onOpen={openChecks}
                            onDismiss={() => setDismissed((d) => new Set(d).add(overlayCheck.id))}
                          />
                        ) : null}
                      </>
                    }
                    errorFallback={
                      <div className="dr-player-error">
                        <p>This recording couldn&apos;t be loaded. If the discussion has only just ended, it may need another minute.</p>
                        <button type="button" className="dr-btn" onClick={() => setPlayerTry((n) => n + 1)}>
                          Try again
                        </button>
                      </div>
                    }
                    style={{ height: "100%", borderRadius: 0 }}
                  />
                </>
              ) : (
                <div className="dr-player-empty">
                  {room.host && (
                    <UserAvatar username={room.host.username} avatarUrl={room.host.avatar_url} seed={room.host.id} size={56} />
                  )}
                  {hiddenFromMe ? (
                    <>
                      <strong>The host hasn&apos;t posted the recording yet</strong>
                      <span>The discussion is still open.</span>
                    </>
                  ) : deleted ? (
                    <>
                      <strong>The recording has been deleted</strong>
                      <span>{deletedNote(room.recording_deleted_at, room.ended_at)}</span>
                    </>
                  ) : (
                    <>
                      <strong>This discussion wasn&apos;t recorded</strong>
                      <span>
                        {hasTranscript
                          ? "The host didn't stream it, but the stage transcript is here — and the discussion is open."
                          : "The host didn't stream it, and no transcript was captured. The discussion is still open."}
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          <header className="dr-head">
            {/* The host's own recording, not up yet: only they see it, and
                this is where they put it up. */}
            {unposted && recorded && (
              <div className="dr-unposted">
                <Icon name="lock" size={14} />
                <span>
                  {room.recording_visibility === "private"
                    ? "You kept this recording private: only you can see it."
                    : "Only you can see this recording until you post it."}
                </span>
                <button type="button" className="dr-btn primary" onClick={openPost}>
                  Post it
                </button>
              </div>
            )}
            <h1 className="dr-motion">{motion}</h1>
            <div className="dr-meta">
              {/* Views and when it went up come first, the way a video
                  says it; the exact day is the tooltip. */}
              <span className="dr-stats" title={new Date(when).toLocaleDateString([], { year: "numeric", month: "long", day: "numeric" })}>
                {recorded && replayViews !== null ? `${fmtViews(replayViews)} · ` : ""}
                {fmtAgo(when)}
              </span>
              <span className="dr-tag">
                <span className="dr-tag-dot" /> {recorded || hiddenFromMe ? "Past discussion" : deleted ? "Recording deleted" : "Ended · no recording"}
              </span>
              {topic && (
                <span className="dr-chip" style={{ borderColor: `${topic.color}55` }}>
                  <span aria-hidden>{topic.emoji}</span> {topic.label}
                </span>
              )}
              {recorded && durationLabel && (
                <span>
                  <Icon name="video" size={12} /> Recorded · {durationLabel}
                </span>
              )}
              {expiry && (
                <span title={EXPIRY_NOTE}>
                  <Icon name="hourglass" size={12} /> {expiry}
                </span>
              )}
              {!recorded && durationLabel && <span>Lasted {durationLabel}</span>}
              {!!room.viewer_count && (
                <span>{room.viewer_count} watched live</span>
              )}
            </div>
            <div className="dr-byline">
              <div className="dr-people">
                {room.speakers.map((p) => (
                  <a key={p.id} className="dr-person" href={userPath(p.username)}>
                    <UserAvatar username={p.username} avatarUrl={p.avatar_url} seed={p.id} size={22} />
                    <span>{displayName(p)}<VerifiedMark id={p.id} username={p.username} /></span>
                    <span className={`dr-person-role ${p.side ?? ""}`}>
                      {p.role === "host" ? "Host" : p.role === "cohost" ? "Co-host" : p.side ? p.side : "Speaker"}
                    </span>
                  </a>
                ))}
                {room.speakers.length === 0 && room.host && (
                  <a className="dr-person" href={userPath(room.host.username)}>
                    <UserAvatar username={room.host.username} avatarUrl={room.host.avatar_url} seed={room.host.id} size={22} />
                    <span>{displayName(room.host)}<VerifiedMark id={room.host.id} username={room.host.username} /></span>
                    <span className="dr-person-role">Host</span>
                  </a>
                )}
              </div>
              {/* Like, Share and the transcript sit with the title. */}
              <div className="dr-actions">
                {likes && (
                  <button
                    className={`dr-btn dr-like${likes.liked ? " is-on" : ""}`}
                    onClick={toggleLike}
                    disabled={likeBusy}
                    aria-pressed={likes.liked}
                    title={likes.liked ? "Liked" : "Like this discussion"}
                  >
                    <Icon name="thumbs-up" size={13} /> {likes.count > 0 ? likes.count : "Like"}
                  </button>
                )}
                <button className="dr-btn" onClick={() => setSharing(true)} title="Share" aria-haspopup="dialog">
                  <Icon name="share" size={13} /> Share
                </button>
                {sharing && (
                  <ShareSheet
                    path={replayPath(room)}
                    title={room.motion?.trim() || "Discussion"}
                    onClose={() => setSharing(false)}
                  />
                )}
                {/* Beside Share, where it can be seen, not among the
                    player's controls (Jordan, 2026-12-15). */}
                {recorded && (
                  <button
                    className={`dr-btn${clipState === "open" ? " is-on" : ""}`}
                    onClick={() => clipButton.current?.press()}
                    disabled={clipState === "wait" || !!playerError}
                    aria-pressed={clipState === "open"}
                    title={clipState === "open" ? "Close the clip editor" : "Clip this moment"}
                  >
                    <Icon name="scissors" size={13} /> Clip
                  </button>
                )}
                {/* The host changes what's posted: title, description, trim. */}
                {recorded && !unposted && isHost && (
                  <button className="dr-btn" onClick={openPost} title="Change the title, description or trim">
                    <Icon name="pencil" size={13} /> Edit
                  </button>
                )}
                {/* And deletes it, posted or not, from where they'd look
                    for that: it asks first (the post screen's question). */}
                {recorded && isHost && (
                  <button className="dr-btn" onClick={openDelete} title="Delete this recording for good" aria-haspopup="dialog">
                    <Icon name="trash" size={13} /> Delete
                  </button>
                )}
                {recorded && hasChecks && (
                  <button
                    className={`dr-btn${showPanel && tab === "checks" ? " is-on" : ""}`}
                    onClick={() => togglePanel("checks")}
                    aria-expanded={showPanel && tab === "checks"}
                    title={showPanel && tab === "checks" ? "Hide the fact checks" : "What was said, checked"}
                  >
                    <Icon name="scale" size={13} /> Fact checks · {checks.length}
                  </button>
                )}
                {recorded && hasTranscript && (
                  <button
                    className={`dr-btn${showTranscript ? " is-on" : ""}`}
                    onClick={() => togglePanel("transcript")}
                    aria-expanded={showTranscript}
                    title={showTranscript ? "Hide the transcript" : "Show the transcript"}
                  >
                    <Icon name="file-text" size={13} /> {showTranscript ? "Hide transcript" : "Transcript"}
                  </button>
                )}
              </div>
            </div>
            <ReplayDescription
              roomId={room.id}
              about={about}
              canEdit={!!viewerId && viewerId === room.host?.id}
              onSaved={setAbout}
            />
          </header>

          {/* Just comments, as under a video (Jordan, 2026-12-08: "more
              simple just comments with a small area"): the count, a small
              box to write in, then what people said — no card, no
              formatting strip. They land in the room's community thread,
              where replies and votes live ("Start a thread" / "Open full
              thread"). */}
          <section className="dr-discussion">
            <div className="dr-section-head">
              <h2 className="dr-comments-title">
                {room.discussion_comment_count > 0
                  ? `${room.discussion_comment_count} ${room.discussion_comment_count === 1 ? "comment" : "comments"}`
                  : "Comments"}
              </h2>
              {/* Always there: a past discussion can still start its
                  thread (Jordan, 2026-12-08), created on first open. */}
              <button className="dr-btn dr-thread-btn" onClick={openDiscussion} disabled={discussBusy}>
                <Icon name="message-square" size={13} />
                {discussBusy ? "Opening…" : room.discussion_post_id ? "Open full thread" : "Start a thread"}
              </button>
            </div>

            <div className="flex gap-2 items-end cm-composer-row dr-composer">
              <span className="relative flex-1 min-w-0">
                <RichEditor
                  compact
                  toolbar={false}
                  value={commentDraft}
                  onChange={setCommentDraft}
                  placeholder={signedIn ? "Add a comment…" : "Sign in to comment"}
                  onSubmit={() => { void submitReplayComment(); }}
                  mentions={!!signedIn}
                  onFocus={() => { if (signedIn === false) window.location.href = "/login"; }}
                />
              </span>
              <button
                onClick={() => { void submitReplayComment(); }}
                disabled={commentBusy || !commentDraft.trim()}
                className="cm-send dr-comment-send cursor-pointer text-[12.5px] shrink-0 off-solid disabled:cursor-default"
              >
                {commentBusy ? "Posting…" : "Comment"}
              </button>
            </div>

            {comments.length > 0 && (
              <div className="cm-thread dr-thread">
                {comments.map((c) => (
                  <div key={c.id} className="cm-node cm-node--root">
                    <div className="cm-comment">
                      <div className="cm-head">
                        <span className="cm-avatar">
                          <UserAvatar size={24} username={c.author_username} avatarUrl={avatars[c.author_id ?? ""] ?? null} seed={c.author_id ?? c.author_username} />
                        </span>
                        <span className="cm-author">@{c.author_username}<VerifiedMark id={c.author_id} username={c.author_username} /></span>
                        <span className="cm-time">· {timeAgo(c.created_at)}</span>
                      </div>
                      <div className="cm-body"><RichText text={c.body} /></div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>


          <div className="dr-side">
            {showPanel && (
            <aside className="dr-panel" ref={panelRef}>
              <div className="dr-panel-head">
                {hasChecks && hasTranscript ? (
                  <div className="dr-tabs" role="tablist" aria-label="Beside the video">
                    <button role="tab" aria-selected={tab === "checks"} className={`dr-tab${tab === "checks" ? " is-on" : ""}`} onClick={() => setSideTab("checks")}>
                      Fact checks · {checks.length}
                    </button>
                    <button role="tab" aria-selected={tab === "transcript"} className={`dr-tab${tab === "transcript" ? " is-on" : ""}`} onClick={() => setSideTab("transcript")}>
                      Transcript
                    </button>
                  </div>
                ) : (
                  <span className="dr-panel-title">
                    {tab === "checks" ? `Fact checks · ${checks.length}` : `Transcript${lines.length ? ` · ${lines.length}` : ""}`}
                  </span>
                )}
                {showTranscript && hasTranscript && (
                  <label className="dr-search">
                    <Icon name="search" size={12} />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search the transcript"
                      aria-label="Search the transcript"
                    />
                  </label>
                )}
              </div>
              <div className="dr-panel-body">
              {tab === "checks" ? (
                <div className="fc-list" ref={checksRef}>
                  {checks.map((c) => (
                    <FactCheckItem
                      key={c.id}
                      check={c}
                      speaker={nameFor(c.speaker_id)}
                      time={fmtClock(videoOffset(c.offset_seconds))}
                      current={c.id === liveCheckId}
                      onSeek={recorded && !playerError && playable(c.offset_seconds) ? () => seekTo(c.offset_seconds) : undefined}
                      itemRef={(el) => {
                        if (el) checkRefs.current.set(c.id, el);
                        else checkRefs.current.delete(c.id);
                      }}
                    />
                  ))}
                </div>
              ) : (
              <div
                className="dr-transcript"
                ref={transcriptRef}
                onWheel={scrolledByHand}
                onTouchMove={scrolledByHand}
              >
                {!hasTranscript && (
                  <div className="dr-empty">
                    No transcript for this discussion.
                    <br />
                    Transcripts are captured when speakers have live listening on.
                  </div>
                )}
                {hasTranscript && filtered.length === 0 && (
                  <div className="dr-empty">Nothing matches &ldquo;{query}&rdquo;.</div>
                )}
                {filtered.map((l) => {
                  /* Timed past the end of the video: shown, but nothing to play. */
                  const afterEnd = recorded && l.offset_seconds !== null && !playable(l.offset_seconds);
                  const canSeek = recorded && l.offset_seconds !== null && !playerError && !afterEnd;
                  const lineChecks = checksOnLine.get(l.id) ?? [];
                  const q = query.trim();
                  return (
                    <div
                      key={l.id}
                      ref={(el) => {
                        if (el) lineRefs.current.set(l.id, el);
                        else lineRefs.current.delete(l.id);
                      }}
                      className={`dr-line${canSeek ? " seekable" : ""}${l.id === currentId ? " current" : ""}`}
                      onClick={canSeek ? () => seekTo(l.offset_seconds!) : undefined}
                      role={canSeek ? "button" : undefined}
                      title={canSeek ? "Jump to this moment" : afterEnd ? "This line's time is past the end of the recording" : undefined}
                    >
                      <UserAvatar username={l.username} avatarUrl={l.avatar_url} seed={l.user_id ?? l.username} size={24} />
                      <div>
                        <div className="dr-line-name">{displayName(l)}<VerifiedMark id={l.user_id} username={l.username} /></div>
                        <div className="dr-line-text">
                          {q ? highlight(l.content, q) : <MarkedLine text={l.content} checks={lineChecks} />}
                        </div>
                        {lineChecks.map((c) => <InlineCheck key={c.id} check={c} />)}
                      </div>
                      <span className="dr-line-time">
                        {afterEnd
                          ? "–"
                          : l.offset_seconds !== null
                            ? fmtClock(videoOffset(l.offset_seconds))
                            : new Date(l.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                      </span>
                    </div>
                  );
                })}
              </div>
              )}
              </div>
              {tab === "checks" && <p className="fc-note">{FACT_CHECK_NOTE}</p>}
              {recorded && (
                <button className="dr-panel-close" onClick={() => setTranscriptOpen(false)} aria-label="Hide the panel" title="Hide">
                  <Icon name="x" size={14} />
                </button>
              )}
            </aside>
            )}
            {more === null ? <MoreSkeleton /> : more.length > 0 && (
              <section className="dr-more">
                <div className="dr-section-head">
                  <div>
                    <h2 className="dr-section-title">More past discussions</h2>
                  </div>
                </div>
                <div className="dr-more-grid">
                  {more.map((m) => {
                    const length = replayLength(m);
                    return (
                      <Link key={m.id} className="dr-more-card" href={replayPath(m)} onClick={progressOnClick}>
                        <div className="dr-more-thumb">
                          {m.thumbnail_url || m.host?.avatar_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={(m.thumbnail_url || m.host?.avatar_url)!} alt="" />
                          ) : (
                            <span className="dr-more-thumb-fallback">
                              <Icon name="play" size={18} />
                            </span>
                          )}
                          {length && <span className="dr-more-length">{length}</span>}
                        </div>
                        <div className="dr-more-motion">{m.motion}</div>
                        <div className="dr-more-meta">
                          {m.host && (
                            <span className="dr-more-host">
                              {displayName(m.host)}<VerifiedMark id={m.host.id} username={m.host.username} />
                            </span>
                          )}
                          <span>{fmtViews(m.replay_views)} · {fmtAgo(m.ended_at ?? m.started_at)}</span>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
      {toast && (
        <div className="dr-toast" role="status">
          {toast}
        </div>
      )}
      {postFrom && recorded && (
        <RecordingPostScreen
          room={room}
          about={about}
          from={postFrom}
          startAt={postDelete ? "delete" : undefined}
          onClose={() => { setPostFrom(null); setPostDelete(false); }}
          onDeleted={() => {
            /* Gone for good: the page says so where the video was, and
               the transcript and fact checks that went with it leave
               the page too (they were only still here in memory). */
            setRoom((cur) =>
              cur ? { ...cur, recording_url: null, has_recording: false, recording_deleted_at: new Date().toISOString() } : cur
            );
            setLines([]);
            setChecks([]);
            setToast("Recording deleted");
          }}
          onSaved={(r) => {
            setRoom((cur) =>
              cur
                ? {
                    ...cur,
                    motion: r.motion,
                    recording_visibility: r.visibility,
                    recording_trim_start: r.trim_start,
                    recording_trim_end: r.trim_end,
                    recording_cam: r.cam,
                  }
                : cur
            );
            setAbout(r.about);
            setToast(r.visibility === "posted" ? (unposted ? "Posted" : "Saved") : "Kept private");
          }}
        />
      )}
    </div>
  );
}
