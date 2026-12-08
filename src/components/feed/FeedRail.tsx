"use client";

/* Right rail beside Your Feed (from 1440px — under that the feed's own
   two columns need the room — and beside profiles from xl; on phones it
   stacks under the page). Four compact blocks, all riding existing
   backends: Live now, Who to follow (get_people_suggestions),
   Communities to join (the feed's own suggestions, CommunitySuggestions),
   Queue —
   today's three most-waited-on Daily Topics (queue_for_topic /
   check_topic_match, same stanceless flow as the Browse board), and
   Upcoming (rooms you set reminders for). */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase-browser";
import { Icon } from "@/components/icons";
import UserAvatar from "@/components/UserAvatar";
import { roomPath, userPath } from "@/lib/urls";
import { progressOnClick } from "@/lib/progress";
import { leaveQueue as leaveTopicQueue, openQueue, useQueue } from "@/lib/queue";
import VerifiedMark from "@/components/VerifiedMark";
import { CommunityTile, TagChip } from "@/components/community/PostCard";
import { useCommunitySuggestions } from "@/components/community/CommunitySuggestions";
import { pathFor } from "@/lib/routes";
import { TOPICS } from "@/types/database";
import "@/components/community/post-list.css";
import "./feed-rail.css";

interface LiveRoom {
  id: string;
  motion: string;
  viewer_count: number | null;
  host: { id: string; username: string; display_name: string | null; avatar_url: string | null } | null;
}
interface Person {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  reason: string;
}
interface RailTopic {
  id: string;
  question: string;
  topic_key: string;
  queue_count: number;
  am_queued: boolean;
}
interface Upcoming {
  id: string;
  motion: string;
  scheduled_start: string;
}

/* Bare list, px-3.5 py-2 rounded rows. Section titles are headings in
   sentence case, the same as the feed's column titles (they were 10px
   capitals, the smallest and loudest type on the page). */
function sectionLabel(text: string, accent?: React.ReactNode) {
  return (
    <h2 className="m-0 mt-4 mb-1.5 px-3.5 text-[13px] font-semibold flex items-center gap-1.5" style={{ color: "rgba(238,238,245,0.78)", lineHeight: "18px" }}>
      {accent}
      {text}
    </h2>
  );
}

/* Follow and Queue: outlined, so the rail's buttons don't outshout the
   feed beside it; 28px tall, big enough to hit. */
const railButton: React.CSSProperties = {
  background: "transparent", border: "var(--edge-strong)", color: "#eeeef5",
  fontFamily: "inherit", borderRadius: 8, minHeight: 28,
};

/* Every section is one panel with a line between its rows, like the
   posts beside them (post-list.css): not a stack of separate boxes, and
   not bare rows either (Jordan, 2026-12-08). Headings sit above their
   panel, as the columns' do. */

/* userId null = signed-out viewer (public profile pages): the reminders
   query is skipped and the auth-only sections simply stay empty. */
export default function FeedRail({ userId, className = "hidden xl:block", stickyTop = "calc(var(--nav-height, 60px) + 8px)", onJoinCommunity }: {
  userId: string | null;
  className?: string;
  /** Where it sticks. The default is for a page the window scrolls
      (profiles); the feed scrolls in its own box, whose top is already
      under the bar, so it passes its own. */
  stickyTop?: string;
  /** After joining a suggested community (the feed reloads My communities). */
  onJoinCommunity?: (communityId: string) => void;
}) {
  const [supabase] = useState(() => createClient());
  const [live, setLive] = useState<LiveRoom[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [followed, setFollowed] = useState<Set<string>>(new Set());
  const [topics, setTopics] = useState<RailTopic[]>([]);
  const [upcoming, setUpcoming] = useState<Upcoming[]>([]);

  const loadLive = useCallback(
    () =>
      supabase
        .from("debate_rooms")
        .select("id, motion, viewer_count, host:users!debate_rooms_host_id_fkey(id, username, display_name, avatar_url)")
        .eq("status", "live")
        .eq("is_private", false)
        .order("viewer_count", { ascending: false })
        .limit(4)
        .then(({ data }) => {
          setLive((data as unknown as LiveRoom[]) ?? []);
        }),
    [supabase]
  );

  useEffect(() => {
    let alive = true;
    loadLive();
    const t = setInterval(loadLive, 60_000);

    supabase.rpc("get_people_suggestions", { p_limit: 4 }).then(({ data }) => {
      if (alive) setPeople((data as Person[] | null) ?? []);
    });

    supabase.rpc("get_debate_topics").then(({ data }) => {
      if (!alive) return;
      const rows = (data as RailTopic[] | null) ?? [];
      /* "Popular": most people waiting first; break ties by spreading
         across categories so the rail isn't three politics questions. */
      const sorted = rows.slice().sort((a, b) => b.queue_count - a.queue_count);
      const picked: RailTopic[] = [];
      const seenCats = new Set<string>();
      for (const t of sorted) {
        if (picked.length >= 3) break;
        if (t.queue_count > 0 || !seenCats.has(t.topic_key)) {
          picked.push(t);
          seenCats.add(t.topic_key);
        }
      }
      setTopics(picked.slice(0, 3));
    });

    if (userId) supabase
      .from("room_reminders")
      .select("room:debate_rooms(id, motion, scheduled_start, status)")
      .eq("user_id", userId)
      .then(({ data }) => {
        if (!alive) return;
        const rooms = ((data ?? []) as unknown as Array<{ room: (Upcoming & { status: string }) | null }>)
          .map((r) => r.room)
          .filter((r): r is Upcoming & { status: string } =>
            !!r && !!r.scheduled_start && r.status !== "ended" && new Date(r.scheduled_start).getTime() > Date.now())
          .sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start))
          .slice(0, 3);
        setUpcoming(rooms);
      });

    return () => { alive = false; clearInterval(t); };
  }, [supabase, userId, loadLive]);

  const communities = useCommunitySuggestions({ limit: 4, onJoin: onJoinCommunity });

  /* The queue panel (lib/queue.ts) owns queueing: a topic's button
     opens it, or leaves the line it is already in. */
  const queue = useQueue();
  const toggleQueue = useCallback((t: RailTopic) => {
    if (queue.entries.some((e) => e.topicId === t.id)) { void leaveTopicQueue(t.id); return; }
    openQueue({ id: t.id, question: t.question, topicKey: t.topic_key, queueCount: t.queue_count });
  }, [queue.entries]);

  const follow = useCallback(async (p: Person) => {
    setFollowed((f) => new Set(f).add(p.id));
    const { error } = await supabase.rpc("follow_user", { p_target: p.id });
    /* The database can refuse (follow rate limit, unverified email —
       20260890): don't leave the button claiming otherwise. */
    if (error) setFollowed((f) => { const n = new Set(f); n.delete(p.id); return n; });
  }, [supabase]);

  return (
    <aside className={`${className} shrink-0 sticky feed-rail`} aria-label="Around AgoraSphere" style={{ width: 310, top: stickyTop }}>
      {live.length > 0 && (
        <>
          {sectionLabel("Live now", <span className="feed-live-dot" aria-hidden="true" />)}
          <div className="post-list">
          {live.map((r) => (
            <Link onClick={progressOnClick} key={r.id} href={roomPath(r)} className="flex items-center gap-2.5 px-3.5 py-2.5 no-underline">
              <UserAvatar size={26} username={r.host?.username} avatarUrl={r.host?.avatar_url ?? null} seed={r.host?.id} />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] truncate" style={{ color: "#eeeef5" }}>{r.motion}</span>
                <span className="block text-[12px] truncate" style={{ color: "rgba(238,238,245,0.55)" }}>
                  {r.host?.display_name || r.host?.username}
                  <VerifiedMark id={r.host?.id} username={r.host?.username} />
                  {r.viewer_count ? ` · ${r.viewer_count} watching` : ""}
                </span>
              </span>
              <Icon name="play" size={12} style={{ color: "#e84040", flexShrink: 0 }} />
            </Link>
          ))}
          </div>
        </>
      )}

      {people.length > 0 && (
        <>
          {sectionLabel("Who to follow")}
          <div className="post-list">
          {people.map((p) => (
            <div key={p.id} className="flex items-center gap-2.5 px-3.5 py-2.5">
              <Link onClick={progressOnClick} href={userPath(p.username)} className="no-underline shrink-0">
                <UserAvatar size={26} username={p.username} avatarUrl={p.avatar_url} seed={p.id} />
              </Link>
              <span className="min-w-0 flex-1">
                <Link onClick={progressOnClick} href={userPath(p.username)} className="block text-[13px] truncate no-underline" style={{ color: "#eeeef5" }}>
                  {p.display_name || p.username}
                  <VerifiedMark id={p.id} username={p.username} />
                </Link>
                <span className="block text-[12px] truncate" style={{ color: "rgba(238,238,245,0.55)" }}>{p.reason}</span>
              </span>
              <button
                onClick={() => follow(p)}
                disabled={followed.has(p.id)}
                aria-label={followed.has(p.id) ? `Following ${p.display_name || p.username}` : `Follow ${p.display_name || p.username}`}
                className="cursor-pointer text-[12px] font-semibold px-3 rounded-md shrink-0 inline-flex items-center justify-center disabled:cursor-default"
                style={followed.has(p.id)
                  ? { ...railButton, border: "0.5px solid rgba(111,211,160,0.4)", color: "#6fd3a0", minWidth: 36 }
                  : railButton}
              >
                {followed.has(p.id) ? <Icon name="check" size={13} /> : "Follow"}
              </button>
            </div>
          ))}
          </div>
        </>
      )}

      {/* Jordan, 2026-12-08: the rail suggests communities as well as
          people. Biggest ones you aren't in first; Join is the site's
          blue, private ones say Apply and open their page. */}
      {communities.list && communities.list.length > 0 && (
        <>
          {sectionLabel("Communities to join")}
          <div className="post-list">
          {communities.list.map((c) => {
            const isIn = !!communities.joined[c.id];
            const href = pathFor.community(c.id);
            return (
              <div key={c.id} className="flex items-center gap-2.5 px-3.5 py-2.5">
                <Link onClick={progressOnClick} href={href} className="no-underline shrink-0" tabIndex={-1} aria-hidden="true">
                  <CommunityTile name={c.name} color={c.color} avatarUrl={c.avatarUrl} size={26} />
                </Link>
                <span className="min-w-0 flex-1">
                  <Link onClick={progressOnClick} href={href} className="block text-[13px] truncate no-underline" style={{ color: "#eeeef5" }}>
                    {c.name}
                  </Link>
                  <span className="flex items-center gap-1 text-[12px] truncate" style={{ color: "rgba(238,238,245,0.55)" }}>
                    {/* A private community's members are hidden from
                        outsiders, so its count would read 0. */}
                    {c.isPrivate ? <><Icon name="lock" size={10} /> Private</> : `${c.members} member${c.members === 1 ? "" : "s"}`}
                  </span>
                </span>
                {c.isPrivate || !communities.signedIn ? (
                  /* Private: the application lives on the community's
                     page. Signed out: the page is where joining starts. */
                  <Link
                    onClick={progressOnClick}
                    href={href}
                    aria-label={`${c.isPrivate ? "Apply to" : "Open"} ${c.name}`}
                    className="no-underline text-[12px] font-semibold px-3 rounded-md shrink-0 inline-flex items-center justify-center"
                    style={railButton}
                  >
                    {c.isPrivate ? "Apply" : "View"}
                  </Link>
                ) : (
                  <button
                    onClick={() => { if (!isIn) void communities.join(c); }}
                    disabled={isIn || communities.busy === c.id}
                    aria-label={isIn ? `Joined ${c.name}` : `Join ${c.name}`}
                    className="cursor-pointer text-[12px] font-semibold px-3 rounded-md shrink-0 inline-flex items-center justify-center disabled:cursor-default"
                    style={isIn
                      ? { ...railButton, border: "0.5px solid rgba(111,211,160,0.4)", color: "#6fd3a0", minWidth: 36 }
                      : { ...railButton, background: "#2f7fe0", border: "0.5px solid transparent", color: "#fff", opacity: communities.busy === c.id ? 0.6 : 1 }}
                  >
                    {isIn ? <Icon name="check" size={13} /> : "Join"}
                  </button>
                )}
              </div>
            );
          })}
          </div>
        </>
      )}

      {topics.length > 0 && (
        <>
          {sectionLabel("Queue a conversation")}
          <div className="post-list">
          {topics.map((t) => (
            <div key={t.id} className="flex items-center gap-2.5 px-3.5 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] leading-snug" style={{
                  color: "rgba(238,238,245,0.88)",
                  display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
                }}>
                  {t.question}
                </span>
                {/* Each question's topic, so the few here read as the
                    different subjects they are (Jordan, 2026-12-08). */}
                {(() => {
                  const topic = TOPICS.find((x) => x.key === t.topic_key);
                  return topic ? <span className="flex mt-1"><TagChip name={topic.label} color={topic.color} small /></span> : null;
                })()}
                {/* Its own line, so every row reads the same however long
                    the topic's name is. */}
                <span className="block mt-1 text-[12px]" style={{ color: "rgba(238,238,245,0.55)" }}>
                  {queue.entries.some((e) => e.topicId === t.id) ? "In line — waiting for a match…" : t.queue_count > 0 ? `${t.queue_count} waiting to talk` : "No one waiting yet"}
                </span>
              </span>
              <button
                onClick={() => toggleQueue(t)}
                disabled={queue.busy}
                className="cursor-pointer text-[12px] font-semibold px-3 rounded-md shrink-0 off-solid"
                style={railButton}
              >
                {queue.entries.some((e) => e.topicId === t.id) ? "Leave" : "Queue"}
              </button>
            </div>
          ))}
          </div>
        </>
      )}

      {upcoming.length > 0 && (
        <>
          {sectionLabel("Upcoming")}
          <div className="post-list">
          {upcoming.map((r) => (
            <Link onClick={progressOnClick} key={r.id} href={roomPath(r)} className="block px-3.5 py-2.5 no-underline">
              <span className="block text-[13px] truncate" style={{ color: "#eeeef5" }}>{r.motion}</span>
              <span className="block text-[12px]" style={{ color: "#a98bf7" }}>
                {new Date(r.scheduled_start).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}
              </span>
            </Link>
          ))}
          </div>
        </>
      )}
    </aside>
  );
}
