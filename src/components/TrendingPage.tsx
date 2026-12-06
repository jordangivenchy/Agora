"use client";

/* Trending tab — desktop-YouTube-style feed. The video grid is real rooms
   (live first, then open ones, then past discussions by how watched they
   are for their age: lib/trending), three across in the home feed's
   cards (VideoCard), filtered by topic. There is no short-form shelf:
   the dormant Shorts player and its clip upload are gone. */

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import { Icon } from "@/components/icons";
import useEscapeClose from "@/lib/useEscapeClose";
import { displayName } from "@/lib/names";
import { replayPath } from "@/lib/urls";
import { fmtAgo, fmtViews, replayLength } from "@/lib/duration";
import { trendingOrder } from "@/lib/trending";
import { TOPICS } from "@/types/database";
import VideoCard from "@/components/VideoCard";
import { useRouter } from "next/navigation";
import { navigateTo } from "@/lib/progress";

interface Props {
  /** Always open as a route; false only when hosted as an overlay. */
  open?: boolean;
  /** Leaving the page; by default, home. */
  onClose?: () => void;
}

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

/* The topics, as the home page's Browse has them; a chip filters the
   grid to its rooms (they used to filter nothing). */
const CHIPS: { key: string; label: string }[] = [{ key: "all", label: "All" }, ...TOPICS.map((t) => ({ key: t.key, label: t.label }))];

/* Rooms looked at for the grid, and how many it shows. */
const LOOK_AT = 60;
const SHOW = 30;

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

const card: React.CSSProperties = {
  background: "rgba(18,18,24,0.92)",
  border: "0.5px solid #2e2e38",
  borderRadius: 12,
};

export default function TrendingPage({ open = true, onClose }: Props) {
  const router = useRouter();
  const close = onClose ?? (() => navigateTo(router, "/"));
  const [supabase] = useState(() => createClient());
  /* null until the first answer: the page used to say "Nothing trending
     yet" while it was still asking. */
  const [rooms, setRooms] = useState<GridRoom[] | null>(null);
  const [activeChip, setActiveChip] = useState("all");

  /* The newest rooms worth a tile, ranked (lib/trending): live, then
     open, then past discussions by views for their age. */
  const load = useCallback(
    () =>
      supabase
        .from("debate_rooms")
        .select("id, motion, topic_key, viewer_count, replay_views, status, created_at, started_at, ended_at, recording_started_at, recording_ended_at, thumbnail_url, recording_url, host:users!debate_rooms_host_id_fkey(id, username, display_name, avatar_url)")
        .in("status", ["live", "created", "ended"])
        .eq("is_private", false)
        /* Ended rooms are only worth a tile when the replay exists —
           an unrecorded ended room is a dead end dressed as a video. */
        .or("status.neq.ended,recording_url.not.is.null")
        .order("created_at", { ascending: false })
        .limit(LOOK_AT)
        .then(({ data: roomRows }) => {
          setRooms(trendingOrder((roomRows ?? []) as unknown as GridRoom[]));
        }),
    [supabase]
  );
  const shown = (rooms ?? []).filter((r) => activeChip === "all" || r.topic_key === activeChip).slice(0, SHOW);
  const chipLabel = CHIPS.find((c) => c.key === activeChip)?.label ?? "";

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  useEscapeClose(open, close);

  if (!open) return null;

  return (
    <div
      className="fixed overflow-y-auto shell-page"
      style={{
        top: "var(--nav-height)",
        left: "calc(var(--sidebar-width) + 12px)",
        right: 0,
        bottom: 0,
        zIndex: 50,
        fontFamily: "'DM Sans', sans-serif",
      }}
    >
      <div className="shell-page-inner" style={{ maxWidth: 1800, margin: 0, padding: "20px 24px" }}>
        <div className="page-head trend-head">
          <h1 className="page-title">Trending</h1>
          <div className="flex gap-2 flex-1 flex-wrap trend-chips">
            {CHIPS.map((c) => (
              <button
                key={c.key}
                onClick={() => setActiveChip(c.key)}
                aria-pressed={activeChip === c.key}
                className="cursor-pointer text-[12px] px-3.5 py-1 rounded-lg"
                style={
                  activeChip === c.key
                    ? { background: "#ffb700", border: "1px solid #ffb700", color: "#1a0e00", fontWeight: 700 }
                    : { background: "#0b0b0d", border: "0.5px solid rgba(255,255,255,0.14)", color: "#c0c0c8" }
                }
              >
                {c.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] ml-auto whitespace-nowrap" style={{ color: "#7f7f89" }}>
            <span className="feed-live-dot" aria-hidden="true" /> updated in real time
          </span>
        </div>

        {/* Video grid — real rooms */}
        {rooms === null ? (
          <p className="text-[12px] text-center py-8 m-0" style={{ color: "#8b8b94" }}>Loading…</p>
        ) : shown.length === 0 ? (
          <div className="p-4 text-center" style={card}>
            <p className="m-0 mb-2 text-[14px]" style={{ color: "#f5f5f0", fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700 }}>
              {activeChip === "all" ? "Nothing trending yet" : `Nothing trending in ${chipLabel} yet`}
            </p>
            <p className="m-0 mb-3 text-[12px]" style={{ color: "#8b8b94" }}>
              Discussions appear here the moment they go live.
            </p>
            <button
              onClick={() => window.dispatchEvent(new CustomEvent("agora:create"))}
              className="cursor-pointer text-[12px] font-medium px-4 py-2 rounded-lg border-none"
              style={{ background: "#ffb700", color: "#1a0e00" }}
            >
              <Icon name="sparkles" size={12} /> Start the first one
            </button>
          </div>
        ) : (
          /* Three across, as the home feed's rows (VideoCard): the picture
             large and whole — no ENDED over every past one; LIVE and OPEN
             mark a room that is on now. A past discussion carries its
             length in the corner, a live or open room how many are in it. */
          <div className="vc-grid">
            {shown.map((r) => {
              const ended = r.status === "ended";
              /* Ended tiles open the dedicated replay surface — no
                 live-room machinery between click and video. */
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
      </div>
    </div>
  );
}
