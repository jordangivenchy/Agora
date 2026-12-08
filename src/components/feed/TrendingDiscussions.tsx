"use client";

/* The discussions under Your feed → Popular: what the Trending tab used to
   be (Jordan, 2026-12-08: the tab folded into the feed). Real public rooms,
   ranked by lib/trending — live first, then open ones, then past
   discussions by how watched they are for their age — filtered by topic.

   `side`: the feed's discussions column, two across with its own scroll.
   `rows`: the one-column feed, three across, the first six and a button
   for more, so the posts under it aren't fifteen rows away.
   `grid`: the whole page (signed-out visitors), three across. */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase-browser";
import { Icon } from "@/components/icons";
import { displayName } from "@/lib/names";
import { replayPath } from "@/lib/urls";
import { fmtAgo, fmtViews, replayLength } from "@/lib/duration";
import { trendingOrder } from "@/lib/trending";
import { TOPICS } from "@/types/database";
import VideoCard from "@/components/VideoCard";
import { navigateTo } from "@/lib/progress";

type GridRoom = {
  id: string;
  motion: string;
  topic_key?: string | null;
  viewer_count: number;
  /** Watches of the recording (raw, every watch), for ended rooms. */
  replay_views?: number | null;
  started_at?: string | null;
  ended_at?: string | null;
  recording_started_at?: string | null;
  recording_ended_at?: string | null;
  status: string;
  created_at: string;
  thumbnail_url?: string | null;
  recording_url?: string | null;
  host?: { id?: string; username: string; display_name?: string | null; avatar_url?: string | null } | null;
};

const CHIPS: { key: string; label: string }[] = [{ key: "all", label: "All" }, ...TOPICS.map((t) => ({ key: t.key, label: t.label }))];

/* Rooms looked at, and how many are shown at most. */
const LOOK_AT = 60;
const SHOW = 30;
/* The one-column feed: this many, then a button for as many again. */
const ROWS_STEP = 6;

function fmt(n: number): string {
  return n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "K" : String(n);
}

function ago(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return `${Math.floor(days / 7)} week${days >= 14 ? "s" : ""} ago`;
}

export default function TrendingDiscussions({ variant }: { variant: "side" | "rows" | "grid" }) {
  const router = useRouter();
  const [supabase] = useState(() => createClient());
  /* null until the first answer, so "nothing yet" isn't said while asking. */
  const [rooms, setRooms] = useState<GridRoom[] | null>(null);
  const [topic, setTopic] = useState("all");
  const [rowsShown, setRowsShown] = useState(ROWS_STEP);

  useEffect(() => {
    let alive = true;
    supabase
      .from("debate_rooms")
      .select("id, motion, topic_key, viewer_count, replay_views, status, created_at, started_at, ended_at, recording_started_at, recording_ended_at, thumbnail_url, recording_url, host:users!debate_rooms_host_id_fkey(id, username, display_name, avatar_url)")
      .in("status", ["live", "created", "ended"])
      .eq("is_private", false)
      /* An ended room is only worth a tile when its recording exists
         and its host has posted it. */
      .or("status.neq.ended,and(recording_url.not.is.null,recording_visibility.eq.posted)")
      .order("created_at", { ascending: false })
      .limit(LOOK_AT)
      .then(({ data }) => {
        if (alive) setRooms(trendingOrder((data ?? []) as unknown as GridRoom[]));
      });
    return () => { alive = false; };
  }, [supabase]);

  const matching = (rooms ?? []).filter((r) => topic === "all" || r.topic_key === topic).slice(0, SHOW);
  const shown = variant === "rows" ? matching.slice(0, rowsShown) : matching;
  const topicLabel = CHIPS.find((c) => c.key === topic)?.label ?? "";

  return (
    <section aria-labelledby="feed-trending-head" className={variant === "side" ? undefined : "mb-5"}>
      <h2 id="feed-trending-head" className="feed-col-head">Trending discussions</h2>
      <div className="flex gap-1.5 flex-wrap mb-3" role="group" aria-label="Topic">
        {CHIPS.map((c) => (
          <button
            key={c.key}
            onClick={() => { setTopic(c.key); setRowsShown(ROWS_STEP); }}
            aria-pressed={topic === c.key}
            className="cursor-pointer text-[12px] px-3 py-1 rounded-lg"
            style={
              topic === c.key
                ? { background: "#ffb700", border: "1px solid #ffb700", color: "#1a0e00", fontWeight: 700 }
                : { background: "#000", border: "var(--edge)", color: "#c0c0c8" }
            }
          >
            {c.label}
          </button>
        ))}
      </div>

      {rooms === null ? (
        <div className={variant === "side" ? "feed-side-videos" : "vc-grid"} role="status" aria-label="Loading discussions">
          {Array.from({ length: variant === "side" ? 4 : 3 }, (_, i) => (
            <div key={i} aria-hidden="true">
              <span className="post-sk feed-sk-thumb" />
              <span className="post-sk post-sk-line" style={{ width: "75%", marginTop: 9 }} />
              <span className="post-sk post-sk-line" style={{ width: "50%" }} />
            </div>
          ))}
        </div>
      ) : shown.length === 0 ? (
        <p className="feed-col-empty">
          {topic === "all" ? "No discussions yet." : `No discussions in ${topicLabel} yet.`}
        </p>
      ) : (
        <div className={variant === "side" ? "feed-side-videos" : "vc-grid"}>
          {shown.map((r) => {
            const ended = r.status === "ended";
            /* A past one opens its recording, with no live-room machinery between. */
            const href = ended ? replayPath(r) : `/agora/${r.id}`;
            return (
              <VideoCard
                key={r.id}
                href={href}
                onOpen={() => navigateTo(router, href)}
                title={r.motion}
                thumbnail={r.thumbnail_url}
                face={r.host?.avatar_url}
                badge={r.status === "live" ? "live" : r.status === "created" ? "open" : null}
                corner={ended ? replayLength(r) : <><Icon name="eye" size={11} /> {fmt(r.viewer_count ?? 0)}</>}
                host={r.host ? { id: r.host.id, username: r.host.username, name: displayName(r.host) || r.host.username } : null}
                meta={ended ? `${fmtViews(r.replay_views)} · ${fmtAgo(r.ended_at ?? r.created_at)}` : r.status === "live" ? "watching now" : ago(r.created_at)}
              />
            );
          })}
        </div>
      )}

      {variant === "rows" && matching.length > shown.length && (
        <button
          onClick={() => setRowsShown((n) => n + ROWS_STEP)}
          className="block w-full cursor-pointer text-[12px] py-2.5 rounded-xl mt-3"
          style={{ background: "#000", border: "var(--edge-strong)", color: "rgba(238,238,245,0.8)", fontFamily: "inherit" }}
        >
          More discussions
        </button>
      )}
    </section>
  );
}
