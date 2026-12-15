"use client";

/* The page an upright clip is filmed on (app/clip/[id]/vertical): the
   frame (VerticalClip), the recording's sound, and the clock the two
   share.

   Opened by LiveKit's recorder (`film`), it has no controls: it waits
   until the page is what is on screen, the amphitheater is drawn and the
   video can play from the clip's first moment, logs START_RECORDING, plays the clip once, and
   logs END_RECORDING, which is where the file ends (the recorder's own
   signals, lib/filming). Opened by a person it is the same frame sized
   to their window, played by a click.

   A made-up script has no video: the clock runs by itself, and can be
   held at a moment for a picture of it (`at`). */

import { useCallback, useEffect, useRef, useState } from "react";
import VerticalClip from "./VerticalClip";
import { useHlsSource } from "@/components/agora/HlsPlayer";
import { stageInView, whenSettled } from "@/lib/filming";
import { FRAME_H, FRAME_W } from "@/lib/clipVertical/grid";
import type { ClipScript } from "@/lib/clipVertical/script";

/** How often the frame is redrawn for the clock: captions and tiles
    need no more, and the crowd keeps its own time. */
const TICK_MS = 66;
/** A made-up clip held at a moment plays this long up to it first, so
    the chat and emoji of that moment are in the picture. */
const RUN_UP = 4;
/** Being filmed, the end is said this long after the clip should have
    finished, if nothing has said it by then. */
const PAST_THE_END = 25;

export default function VerticalClipStage({ script, film = false, at = null }: { script: ClipScript; film?: boolean; at?: number | null }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const video = script.video;
  const { error } = useHlsSource(videoRef, video?.src ?? null, { live: false, autoplay: false });
  const [t, setT] = useState(() => (video ? 0 : at !== null ? Math.max(0, at - RUN_UP) : 0));
  const [running, setRunning] = useState(false);
  /* Held at a moment: the crowd's last few seconds keep going round. */
  const [held, setHeld] = useState<{ crowd: number } | null>(null);
  const [over, setOver] = useState(false);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const fit = () => setScale(Math.min(1, window.innerWidth / FRAME_W, window.innerHeight / FRAME_H));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  /* ── A made-up clip: the clock by itself ── */
  useEffect(() => {
    if (video) return;
    const began = performance.now();
    const from = at !== null ? Math.max(0, at - RUN_UP) : 0;
    queueMicrotask(() => setRunning(true));
    const timer = window.setInterval(() => {
      const now = from + (performance.now() - began) / 1000;
      if (at !== null && now >= at) {
        setT(at);
        setHeld({ crowd: at - RUN_UP + ((now - at) % RUN_UP) });
        return;
      }
      setT(at !== null ? now : now % script.length);
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [video, at, script.length]);

  /* ── A real clip: the video's clock ── */
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !video) return;
    let placed = false;
    const place = () => {
      if (placed) return;
      placed = true;
      el.currentTime = video.start;
    };
    if (el.readyState >= 1) place();
    el.addEventListener("loadedmetadata", place);
    const timer = window.setInterval(() => {
      if (!placed) return;
      const now = el.currentTime - video.start;
      setT(Math.max(0, Math.min(script.length, now)));
      if (now >= script.length && !el.paused) {
        el.pause();
        setOver(true);
      }
    }, TICK_MS);
    const playing = () => setRunning(true);
    const stopped = () => setRunning(false);
    /* The recording ran out first. A clip's end is kept in whole seconds,
       rounded up, so one cut at the very end of a recording ends a moment
       after its video does: the clock above never gets there. */
    const ranOut = () => setOver(true);
    el.addEventListener("ended", ranOut);
    el.addEventListener("playing", playing);
    el.addEventListener("pause", stopped);
    el.addEventListener("waiting", stopped);
    return () => {
      window.clearInterval(timer);
      el.removeEventListener("loadedmetadata", place);
      el.removeEventListener("ended", ranOut);
      el.removeEventListener("playing", playing);
      el.removeEventListener("pause", stopped);
      el.removeEventListener("waiting", stopped);
    };
  }, [video, script.length]);

  /* ── Being filmed: start when the frame is on screen, stop at the end ──
     LiveKit's recorder films from START_RECORDING to END_RECORDING and
     is paid for until it hears the second, so the end is said once,
     whatever happens: the clip over, the video failing (before the
     start or after it), or the clock running past the clip's length
     because the video stalled. */
  const filmRef = useRef({ started: false, ended: false, endWanted: false });
  const endFilm = useCallback(() => {
    const f = filmRef.current;
    if (f.ended) return;
    if (!f.started) {
      f.endWanted = true; // said as soon as the start has been
      return;
    }
    f.ended = true;
    console.log("END_RECORDING");
  }, []);
  useEffect(() => {
    const el = videoRef.current;
    if (!film || !el || !video) return;
    /* The amphitheater is a picture in a film, up once it is drawn. */
    const bowlUp = () => !!document.querySelector(".vc-scene .ag-scene3d[data-drawn]");
    const ready = () => stageInView() && bowlUp() && el.readyState >= 3 && Math.abs(el.currentTime - video.start) < 0.5 && (document.fonts?.status ?? "loaded") === "loaded";
    let lastResort = 0;
    const cancel = whenSettled(
      ready,
      () => {
        const f = filmRef.current;
        f.started = true;
        console.log("START_RECORDING");
        if (f.endWanted) {
          endFilm();
          return;
        }
        void el.play().catch(endFilm);
        lastResort = window.setTimeout(endFilm, (script.length + PAST_THE_END) * 1000);
      },
      { stableMs: 400, capMs: 25_000 }
    );
    return () => {
      cancel();
      window.clearTimeout(lastResort);
    };
  }, [film, video, script.length, endFilm]);
  useEffect(() => {
    if (film && (over || error)) endFilm();
  }, [film, over, error, endFilm]);

  const toggle = () => {
    const el = videoRef.current;
    if (!el || !video || film) return;
    if (over) {
      el.currentTime = video.start;
      setOver(false);
    }
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
  };

  return (
    <div className={`vc-stage${at !== null ? " vc-stage--still" : ""}${held ? " is-held" : ""}`} onClick={toggle}>
      <div style={{ width: FRAME_W * scale, height: FRAME_H * scale }}>
        <div style={{ width: FRAME_W, height: FRAME_H, transform: `scale(${scale})`, transformOrigin: "0 0" }}>
          <VerticalClip script={script} t={t} running={running} crowdT={held?.crowd} filmed={film} />
        </div>
      </div>
      {video && <video ref={videoRef} className="vc-sound" playsInline preload="auto" />}
      {video && !film && !running && (
        <button type="button" className="vc-play" aria-label={over ? "Play again" : "Play"}>
          {error ? "This clip couldn't be loaded." : over ? "Play again" : "Play"}
        </button>
      )}
    </div>
  );
}
