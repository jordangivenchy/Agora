"use client";

/* "Vertical video" on a clip's page: a 1080 × 1920 MP4 of the clip for
   TikTok, Reels and Shorts, with the amphitheater, the speakers and the
   captions in the picture (app/clip/[id]/vertical, filmed by LiveKit:
   lib/clipVertical/export). Made once a clip, when someone asks; after
   that the button is its download. While it is being made the button
   fills up, and says what the recorder is doing (lib/clipVertical/progress).

   Not drawn where one cannot be made (api/clips/[id]/vertical answers
   "unavailable": no recorder here, or no such clip). */

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { filmShare, filmWords, readFilmProgress, type FilmProgress } from "@/lib/clipVertical/progress";

type Standing = { state: "unavailable" | "none" | "failed" } | { state: "making"; progress: FilmProgress | null; heardAt: number } | { state: "ready"; url: string };

/** How often a film being made is asked after. */
const ASK_EVERY_MS = 3000;
/** How often the bar moves on by itself in between. */
const TICK_MS = 250;

function read(body: unknown): Standing {
  const b = body as { state?: string; url?: string; progress?: unknown } | null;
  if (b?.state === "ready" && typeof b.url === "string") return { state: "ready", url: b.url };
  if (b?.state === "making") return { state: "making", progress: readFilmProgress(b.progress), heardAt: Date.now() };
  if (b?.state === "none" || b?.state === "failed") return { state: b.state };
  return { state: "unavailable" };
}

/** The button while the film is being made: filling up from the left, with
    the stage and how much is done written on it. It moves on by the clock
    between two answers from the server. */
function Making({ progress, heardAt, style }: { progress: FilmProgress | null; heardAt: number; style: CSSProperties }) {
  const [now, setNow] = useState(heardAt);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, []);
  const at = progress ? { ...progress, seconds: progress.seconds + Math.max(0, now - heardAt) / 1000 } : null;
  const done = at ? Math.round(filmShare(at) * 100) : 0;
  const words = at ? filmWords(at) : "Getting the recorder ready";
  return (
    <span
      role="progressbar"
      aria-label="Making the vertical video"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={done}
      aria-valuetext={`${words}, ${done}%`}
      title="You can leave this page. The video will be here when you come back."
      style={{ ...style, position: "relative", overflow: "hidden", cursor: "default", width: 248, justifyContent: "space-between", fontVariantNumeric: "tabular-nums" }}
    >
      <span aria-hidden style={{ position: "absolute", inset: 0, background: "#2f7fe0", transformOrigin: "0 50%", transform: `scaleX(${done / 100})`, transition: `transform ${TICK_MS}ms linear` }} />
      <span style={{ position: "relative" }}>{words}</span>
      <span style={{ position: "relative" }}>{done}%</span>
    </span>
  );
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
  if (standing.state === "making") return <Making progress={standing.progress} heardAt={standing.heardAt} style={style} />;
  return (
    <>
      <button
        type="button"
        onClick={make}
        disabled={asking}
        style={{ ...style, opacity: asking ? 0.7 : 1, cursor: asking ? "default" : "pointer" }}
        title="A 1080 × 1920 video of this clip, for TikTok, Reels and Shorts. It takes about as long as the clip, plus a minute."
      >
        <Icon name="video" size={13} style={{ marginRight: 6 }} />
        {asking ? "Starting…" : standing.state === "failed" ? "Vertical video didn't finish. Try again" : "Vertical video"}
      </button>
      {problem && (
        <span role="status" style={{ fontSize: 12.5, color: "#c0c0c8" }}>
          {problem}
        </span>
      )}
    </>
  );
}
