"use client";

/* Trending tab — desktop-YouTube-style feed. The video grid is real rooms
   (live first, then recent past discussions). There is no short-form
   shelf: the dormant Shorts player and its clip upload are gone. */

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import { Icon } from "@/components/icons";
import useEscapeClose from "@/lib/useEscapeClose";
import { displayName } from "@/lib/names";
import { replayPath } from "@/lib/urls";
import UserAvatar from "@/components/UserAvatar";
import { fmtAgo, fmtViews, replayLength } from "@/lib/duration";
import VerifiedMark from "@/components/VerifiedMark";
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

const CHIP_FILTERS = ["All", "Politics", "Economics", "Science & Tech", "Philosophy", "Culture"];

const GRID_GRADIENTS = [
  "linear-gradient(135deg,#0d1b4b,#2d1b69)",
  "linear-gradient(135deg,#0a2e1a,#1a4d3a)",
  "linear-gradient(135deg,#1a0a00,#3d2200)",
  "linear-gradient(135deg,#0d0a2e,#2a1a5a)",
  "linear-gradient(135deg,#2d0a1a,#1a1500)",
  "linear-gradient(135deg,#001e2e,#0d001a)",
];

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
  const [rooms, setRooms] = useState<GridRoom[]>([]);
  const [activeChip, setActiveChip] = useState("All");

  const load = useCallback(
    () =>
      supabase
        .from("debate_rooms")
        .select("id, motion, viewer_count, replay_views, status, created_at, started_at, ended_at, recording_started_at, recording_ended_at, thumbnail_url, recording_url, host:users!debate_rooms_host_id_fkey(id, username, display_name, avatar_url)")
        .in("status", ["live", "created", "ended"])
        .eq("is_private", false)
        /* Ended rooms are only worth a tile when the replay exists —
           an unrecorded ended room is a dead end dressed as a video. */
        .or("status.neq.ended,recording_url.not.is.null")
        .order("created_at", { ascending: false })
        .limit(12)
        .then(({ data: roomRows }) => {
          if (!roomRows) return;
          const sorted = [...roomRows].sort((a, b) => {
            const rank = (s: string) => (s === "live" ? 0 : s === "created" ? 1 : 2);
            return rank(a.status) - rank(b.status);
          });
          setRooms(sorted as unknown as GridRoom[]);
        }),
    [supabase]
  );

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
            {CHIP_FILTERS.map((c) => (
              <button
                key={c}
                onClick={() => setActiveChip(c)}
                className="cursor-pointer text-[12px] px-3.5 py-1 rounded-lg"
                style={
                  activeChip === c
                    ? { background: "#ffb700", border: "1px solid #ffb700", color: "#1a0e00", fontWeight: 700 }
                    : { background: "#0b0b0d", border: "0.5px solid rgba(255,255,255,0.14)", color: "#c0c0c8" }
                }
              >
                {c}
              </button>
            ))}
          </div>
          <span className="text-[11px] ml-auto whitespace-nowrap" style={{ color: "#7f7f89" }}>
            <span className="feed-live-dot" aria-hidden="true" /> updated in real time
          </span>
        </div>

        {/* Video grid — real rooms */}
        {rooms.length === 0 ? (
          <div className="p-4 text-center" style={card}>
            <p className="m-0 mb-2 text-[14px]" style={{ color: "#f5f5f0", fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700 }}>
              Nothing trending yet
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
          <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(280px, 100%), 1fr))" }}>
            {rooms.map((r, i) => (
              <a
                key={r.id}
                /* Ended tiles open the dedicated replay surface —
                   no live-room machinery between click and video. */
                href={r.status === "ended" ? replayPath(r) : `/agora/${r.id}`}
                className="no-underline"
              >
                <div
                  className="relative mb-2 overflow-hidden"
                  style={{ aspectRatio: "16/9", borderRadius: 12, background: GRID_GRADIENTS[i % GRID_GRADIENTS.length], border: "0.5px solid #3a3a44" }}
                >
                  {/* Host-picked thumbnail, else the host's profile
                      picture fills the tile; the gradient stays as
                      the fallback for hosts with neither. */}
                  {(r.thumbnail_url || r.host?.avatar_url) && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={(r.thumbnail_url || r.host?.avatar_url)!}
                      alt=""
                      className="absolute inset-0"
                      style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "center 30%" }}
                    />
                  )}
                  {r.status === "live" ? (
                    <span className="absolute top-2 left-2 text-[10px] font-medium px-2.5 py-0.5 rounded-full" style={{ background: "#e24b4a", color: "#fcebeb" }}>
                      <span className="feed-live-dot" aria-hidden="true" style={{ background: "#fff", boxShadow: "none", width: 6, height: 6, marginRight: 4 }} />LIVE
                    </span>
                  ) : r.status === "created" ? (
                    <span className="absolute top-2 left-2 text-[10px] font-medium px-2.5 py-0.5 rounded-full" style={{ background: "#111114", border: "0.5px solid #3a3a42", color: "#f4d47c" }}>
                      OPEN — JOIN
                    </span>
                  ) : (
                    <span className="absolute top-2 left-2 text-[10px] px-2.5 py-0.5 rounded-full" style={{ background: "rgba(0,0,0,0.55)", color: "#c0c0c8" }}>
                      ENDED
                    </span>
                  )}
                  {/* A past discussion carries its length on the corner, as a
                      video does; a live or open room, how many are there. */}
                  {r.status === "ended" ? (
                    replayLength(r) && <span className="rp-length">{replayLength(r)}</span>
                  ) : (
                    <span className="absolute bottom-2 right-2 text-[10px] px-2.5 py-0.5 rounded-full" style={{ background: "rgba(0,0,0,0.55)", color: "#e5e5ec" }}>
                      <Icon name="eye" size={11} /> {fmt(r.viewer_count ?? 0)}
                    </span>
                  )}
                </div>
                <div className="flex gap-2.5">
                  <UserAvatar
                    size={32}
                    username={r.host?.username}
                    avatarUrl={r.host?.avatar_url}
                  />
                  <div>
                    <p className="text-[13px] m-0" style={{ color: "#f5f5f0", lineHeight: 1.35 }}>{r.motion}</p>
                    <p className="text-[11px] mt-0.5 m-0" style={{ color: "#8b8b94" }}>
                      {displayName(r.host) || "Unknown"}
                      <VerifiedMark id={r.host?.id} username={r.host?.username} />
                      {r.status === "ended" ? null : ` · ${r.status === "live" ? "watching now" : ago(r.created_at)}`}
                    </p>
                    {r.status === "ended" && (
                      <p className="text-[11px] m-0" style={{ color: "#8b8b94" }}>
                        {fmtViews(r.replay_views)} · {fmtAgo(r.ended_at ?? r.created_at)}
                      </p>
                    )}
                  </div>
                </div>
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
