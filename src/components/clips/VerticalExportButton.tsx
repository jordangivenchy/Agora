"use client";

/* "Vertical video" on a clip's page: a 1080 × 1920 MP4 of the clip for
   TikTok, Reels and Shorts, with the amphitheater, the speakers and the
   captions in the picture (app/clip/[id]/vertical, filmed by LiveKit:
   lib/clipVertical/export). Made once a clip, when someone asks; after
   that the button is its download.

   Not drawn where one cannot be made (api/clips/[id]/vertical answers
   "unavailable": no recorder here, or the site is invite-only and the
   recorder could not open the page). */

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { Icon } from "@/components/icons";

type Standing = { state: "unavailable" | "none" | "making" | "failed" } | { state: "ready"; url: string };

/** How often a film being made is asked after. */
const ASK_EVERY_MS = 5000;

function read(body: unknown): Standing {
  const b = body as { state?: string; url?: string } | null;
  if (b?.state === "ready" && typeof b.url === "string") return { state: "ready", url: b.url };
  if (b?.state === "none" || b?.state === "making" || b?.state === "failed") return { state: b.state };
  return { state: "unavailable" };
}

export default function VerticalExportButton({ clipId, style }: { clipId: string; style: CSSProperties }) {
  const [standing, setStanding] = useState<Standing>({ state: "unavailable" });
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const look = useCallback(async () => {
    try {
      const res = await fetch(`/api/clips/${clipId}/vertical`, { cache: "no-store" });
      setStanding(res.ok ? read(await res.json()) : { state: "unavailable" });
    } catch {
      /* Offline for a moment: what is shown stays. */
    }
  }, [clipId]);

  useEffect(() => {
    queueMicrotask(look);
  }, [look]);
  const making = standing.state === "making";
  useEffect(() => {
    if (!making) return;
    const timer = window.setInterval(look, ASK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [making, look]);

  const make = async () => {
    if (asking || making) return;
    setAsking(true);
    setProblem(null);
    try {
      const res = await fetch(`/api/clips/${clipId}/vertical`, { method: "POST" });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (res.ok) setStanding(read(body));
      else setProblem(body?.error ?? "Couldn't start the video. Try again.");
    } catch {
      setProblem("Couldn't start the video. Try again.");
    } finally {
      setAsking(false);
    }
  };

  if (standing.state === "unavailable") return null;
  if (standing.state === "ready") {
    return (
      <a href={standing.url} download style={{ ...style, textDecoration: "none" }} title="1080 × 1920, for TikTok, Reels and Shorts">
        <Icon name="download" size={13} style={{ marginRight: 6 }} />
        Download vertical video
      </a>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={make}
        disabled={asking || making}
        style={{ ...style, opacity: asking || making ? 0.7 : 1, cursor: asking || making ? "default" : "pointer" }}
        title="A 1080 × 1920 video of this clip, for TikTok, Reels and Shorts. It takes about as long as the clip, plus a minute."
      >
        <Icon name="video" size={13} style={{ marginRight: 6 }} />
        {making ? "Making the vertical video…" : asking ? "Starting…" : standing.state === "failed" ? "Vertical video didn't finish. Try again" : "Vertical video"}
      </button>
      {problem && (
        <span role="status" style={{ fontSize: 12.5, color: "#c0c0c8" }}>
          {problem}
        </span>
      )}
    </>
  );
}
