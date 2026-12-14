"use client";

/* News tab — the day's headlines, each one a tap from a conversation.

   The ranked feed from /api/news: major stories as picture cards, the
   rest as smaller ones. On every story, the questions drafted from it
   (a headline reports; a question has two sides), each with the number
   of people waiting in its line: a tap opens the queue on that question
   with the side still to pick. Above them, any room already talking
   about the story (live, or a posted recording), and under them the
   outlet's own article and "Start a discussion".

   Today's Motion and the curated topics are news_topics rows; the table
   has been empty since it was made, and with no rows neither section is
   drawn, nor is anything asked on their behalf beyond the one read. */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import useScrollMemory from "@/lib/useScrollMemory";
import { createClient } from "@/lib/supabase-browser";
import { expandQueue, openQueue, useQueue } from "@/lib/queue";
import { Icon } from "@/components/icons";
import useEscapeClose from "@/lib/useEscapeClose";
import type { SeedNewsItem } from "@/lib/seed-content";
import { useRouter } from "next/navigation";
import { requestCreate } from "@/components/GlobalActions";
import { navigateTo } from "@/lib/progress";
import { outletIcon } from "@/lib/outlets";
import { topicFor } from "@/lib/news";
import { MOTION_SHAPES, type DraftedMotion } from "@/lib/motions";
import { questionsFor, roomsFor, sameWords, type AskedTopic, type RoomRow, type StoryQuestion, type StoryRoom, type TopicLine } from "@/lib/newsTies";
import { replayPath, roomPath } from "@/lib/urls";

interface Props {
  /** Always open as a route; false only when hosted as an overlay. */
  open?: boolean;
  /** Leaving the page; by default, home. */
  onClose?: () => void;
  /** "Discuss this": by default, the site-wide create modal. */
  onStartDebate?: (motion: string, topicKey: string) => void;
}

const card: React.CSSProperties = {
  background: "#000",
  border: "var(--edge)",
  borderRadius: 12,
};

type Source = { name: string; domain: string };
type Story = {
  id: string;
  headline: string;
  url: string | null;
  publishedAt: string | null;
  sources: Source[];
  imageUrl?: string | null;
  summary?: string | null;
  category?: string | null;
  major?: boolean;
  /** Drafted questions: absent until a draft is kept, empty for a story with no side to take. */
  motions?: DraftedMotion[];
};

/* Who is waiting and what is on, asked again this often while the page is in view. */
const TIES_EVERY_MS = 30_000;
/* A recording is tied to a story for as long as the story could be in the feed. */
const RECORDINGS_WITHIN_MS = 7 * 24 * 60 * 60_000;
const ROOM_COLS = "id, motion, status, viewer_count, thumbnail_url, recording_url, recording_visibility, recording_deleted_at, recording_started_at, recording_ended_at, started_at, ended_at";
type Ties = { lines: TopicLine[]; asked: AskedTopic[]; rooms: RoomRow[] };
const NO_TIES: Ties = { lines: [], asked: [], rooms: [] };
const NONE: { questions: StoryQuestion[]; rooms: StoryRoom[] } = { questions: [], rooms: [] };


/* NewsData timestamps arrive as "YYYY-MM-DD HH:MM:SS" in UTC. */
function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
  if (!Number.isFinite(t)) return "";
  const m = Math.max(1, Math.round((Date.now() - t) / 60000));
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

function Outlets({ sources, max = 3 }: { sources: Source[]; max?: number }) {
  return (
    <span className="inline-flex items-center gap-2 flex-wrap">
      {sources.slice(0, max).map((src) => (
        <span key={src.name} className="inline-flex items-center gap-1">
          {src.domain && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={outletIcon(src.domain)}
              alt=""
              width={12}
              height={12}
              style={{ borderRadius: 3, opacity: 0.85 }}
            />
          )}
          <span className="text-[10.5px]" style={{ color: "#8b8b94" }}>{src.name}</span>
        </span>
      ))}
      {sources.length > max && <span className="text-[10.5px]" style={{ color: "#7f7f89" }}>+{sources.length - max}</span>}
    </span>
  );
}

/* Solid pill language, matching the queue board's Join buttons: outline
   pill for the outbound link, solid blue for the primary action, solid
   purple for queueing. */
const readBtn: React.CSSProperties = {
  border: "var(--edge-strong)", background: "transparent", color: "#e5e5ec",
  borderRadius: 999, padding: "8px 14px", fontSize: 12, fontWeight: 500,
  cursor: "pointer", fontFamily: "inherit",
  textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
  textAlign: "center", display: "block",
};
const queueBtn: React.CSSProperties = {
  border: "none", background: "#6d55c8", color: "#fff",
  borderRadius: 999, padding: "9px 14px", fontSize: 12, fontWeight: 600,
  cursor: "pointer", fontFamily: "inherit",
  whiteSpace: "nowrap", textAlign: "center", display: "block", width: "100%",
};
const discussBtn: React.CSSProperties = {
  border: "none", background: "#2f7fe0", color: "#fff",
  borderRadius: 999, padding: "9px 14px", fontSize: 12, fontWeight: 600,
  cursor: "pointer", fontFamily: "inherit",
  whiteSpace: "nowrap", textAlign: "center", display: "block", width: "100%",
};
const sectionLabel: React.CSSProperties = { color: "#9a9aa4", fontSize: 12, fontWeight: 600, margin: "0 0 10px" };

const shapeLabel = (q: StoryQuestion) =>
  q.shape ? MOTION_SHAPES.find((s) => s.key === q.shape)?.label ?? "" : "From a reader";

/* The rooms already talking about a story: one tap into a live one, or
   to a posted recording. */
function Rooms({ rooms, headline }: { rooms: StoryRoom[]; headline: string }) {
  if (rooms.length === 0) return null;
  return (
    <div className="news-rooms">
      {rooms.slice(0, 2).map((r) => (
        <Link key={r.id} href={r.live ? roomPath(r) : replayPath(r)} className="news-room">
          <span className="news-room-what">
            {r.live ? (
              <><span className="feed-live-dot" aria-hidden="true" style={{ marginRight: 6 }} />Live now · {r.watching} watching</>
            ) : (
              <>Recording{r.minutes ? ` · ${r.minutes} min` : ""}</>
            )}
          </span>
          {sameWords(r.motion) !== sameWords(headline) && <span className="news-room-motion">{r.motion}</span>}
          <span className={r.live ? "news-room-go is-live" : "news-room-go"}>{r.live ? "Join" : "Watch"}</span>
        </Link>
      ))}
    </div>
  );
}

/* The questions on a story. A tap on one opens the queue on it, side
   still to pick; "Ask your own" opens the queue at the writing step. */
function Questions({ story, list, mine, onPick, onAsk }: {
  story: Story;
  list: StoryQuestion[];
  mine: (q: StoryQuestion) => boolean;
  onPick: (q: StoryQuestion) => void;
  onAsk: () => void;
}) {
  /* Nothing drafted yet: the queue drafts on the tap, as it did before. */
  if (!Array.isArray(story.motions) && list.length === 0) {
    return <button type="button" onClick={onAsk} style={queueBtn}>Queue a conversation</button>;
  }
  return (
    <div className="news-qs">
      <p className="news-qs-head">{list.length > 0 ? "Take a side" : "No side to take on this one"}</p>
      {list.map((q) => {
        const waiting = mine(q) ? "You’re in line" : q.waiting > 0 ? `${q.waiting} in line` : "";
        return (
          <button
            key={q.text}
            type="button"
            className="news-q"
            onClick={() => onPick(q)}
            title={q.waiting > 0 ? `${q.pro} for · ${q.con} against` : undefined}
          >
            <span className="news-q-shape">{shapeLabel(q)}</span>
            <span className="news-q-text">{q.text}</span>
            {waiting && (
              <span className={mine(q) ? "news-q-line is-mine" : "news-q-line"}>
                <span className="news-q-dot" aria-hidden="true" />
                {waiting}
              </span>
            )}
            <Icon name="chevron-right" size={14} className="news-q-go" />
          </button>
        );
      })}
      <button type="button" className="news-q-own" onClick={onAsk}>
        <Icon name="pencil" size={12} /> Ask your own question
      </button>
    </div>
  );
}

function resetCountdown(): string {
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const mins = Math.floor((midnight.getTime() - now.getTime()) / 60000);
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export default function NewsPage({ open = true, onClose, onStartDebate: startDebate }: Props) {
  const router = useRouter();
  const close = onClose ?? (() => navigateTo(router, "/"));
  const onStartDebate = startDebate ?? ((motion: string, topic: string) => requestCreate({ motion, topic }));
  const [supabase] = useState(() => createClient());
  // Empty until real news_topics rows exist — no fabricated headlines.
  const [items, setItems] = useState<SeedNewsItem[]>([]);
  const [daily, setDaily] = useState<{ motion: string; proVotes: number; conVotes: number } | null>(null);
  const [dailyId, setDailyId] = useState<string | null>(null);
  const [voted, setVoted] = useState<"pro" | "con" | null>(null);
  const [liveNow, setLiveNow] = useState(0);
  const [stories, setStories] = useState<Story[] | null>(null); // null = loading
  const [ties, setTies] = useState<Ties>(NO_TIES);

  /* Live ranked feed — never renders sample data. */
  useEffect(() => {
    if (!open) return;
    let alive = true;
    fetch("/api/news")
      .then((r) => r.json())
      .then((j) => { if (alive) setStories(j.sample ? [] : (j.stories ?? [])); })
      .catch(() => { if (alive) setStories([]); });
    return () => { alive = false; };
  }, [open]);
  const majors = useMemo(() => (stories ?? []).filter((s) => s.major), [stories]);
  const rest = useMemo(() => (stories ?? []).filter((s) => !s.major), [stories]);

  /* The queue panel (lib/queue.ts) owns queueing; a story opens it. */
  const queue = useQueue();
  const storyOf = (st: Story) => ({ headline: st.headline, summary: st.summary ?? null, category: st.category ?? null });
  /* At the question step: the drafted questions again, or your own words. */
  const queueUp = (st: Story) => openQueue({
    id: null, question: st.headline, topicKey: topicFor(st.category), queueCount: 0, sourceUrl: st.url,
    story: storyOf(st),
  });
  /* Waiting on it already: by what the database last said, or by what
     this tab did a moment ago. */
  const mine = (q: StoryQuestion) => q.mine || queue.entries.some((e) => sameWords(e.question) === sameWords(q.text));
  /* A question straight from the card: the panel opens with it picked
     and the side still to choose. Joined by its words (id null), as
     every question from a story is, so "Another question about this
     story" in the panel can't carry this one's line to the next. */
  const takeSide = (st: Story, q: StoryQuestion) => {
    if (mine(q)) { expandQueue(); return; }
    openQueue({
      id: null, question: q.text, topicKey: topicFor(st.category),
      queueCount: q.waiting, proCount: q.pro, conCount: q.con, sourceUrl: st.url,
      story: storyOf(st), framed: true,
    });
  };

  /* ── What is going on around each story ──
     Who is waiting on which question (get_debate_topics), the questions
     people queued on from these articles (debate_topics.source_url),
     and the rooms that could be about them: live ones, and recordings
     of the last week. Three small reads, again every half minute while
     the page is in view and whenever this account's own lines change. */
  const urls = useMemo(() => (stories ?? []).map((s) => s.url).filter((u): u is string => !!u), [stories]);
  const waitingOn = queue.entries.map((e) => e.topicId).join(",");
  useEffect(() => {
    if (!open || urls.length === 0) return;
    let alive = true;
    const load = async () => {
      if (document.visibilityState !== "visible") return;
      const since = new Date(Date.now() - RECORDINGS_WITHIN_MS).toISOString();
      const [lines, asked, live, recorded] = await Promise.all([
        supabase.rpc("get_debate_topics"),
        supabase.from("debate_topics").select("id, question, source_url").in("source_url", urls),
        supabase.from("debate_rooms").select(ROOM_COLS).eq("status", "live").eq("is_private", false).limit(60),
        supabase.from("debate_rooms").select(ROOM_COLS).eq("status", "ended").eq("is_private", false)
          .not("recording_url", "is", null).is("recording_deleted_at", null)
          .gte("ended_at", since).order("ended_at", { ascending: false }).limit(60),
      ]);
      if (!alive) return;
      setTies({
        lines: (lines.data ?? []) as TopicLine[],
        asked: (asked.data ?? []) as AskedTopic[],
        rooms: [...((live.data ?? []) as RoomRow[]), ...((recorded.data ?? []) as RoomRow[])],
      });
    };
    void load();
    const beat = setInterval(() => void load(), TIES_EVERY_MS);
    const seen = () => void load();
    document.addEventListener("visibilitychange", seen);
    return () => { alive = false; clearInterval(beat); document.removeEventListener("visibilitychange", seen); };
  }, [open, urls, supabase, waitingOn]);
  const tied = useMemo(
    () => new Map((stories ?? []).map((st) => [st.id, {
      questions: questionsFor(st, ties.lines, ties.asked),
      rooms: roomsFor(st, ties.rooms, ties.asked),
    }])),
    [stories, ties],
  );

  /* Friends lists show "In queue" while we wait — clear it on unmount. */
  /* A hero tap on a phone arrives with ?story=<id>: scroll that card
     into view and ring it for a moment, then drop the param. */
  useEffect(() => {
    if (!stories || stories.length === 0) return;
    let id: string | null = null;
    try { id = new URLSearchParams(window.location.search).get("story"); } catch {}
    if (!id) return;
    const el = document.querySelector<HTMLElement>(`[data-story-id="${CSS.escape(id)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.classList.add("news-story--hit");
    const t = setTimeout(() => el.classList.remove("news-story--hit"), 3600);
    try { window.history.replaceState(null, "", window.location.pathname); } catch {}
    return () => clearTimeout(t);
  }, [stories]);


  /* Vote is local immediately; persisted via RPC when the daily motion is a
     real news_topics row (i.e. after the migration seeds one). */
  const castVote = (side: "pro" | "con") => {
    if (voted) return;
    setVoted(side);
    if (dailyId) supabase.rpc("vote_news_topic", { p_topic_id: dailyId, p_side: side });
  };

  /* Live debates on the platform right now → jump to the Explore live list. */
  const watchLive = () => { navigateTo(router, "/explore"); };

  useEffect(() => {
    if (!open) return;
    (async () => {
      const { data, error } = await supabase
        .from("news_topics")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(12);
      if (error || !data?.length) return; // no curated rows: neither section is drawn
      const dailyRow = data.find((d) => d.is_daily_motion);
      if (dailyRow) {
        setDailyId(dailyRow.id);
        setDaily({
          motion: dailyRow.suggested_motion,
          proVotes: dailyRow.pro_votes,
          conVotes: dailyRow.con_votes,
        });
        /* How many discussions are live, shown beside the day's motion
           and nowhere else: not counted when there isn't one. */
        const { count } = await supabase
          .from("debate_rooms")
          .select("*", { count: "exact", head: true })
          .eq("status", "live");
        setLiveNow(count ?? 0);
      }
      const rest = data.filter((d) => !d.is_daily_motion);
      if (rest.length) {
        setItems(
          rest.map((d) => ({
            id: d.id,
            headline: d.headline,
            topicKey: d.topic_key,
            topicLabel: d.topic_key,
            dotColor: "#4a9eff",
            when: new Date(d.created_at).toLocaleDateString(),
            suggestedMotion: d.suggested_motion,
            liveCount: 0,
          }))
        );
      }
    })();
  }, [open, supabase]);

  useEscapeClose(open, close);

  /* Your place, back where it was after opening a story. */
  const pageRef = useRef<HTMLDivElement>(null);
  useScrollMemory("agora:news-scroll", "news", pageRef, open && stories !== null);

  const pct = useMemo(() => {
    if (!daily) return { pro: 50, total: 0 };
    const pro = daily.proVotes + (voted === "pro" ? 1 : 0);
    const con = daily.conVotes + (voted === "con" ? 1 : 0);
    const total = pro + con || 1;
    return { pro: Math.round((pro / total) * 100), total };
  }, [daily, voted]);

  const today = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric" }).toUpperCase();

  if (!open) return null;

  return (
    <div
      ref={pageRef}
      className="fixed overflow-y-auto shell-page news-page"
      style={{
        top: "var(--nav-height)",
        left: "calc(var(--sidebar-width) + 12px)",
        right: 0,
        bottom: 0,
        zIndex: 50,
        fontFamily: "'DM Sans', sans-serif",
      }}
    >
      {/* Inline spacing on purpose: this renders inside the MVP shell,
          whose CSS reset out-cascades Tailwind spacing utilities (and
          arbitrary ones like max-w-[1280px] silently fail there). */}
      {/* Same frame as Communities / Feed: 1440 wide, the same
          gutters (12px on phones via .shell-page-inner), title top-left. */}
      <div className="shell-page-inner" style={{ maxWidth: 1800, margin: 0, padding: "20px 24px 40px", boxSizing: "border-box" }}>
        <div className="page-head news-head">
          <h1 className="page-title">News</h1>
          <span className="text-[12px] news-sub" style={{ color: "#8b8b94" }}>Headlines, and the questions to take a side on</span>
          <span className="text-[12px] ml-auto whitespace-nowrap news-date" style={{ color: "#8b8b94" }}>
            {new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
          </span>
        </div>

        {/* Today's Motion — only when a real news_topics daily row exists */}
        {daily && (
        <div style={{ background: "linear-gradient(135deg,#c9a44a,#5b4a86 50%,#2c5382)", padding: 1, borderRadius: 15, marginBottom: 16 }}>
          <div style={{ background: "linear-gradient(135deg,#1a1200 0%,#12101a 60%,#0d0d12 100%)", borderRadius: 14, padding: 18 }}>
            <div className="flex justify-between items-start mb-2.5">
              <span
                className="text-[10px] font-medium px-2.5 py-0.5 rounded-full"
                style={{ background: "#ffb700", color: "#1a0e00", letterSpacing: 1 }}
              >
                <Icon name="sun" size={11} /> TODAY&apos;S MOTION · {today}
              </span>
              <span className="text-[11px]" style={{ color: "#8b8b94" }}>resets in {resetCountdown()}</span>
            </div>
            <p className="m-0 mb-2.5" style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 21, color: "#f7f3e8" }}>
              &quot;{daily?.motion}&quot;
            </p>
            <div className="flex items-center gap-3 mb-3 flex-wrap">
              <div style={{ flex: 1, maxWidth: 300 }}>
                <div className="flex justify-between text-[10px] mb-1">
                  <span style={{ color: "#f4d47c" }}>Agree {pct.pro}%</span>
                  <span style={{ color: "#85b7eb" }}>Disagree {100 - pct.pro}%</span>
                </div>
                <div className="flex overflow-hidden" style={{ height: 5, borderRadius: 3 }}>
                  <div style={{ width: `${pct.pro}%`, background: "linear-gradient(90deg,#f7e3a0,#d9a238)" }} />
                  <div style={{ width: `${100 - pct.pro}%`, background: "linear-gradient(90deg,#2563eb,#60a5fa)" }} />
                </div>
              </div>
              <span className="text-[11px]" style={{ color: "#9a9aa2" }}>
                {pct.total.toLocaleString()} votes
                {liveNow > 0 && <> · <span style={{ color: "#f09595" }}><span className="feed-live-dot" aria-hidden="true" style={{ marginRight: 5 }} />{liveNow} discussion{liveNow === 1 ? "" : "s"} live</span></>}
              </span>
            </div>
            <div className="flex gap-2.5 flex-wrap">
              <button
                onClick={() => daily && onStartDebate(daily.motion, "politics-ethics")}
                className="cursor-pointer text-[12px] font-medium px-4 py-1.5 rounded-lg border-none"
                style={{ background: "#ffb700", color: "#1a0e00" }}
              >
                <Icon name="sparkles" size={12} /> Discuss this now
              </button>
              <button
                onClick={() => castVote("pro")}
                className="cursor-pointer text-[12px] px-4 py-1.5 rounded-lg"
                style={{ border: voted === "pro" ? "0.5px solid #d9a238" : "0.5px solid #3a3a42", color: voted === "pro" ? "#f4d47c" : "#e5e5ec", background: "transparent" }}
              >
                Agree
              </button>
              <button
                onClick={() => castVote("con")}
                className="cursor-pointer text-[12px] px-4 py-1.5 rounded-lg"
                style={{ border: voted === "con" ? "0.5px solid #2c5382" : "0.5px solid #3a3a42", color: voted === "con" ? "#85b7eb" : "#e5e5ec", background: "transparent" }}
              >
                Disagree
              </button>
              {liveNow > 0 && (
                <button
                  onClick={watchLive}
                  className="cursor-pointer text-[12px] px-4 py-1.5 rounded-lg"
                  style={{ border: "0.5px solid #3a3a42", color: "#e5e5ec", background: "transparent" }}
                >
                  <Icon name="play" size={11} style={{ fill: "currentColor" }} /> Watch live
                </button>
              )}
            </div>
          </div>
        </div>
        )}

        {/* ── Major stories: image cards ── */}
        {stories === null ? (
          <p className="text-[12px] px-1" style={{ color: "#7f7f89" }}>Loading headlines…</p>
        ) : stories.length === 0 ? (
          <div className="px-4 py-8 text-center" style={card}>
            <p className="m-0 mb-1 text-[13px]" style={{ color: "#f5f5f0" }}>No headlines right now</p>
            <p className="m-0 text-[11px]" style={{ color: "#8b8b94" }}>
              The news feed is off until a provider is configured.
            </p>
          </div>
        ) : (
          <>
            {majors.length > 0 && (
              <>
                <p style={sectionLabel}>Major stories</p>
                <div className="grid mb-6 news-major-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(340px, 100%), 1fr))", gap: 16 }}>
                  {majors.map((st) => {
                    const t = tied.get(st.id) ?? NONE;
                    return (
                      <div key={st.id} data-story-id={st.id} className="news-story flex flex-col overflow-hidden" style={card}>
                        <div style={{ aspectRatio: "16 / 9", background: "#000", position: "relative", overflow: "hidden" }}>
                          {st.imageUrl && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={st.imageUrl}
                              alt=""
                              loading="lazy"
                              onError={(e) => { e.currentTarget.style.display = "none"; }}
                              style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", objectPosition: "center 30%" }}
                            />
                          )}
                        </div>
                        <div className="flex flex-col gap-2.5 flex-1" style={{ padding: "16px 18px 18px" }}>
                          <p className="m-0 text-[17px]" style={{ color: "#f5f5f0", fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, lineHeight: 1.25 }}>
                            {st.headline}
                          </p>
                          {st.summary && (
                            <p className="m-0 text-[13px]" style={{ color: "#a9a9b4", lineHeight: 1.5, display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                              {st.summary}
                            </p>
                          )}
                          <div className="flex items-center gap-2 flex-wrap">
                            <Outlets sources={st.sources} />
                            {st.publishedAt && <span className="text-[10.5px]" style={{ color: "#7f7f89" }}>· {timeAgo(st.publishedAt)}</span>}
                          </div>
                          <Rooms rooms={t.rooms} headline={st.headline} />
                          <Questions story={st} list={t.questions} mine={mine} onPick={(q) => takeSide(st, q)} onAsk={() => queueUp(st)} />
                          <div className="news-actions" style={{ marginTop: "auto" }}>
                            {st.url && (
                              <a href={st.url} target="_blank" rel="noopener noreferrer" style={readBtn}>Read at {st.sources[0]?.name ?? "source"} ↗</a>
                            )}
                            <button type="button" onClick={() => onStartDebate(st.headline, topicFor(st.category))} style={discussBtn}>
                              Start a discussion
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {/* ── More headlines: smaller cards, the same parts ── */}
            {rest.length > 0 && (
              <>
                <p style={sectionLabel}>More headlines</p>
                <div className="grid mb-6 news-more-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(480px, 100%), 1fr))", gap: 12 }}>
                  {rest.map((st) => {
                    const t = tied.get(st.id) ?? NONE;
                    return (
                      <div key={st.id} data-story-id={st.id} className="news-story flex flex-col gap-2.5" style={{ ...card, padding: "14px 18px 16px" }}>
                        <div className="flex items-start gap-3.5">
                          {st.imageUrl && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={st.imageUrl}
                              alt=""
                              className="shrink-0"
                              loading="lazy"
                              onError={(e) => { e.currentTarget.style.display = "none"; }}
                              style={{ width: 72, height: 72, borderRadius: 10, objectFit: "cover" }}
                            />
                          )}
                          <div className="flex-1 min-w-0">
                            <p className="m-0 text-[15px]" style={{ color: "#f5f5f0", fontWeight: 600, lineHeight: 1.35 }}>{st.headline}</p>
                            <p className="m-0 mt-1 flex items-center gap-2 flex-wrap">
                              <Outlets sources={st.sources} max={2} />
                              {st.publishedAt && <span className="text-[10.5px]" style={{ color: "#7f7f89" }}>· {timeAgo(st.publishedAt)}</span>}
                            </p>
                          </div>
                        </div>
                        <Rooms rooms={t.rooms} headline={st.headline} />
                        <Questions story={st} list={t.questions} mine={mine} onPick={(q) => takeSide(st, q)} onAsk={() => queueUp(st)} />
                        <div className="news-actions" style={{ marginTop: "auto" }}>
                          {st.url && (
                            <a href={st.url} target="_blank" rel="noopener noreferrer" style={readBtn}>Read at {st.sources[0]?.name ?? "source"} ↗</a>
                          )}
                          <button type="button" onClick={() => onStartDebate(st.headline, topicFor(st.category))} style={discussBtn}>
                            Start a discussion
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </>
        )}

        {/* ── Curated topics (news_topics rows with suggested motions) ── */}
        {items.length > 0 && (
          <>
            <p className="m-0 mb-2 text-[10px] font-semibold" style={{ color: "#8b8b94", letterSpacing: "0.08em" }}>DISCUSSION TOPICS</p>
            <div className="flex flex-col gap-2.5">
              {items.map((n) => (
                <div key={n.id} className="flex items-center gap-3.5 px-4 py-3" style={card}>
                  <span className="shrink-0" style={{ width: 9, height: 9, borderRadius: "50%", background: n.dotColor }} />
                  <div className="flex-1 min-w-0">
                    <p className="m-0 text-[13px]" style={{ color: "#f5f5f0" }}>{n.headline}</p>
                    <p className="m-0 text-[10px]" style={{ color: "#8b8b94" }}>
                      {n.topicLabel} · {n.when} · suggested motion:{" "}
                      <span style={{ color: "#c9b06a" }}>&quot;{n.suggestedMotion}&quot;</span>
                    </p>
                  </div>
                  <button onClick={() => onStartDebate(n.suggestedMotion, n.topicKey)} style={discussBtn}>
                    Start a discussion
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
