"use client";

/* AgoraSphere's own VOD player chrome — a bare <video> under a custom
   control bar (play/pause, 10s back and forward, gold seek bar,
   elapsed/total, mute + volume, speed, picture in picture, AirPlay or
   Cast where the browser has them, fullscreen) instead of the browser's
   stock controls, so replays look the same everywhere.

   Shared by the community-thread ReplayEmbed and the replay page; the
   page passes a ref (transcript click-to-seek writes currentTime) and
   an onTimeUpdate (transcript highlight follows playback).

   Controls fade while playing and reappear on any pointer or key
   activity. Keyboard on the focused player: space/k toggles, ←/→ scrub
   5s, j/l 10s, </> slow down and speed up, m mutes, f fullscreens,
   p picture in picture, t theater and a the audience's cam (where the
   page offers them). */

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useHlsSource } from "./HlsPlayer";
import { Icon } from "@/components/icons";
import { seekSpot } from "@/lib/seekSpot";
import ClipEditor from "./ClipEditor";
import "./replay-player.css";

function fmtTime(s: number): string {
  if (!Number.isFinite(s) || s < 0) return "0:00";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60).toString().padStart(2, "0");
  return h > 0 ? `${h}:${m.toString().padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
/** The longest a ready video waits to learn where it opens (startPending). */
const START_WAIT_MS = 2500;
const RATE_KEY = "agora:replay-rate";

type CastableVideo = HTMLVideoElement & {
  /* Safari's AirPlay picker. */
  webkitShowPlaybackTargetPicker?: () => void;
  /* The Remote Playback API (Chrome's Cast). */
  remote?: { watchAvailability: (cb: (available: boolean) => void) => Promise<number>; cancelWatchAvailability: (id?: number) => Promise<void>; prompt: () => Promise<void> };
};

/** The page's own Clip button: pressing it opens the editor over the video
    at the moment showing, and closes it again. */
export interface ClipButton { press: () => void }
/** What that button should look like: the video isn't there yet, a clip
    can be made, or the editor is open. */
export type ClipState = "wait" | "ready" | "open";

export interface ReplayPlayerProps {
  src: string | null;
  poster?: string;
  onTimeUpdate?: (t: number) => void;
  onSeeking?: () => void;
  /** Rendered when the playlist can't load (still finalizing, pruned). */
  errorFallback?: React.ReactNode;
  /** Reports the load-error state up (null = healthy). */
  onError?: (msg: string | null) => void;
  /** Play only this window of the VOD (a clip, or a trimmed recording):
      starts there, pauses at the end, and the seek bar maps just the
      range. An end at or before the start plays on to the end of the
      recording (a recording trimmed only at its start). */
  range?: { start: number; end: number } | null;
  /** Where the recording opens, in video seconds, unless the viewer has
      already moved past it (the first speech: lib/recordingStart). Once
      per source; the whole recording stays on the seek bar. With a
      range, only when it falls inside it (otherwise the range's start). */
  startAt?: number | null;
  /** `startAt` isn't known yet (the page is still working it out): an
      autoplay waits for it, so the video never starts at 0:00 and then
      jumps. Not for long: after START_WAIT_MS with the video ready it
      plays from the start, and startAt applies if it turns up. */
  startPending?: boolean;
  /** Start playing as soon as it can (a recording or clip opened on its
      own page; not one embedded in a post). Where the browser won't play
      sound before a click, it starts muted with a "Click for sound". */
  autoPlay?: boolean;
  /** Enable the ✂ control: viewers mark [start, end] at the current
      position and the range is saved to the clips table for this room. */
  clipRoomId?: string | null;
  /** The page draws the Clip button itself (the recording's page has it
      under the video, beside Share: Jordan, 2026-12-15), so the controls
      leave it out. It presses this, and looks as onClipState says. */
  clipButton?: React.Ref<ClipButton>;
  onClipState?: (state: ClipState) => void;
  /** Theater view, as on YouTube: the page lays the player across its
      whole width. Passing onTheaterChange adds the button (and the t
      key); the page owns the state and the layout. */
  theater?: boolean;
  onTheaterChange?: (next: boolean) => void;
  /** The audience's cam (RoomCam, which the page draws in `overlay`):
      passing onAudienceChange adds its button (and the a key); the page
      owns whether it is showing. */
  audience?: boolean;
  onAudienceChange?: (next: boolean) => void;
  /** Moments marked on the seek bar (the fact checks), in video seconds. */
  marks?: Array<{ at: number; color: string; label: string }>;
  /** Drawn over the picture, under the controls, in full screen too (the
      fact check for the moment playing). Hidden while clipping. */
  overlay?: React.ReactNode;
  style?: React.CSSProperties;
}

const ReplayPlayer = forwardRef<HTMLVideoElement | null, ReplayPlayerProps>(
  function ReplayPlayer({ src, poster, onTimeUpdate, onSeeking, errorFallback, onError, range, startAt, startPending = false, autoPlay = false, clipRoomId, clipButton, onClipState, theater = false, onTheaterChange, audience = true, onAudienceChange, marks, overlay, style }, fwdRef) {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const barRef = useRef<HTMLDivElement | null>(null);
    useImperativeHandle(fwdRef, () => videoRef.current as HTMLVideoElement);

    const { error } = useHlsSource(videoRef, src, { live: false, autoplay: false });
    useEffect(() => { onError?.(error); }, [error, onError]);

    const [playing, setPlaying] = useState(false);
    const [time, setTime] = useState(0);
    const [dur, setDur] = useState(0);
    const [muted, setMuted] = useState(false);
    const [vol, setVol] = useState(1);
    const [fs, setFs] = useState(false);
    const [rate, setRate] = useState(1);
    const [rateMenu, setRateMenu] = useState(false);
    const [pip, setPip] = useState(false);
    const [canPip, setCanPip] = useState(false);
    const [airplay, setAirplay] = useState(false);
    const [cast, setCast] = useState(false);
    const [chrome, setChrome] = useState(true);
    const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const draggingRef = useRef(false);

    /* Range playback (clips): all bar math happens inside the window. */
    const rStart = range ? Math.max(0, range.start) : 0;
    const rEnd = range && range.end > range.start ? range.end : null;
    const eDur = rEnd !== null ? rEnd - rStart : Math.max(0, dur - rStart);

    /* A recording opens at its first speech (startAt), once per source,
       as soon as both the video and the moment are known — whichever
       comes second. A viewer already past it is left where they are. */
    const openAt = typeof startAt === "number" && startAt > rStart && (rEnd === null || startAt < rEnd) ? startAt : null;
    const openedRef = useRef<string | null>(null);
    const openAtStart = useCallback(() => {
      const v = videoRef.current;
      if (!v || openAt === null || !src || v.readyState < 1 || openedRef.current === src) return;
      openedRef.current = src;
      if (v.currentTime < openAt) v.currentTime = Math.min(openAt, Math.max(0, (v.duration || openAt) - 1));
    }, [openAt, src]);
    useEffect(() => { openAtStart(); }, [openAtStart]);

    /* Autoplay (Jordan, 2026-12-06: "videos should auto play when you
       click one"). Opened by a click inside the site, the browser lets it
       play with sound; opened cold (a pasted link, a new tab) it won't, so
       it plays muted and offers the sound. Once per source. */
    const [soundBlocked, setSoundBlocked] = useState(false);
    /* Whether this source has played yet, and whether an autoplay is still
       on its way: the big start button is only for a video that waits to
       be pressed, and never flashes up before an autoplay begins. */
    const [started, setStarted] = useState(false);
    const [awaitingAuto, setAwaitingAuto] = useState(autoPlay);
    /* The video can be played (its length and size are in), a picture
       has actually moved on screen, and whether playback has stopped to
       load more. Until the first moving picture an autoplaying video is
       covered by its still with a spinner, and the controls stay away:
       it used to show a black box with a 0:00 control bar, then the
       opening frame, then jump to the first words and freeze while that
       part loaded (Jordan, 2026-12-09: "super delayed… very choppy up
       until the video playing… showing up with the video controls"). */
    const [ready, setReady] = useState(false);
    const [firstFrame, setFirstFrame] = useState(false);
    const [buffering, setBuffering] = useState(false);
    const [waitedOut, setWaitedOut] = useState(false);
    const [seenSrc, setSeenSrc] = useState(src);
    if (src !== seenSrc) {
      setSeenSrc(src);
      setStarted(false);
      setAwaitingAuto(autoPlay);
      setReady(false);
      setFirstFrame(false);
      setBuffering(false);
      setWaitedOut(false);
    }
    /* Waiting to learn where it opens, but not past START_WAIT_MS of a
       video that could already be playing. */
    const holding = startPending && !waitedOut;
    useEffect(() => {
      if (!ready || !startPending || waitedOut) return;
      const t = setTimeout(() => setWaitedOut(true), START_WAIT_MS);
      return () => clearTimeout(t);
    }, [ready, startPending, waitedOut]);
    const autoplayedRef = useRef<string | null>(null);
    const startPlaying = useCallback(() => {
      const v = videoRef.current;
      if (!autoPlay || !v || !src || holding || v.readyState < 1 || autoplayedRef.current === src) return;
      autoplayedRef.current = src;
      /* To where it opens first, then play: the other way round shows
         the opening frame, then stalls on the jump. */
      openAtStart();
      v.play().catch((err: unknown) => {
        if (!(err instanceof DOMException) || err.name !== "NotAllowedError") { setAwaitingAuto(false); return; }
        v.muted = true;
        v.play().then(() => setSoundBlocked(true)).catch(() => setAwaitingAuto(false));
      });
    }, [autoPlay, src, holding, openAtStart]);
    /* The wait ending (the moment arrived, or it was given up on) starts
       a video that was ready and holding. */
    useEffect(() => { startPlaying(); }, [startPlaying]);

    /* The seek bar: how far the video has loaded, where the pointer is
       over it (its time shows there), and whether it's being dragged. */
    const [buffered, setBuffered] = useState(0);
    const [hoverAt, setHoverAt] = useState<number | null>(null);
    const [dragging, setDragging] = useState(false);
    const readBuffered = useCallback((v: HTMLVideoElement) => {
      for (let i = 0; i < v.buffered.length; i++) {
        if (v.buffered.start(i) <= v.currentTime + 0.5 && v.buffered.end(i) >= v.currentTime) {
          setBuffered(v.buffered.end(i));
          return;
        }
      }
    }, []);

    /* ✂ opens the Twitch-style editor over the video: the last ~30s are
       pre-selected and the viewer trims with drag handles while the
       selection loops. */
    const [editorAt, setEditorAt] = useState<number | null>(null);
    const openClipEditor = useCallback(() => {
      const v = videoRef.current;
      if (!v || !clipRoomId) return;
      v.pause();
      setEditorAt(v.currentTime);
    }, [clipRoomId]);
    const clipState: ClipState = editorAt !== null ? "open" : dur > 0 ? "ready" : "wait";
    useImperativeHandle(clipButton, () => ({
      press: () => {
        if (clipState === "open") { setEditorAt(null); return; }
        if (clipState === "wait") return;
        openClipEditor();
        /* The button is under the video, so part of the video may be off
           the screen; and Escape closes the editor from inside it. */
        const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        wrapRef.current?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
        wrapRef.current?.focus({ preventScroll: true });
      },
    }), [clipState, openClipEditor]);
    useEffect(() => { onClipState?.(clipState); }, [clipState, onClipState]);

    /* Controls linger 2.6s after the last activity while playing. */
    const poke = useCallback(() => {
      setChrome(true);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => {
        const v = videoRef.current;
        if (v && !v.paused && !draggingRef.current) setChrome(false);
      }, 2600);
    }, []);
    useEffect(() => () => { if (hideTimer.current) clearTimeout(hideTimer.current); }, []);

    const toggle = useCallback(() => {
      const v = videoRef.current;
      if (!v) return;
      if (v.paused) {
        // replaying a finished clip restarts at the range start
        if (rEnd !== null && v.currentTime >= rEnd - 0.1) v.currentTime = rStart;
        v.play().catch(() => {});
      } else v.pause();
      poke();
    }, [poke, rStart, rEnd]);

    const seekBy = useCallback((delta: number) => {
      const v = videoRef.current;
      if (!v) return;
      const lo = rStart;
      const hi = rEnd ?? (v.duration || 0);
      v.currentTime = seekSpot(Math.max(lo, Math.min(hi, v.currentTime + delta)), v.duration);
      poke();
    }, [poke, rStart, rEnd]);

    const toggleFs = useCallback(() => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else if (wrapRef.current?.requestFullscreen) wrapRef.current.requestFullscreen().catch(() => {});
      else {
        /* iPhone Safari has no element fullscreen API — only the video
           element's own webkitEnterFullscreen. */
        const v = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
        v?.webkitEnterFullscreen?.();
      }
      poke();
    }, [poke]);

    /* Speed: remembered on this browser, applied to every replay. */
    const applyRate = useCallback((r: number) => {
      const v = videoRef.current;
      if (v) v.playbackRate = r;
      setRate(r);
      try { localStorage.setItem(RATE_KEY, String(r)); } catch { /* private mode */ }
    }, []);
    const stepRate = useCallback((dir: 1 | -1) => {
      const i = RATES.indexOf(rate);
      applyRate(RATES[Math.max(0, Math.min(RATES.length - 1, (i < 0 ? 2 : i) + dir))]);
      poke();
    }, [rate, applyRate, poke]);
    useEffect(() => {
      let saved = 1;
      try { saved = Number(localStorage.getItem(RATE_KEY)) || 1; } catch { /* private mode */ }
      const v = videoRef.current;
      if (v && RATES.includes(saved)) {
        v.playbackRate = saved;
        v.defaultPlaybackRate = saved;
        queueMicrotask(() => setRate(saved));
      }
    }, [src]);

    /* Picture in picture, AirPlay (Safari) and Cast (the Remote Playback
       API — Chrome): each shows only where the browser offers it. */
    useEffect(() => {
      const v = videoRef.current as CastableVideo | null;
      if (!v) return;
      const onEnterPip = () => setPip(true);
      const onLeavePip = () => setPip(false);
      v.addEventListener("enterpictureinpicture", onEnterPip);
      v.addEventListener("leavepictureinpicture", onLeavePip);
      queueMicrotask(() => setCanPip(typeof document !== "undefined" && !!document.pictureInPictureEnabled && typeof v.requestPictureInPicture === "function"));
      const onTargets = (e: Event) => setAirplay((e as Event & { availability?: string }).availability === "available");
      if ("WebKitPlaybackTargetAvailabilityEvent" in window) v.addEventListener("webkitplaybacktargetavailabilitychanged", onTargets);
      let watch: number | undefined;
      v.remote?.watchAvailability((available) => setCast(available)).then((id) => { watch = id; }).catch(() => {});
      return () => {
        v.removeEventListener("enterpictureinpicture", onEnterPip);
        v.removeEventListener("leavepictureinpicture", onLeavePip);
        v.removeEventListener("webkitplaybacktargetavailabilitychanged", onTargets);
        if (watch !== undefined) v.remote?.cancelWatchAvailability(watch).catch(() => {});
      };
    }, [src]);
    const togglePip = useCallback(() => {
      const v = videoRef.current;
      if (!v) return;
      if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
      else v.requestPictureInPicture?.().catch(() => {});
      poke();
    }, [poke]);
    const pickAirplay = useCallback(() => { (videoRef.current as CastableVideo | null)?.webkitShowPlaybackTargetPicker?.(); }, []);
    const pickCast = useCallback(() => { (videoRef.current as CastableVideo | null)?.remote?.prompt().catch(() => {}); }, []);

    useEffect(() => {
      const onFs = () => setFs(document.fullscreenElement === wrapRef.current);
      document.addEventListener("fullscreenchange", onFs);
      return () => document.removeEventListener("fullscreenchange", onFs);
    }, []);

    /* Seek bar: click or drag anywhere on the track. */
    const seekToClientX = useCallback((clientX: number) => {
      const bar = barRef.current, v = videoRef.current;
      if (!bar || !v || !v.duration) return;
      const r = bar.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      const span = rEnd !== null ? rEnd - rStart : v.duration - rStart;
      v.currentTime = seekSpot(rStart + pct * span, v.duration);
      setTime(v.currentTime);
    }, [rStart, rEnd]);
    const onBarPointerDown = useCallback((e: React.PointerEvent) => {
      draggingRef.current = true;
      setDragging(true);
      seekToClientX(e.clientX);
      const move = (ev: PointerEvent) => seekToClientX(ev.clientX);
      const up = () => {
        draggingRef.current = false;
        setDragging(false);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        poke();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    }, [seekToClientX, poke]);

    const setVolume = useCallback((nv: number) => {
      const v = videoRef.current;
      if (!v) return;
      v.volume = nv;
      v.muted = nv === 0;
      setVol(nv);
      setMuted(nv === 0);
      poke();
    }, [poke]);

    if (error) {
      return <>{errorFallback ?? null}</>;
    }

    /* An autoplay on its way (or begun) with no moving picture yet. */
    const covering = autoPlay && !firstFrame && (awaitingAuto || playing);
    const shownTime = Math.max(0, time - rStart);
    const pct = eDur > 0 ? Math.min(100, (shownTime / eDur) * 100) : 0;

    return (
      <div
        ref={wrapRef}
        tabIndex={0}
        onPointerMove={poke}
        onPointerDown={poke}
        onKeyDown={(e) => {
          if (editorAt !== null) {
            // typing a clip title must not drive the player
            if (e.key === "Escape") setEditorAt(null);
            return;
          }
          if (e.key === " " || e.key === "k") { e.preventDefault(); toggle(); }
          else if (e.key === "ArrowLeft") { e.preventDefault(); seekBy(-5); }
          else if (e.key === "ArrowRight") { e.preventDefault(); seekBy(5); }
          else if (e.key === "j") { seekBy(-10); }
          else if (e.key === "l") { seekBy(10); }
          else if (e.key === "<" || e.key === ",") { stepRate(-1); }
          else if (e.key === ">" || e.key === ".") { stepRate(1); }
          else if (e.key === "m") { setVolume(muted ? (vol || 1) : 0); }
          else if (e.key === "f") { toggleFs(); }
          else if (e.key === "p" && canPip) { togglePip(); }
          else if (e.key === "t" && onTheaterChange && !fs) { onTheaterChange(!theater); }
          else if (e.key === "a" && onAudienceChange) { onAudienceChange(!audience); }
        }}
        style={{
          position: "relative", width: "100%", borderRadius: fs ? 0 : 12,
          overflow: "hidden", background: "black", outline: "none",
          cursor: chrome ? "default" : "none",
          scrollMarginTop: "calc(var(--nav-height, 60px) + 8px)",
          ...style,
        }}
      >
        <video
          ref={videoRef}
          playsInline
          x-webkit-airplay="allow"
          /* One that plays by itself loads ahead from the start; one that
             waits to be pressed (in a post) only finds out what it is. */
          preload={autoPlay ? "auto" : "metadata"}
          poster={poster}
          onClick={toggle}
          onDoubleClick={toggleFs}
          onPlay={() => { setPlaying(true); setStarted(true); setAwaitingAuto(false); poke(); }}
          onPlaying={() => { setFirstFrame(true); setBuffering(false); }}
          onWaiting={() => setBuffering(true)}
          onCanPlay={() => setBuffering(false)}
          onProgress={(e) => readBuffered(e.currentTarget)}
          onPause={() => { setPlaying(false); setChrome(true); }}
          onEnded={() => { setPlaying(false); setChrome(true); setBuffering(false); }}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            // clip playback stops at the range's end
            if (rEnd !== null && v.currentTime >= rEnd && !v.paused) v.pause();
            // and never plays what's before its start (a seek from outside)
            if (range && rStart > 0 && v.currentTime < rStart - 0.25) v.currentTime = rStart;
            setTime(v.currentTime);
            readBuffered(v);
            onTimeUpdate?.(v.currentTime);
          }}
          onDurationChange={(e) => {
            const v = e.currentTarget;
            setDur(v.duration);
            // clip playback opens at the range's start
            if (rStart > 0 && v.currentTime < rStart) v.currentTime = rStart;
            // a recording opens where someone first speaks
            openAtStart();
          }}
          onLoadedMetadata={() => { setReady(true); startPlaying(); }}
          onSeeking={onSeeking}
          onVolumeChange={(e) => {
            setMuted(e.currentTarget.muted);
            setVol(e.currentTarget.volume);
            if (!e.currentTarget.muted) setSoundBlocked(false);
          }}
          style={{ display: "block", width: "100%", height: fs ? "100%" : undefined, aspectRatio: fs ? undefined : "16 / 9", objectFit: "contain" }}
        />

        {/* Until an autoplaying video's first moving picture: its still
            (or plain black) over whatever the element is showing. */}
        {covering && (
          <div className="rp-cover" aria-hidden>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {poster && <img src={poster} alt="" />}
          </div>
        )}
        {/* Loading: before the first picture, and whenever playback
            stops for more of the video (it fades in after a beat, so a
            quick start or a short hiccup shows nothing). */}
        {(covering || (buffering && playing)) && editorAt === null && (
          <span className="rp-spinner" role="status" aria-label="Loading" />
        )}

        {overlay && editorAt === null && !covering && overlay}

        {/* Autoplay had to start muted: the sound is a click away. Solid
            black, top right, clear of the fact-check card on the left. */}
        {soundBlocked && editorAt === null && (
          <button
            onClick={(e) => { e.stopPropagation(); setVolume(vol || 1); setSoundBlocked(false); }}
            className="cursor-pointer"
            style={{
              position: "absolute", top: 12, right: 12, zIndex: 3,
              display: "inline-flex", alignItems: "center", gap: 7,
              padding: "7px 12px", borderRadius: 8,
              background: "#000", border: "0.5px solid #3a3a44", color: "#f5f5f0",
              fontFamily: "inherit", fontSize: 12.5, fontWeight: 600,
            }}
          >
            <Icon name="volume-x" size={15} /> Click for sound
          </button>
        )}

        {/* The start button: only for a video waiting to be pressed (one
            embedded in a post) — never while an autoplay is starting, and
            not again on pause, where the bar's own play/pause does it. */}
        {!playing && !started && !awaitingAuto && editorAt === null && (
          <button onClick={toggle} aria-label="Play" className="rp-start">
            <Icon name="play" />
          </button>
        )}

        {/* Control bar (replay-player.css) */}
        <div
          className="rp-bar"
          style={{
            opacity: chrome && editorAt === null && !covering ? 1 : 0,
            pointerEvents: chrome && editorAt === null && !covering ? "auto" : "none",
          }}
        >
          {/* Seek: thin until the pointer is over it, then thicker, with
              the handle and the time under the pointer. */}
          <div
            ref={barRef}
            onPointerDown={onBarPointerDown}
            onPointerMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setHoverAt(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
            }}
            onPointerLeave={() => setHoverAt(null)}
            role="slider"
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={Math.floor(eDur)}
            aria-valuenow={Math.floor(shownTime)}
            aria-valuetext={`${fmtTime(shownTime)} of ${fmtTime(eDur)}`}
            className={`rp-seek${dragging ? " is-dragging" : ""}`}
          >
            {hoverAt !== null && eDur > 0 && (
              <span className="rp-seek-tip" style={{ left: `clamp(24px, ${hoverAt * 100}%, calc(100% - 24px))` }}>
                {fmtTime(hoverAt * eDur)}
              </span>
            )}
            <div className="rp-seek-track">
              <div className="rp-seek-buffered" style={{ width: `${eDur > 0 ? Math.min(100, Math.max(0, ((buffered - rStart) / eDur) * 100)) : 0}%` }} />
              <div className="rp-seek-played" style={{ width: `${pct}%` }} />
              {eDur > 0 && marks?.map((m, i) => {
                const at = ((m.at - rStart) / eDur) * 100;
                if (at < 0 || at > 100) return null;
                return (
                  <span
                    key={i}
                    title={m.label}
                    aria-hidden
                    style={{ position: "absolute", left: `${at}%`, top: -2, width: 3, height: "calc(100% + 4px)", marginLeft: -1.5, borderRadius: 1.5, background: m.color, boxShadow: "0 0 0 1px rgba(0,0,0,0.55)", pointerEvents: "none" }}
                  />
                );
              })}
              <div className="rp-seek-thumb" style={{ left: `${pct}%` }} />
            </div>
          </div>

          {/* Play/pause leads, a size up; the 10-second skips beside it;
              the volume slides out of its speaker; the time; then speed
              and the rest at the far end. Icons brighten on hover. */}
          <div className="rp-controls">
            <button onClick={toggle} aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause (k)" : "Play (k)"} className="rp-btn rp-play">
              <Icon name={playing ? "pause" : "play"} />
            </button>
            <button onClick={() => seekBy(-10)} aria-label="Back 10 seconds" title="Back 10 seconds (j)" className="rp-btn rp-skip">
              <Icon name="rotate-ccw" />
            </button>
            <button onClick={() => seekBy(10)} aria-label="Forward 10 seconds" title="Forward 10 seconds (l)" className="rp-btn rp-skip">
              <Icon name="rotate-cw" />
            </button>
            <span className="rp-volume">
              <button onClick={() => setVolume(muted ? (vol || 1) : 0)} aria-label={muted ? "Unmute" : "Mute"} title={muted ? "Unmute (m)" : "Mute (m)"} className="rp-btn rp-mute">
                <Icon name={muted || vol === 0 ? "volume-x" : "volume-2"} />
              </button>
              <input
                type="range"
                min={0} max={1} step={0.05}
                value={muted ? 0 : vol}
                onChange={(e) => setVolume(Number(e.target.value))}
                aria-label="Volume"
                className="rp-vol"
                style={{ ["--rp-vol" as string]: `${(muted ? 0 : vol) * 100}%` }}
              />
            </span>
            <span className="rp-time">
              {fmtTime(shownTime)} <span className="rp-time-total">/ {fmtTime(eDur)}</span>
            </span>
            <span style={{ flex: 1 }} />
            <span style={{ position: "relative", display: "inline-flex" }}>
              <button
                onClick={() => { setRateMenu((o) => !o); poke(); }}
                aria-label={`Playback speed, ${rate}×`}
                aria-haspopup="menu"
                aria-expanded={rateMenu}
                title="Playback speed (< >)"
                className={`rp-btn rp-rate${rate !== 1 ? " is-on" : ""}`}
              >
                {rate}×
              </button>
              {rateMenu && (
                <span role="menu" aria-label="Playback speed" className="rp-rate-menu">
                  {RATES.map((r) => (
                    <button
                      key={r}
                      role="menuitemradio"
                      aria-checked={r === rate}
                      onClick={() => { applyRate(r); setRateMenu(false); poke(); }}
                      className={`rp-rate-item${r === rate ? " is-on" : ""}`}
                    >
                      {r === 1 ? "Normal" : `${r}×`}
                    </button>
                  ))}
                </span>
              )}
            </span>
            {clipRoomId && !clipButton && (
              <button onClick={openClipEditor} aria-label="Clip this moment" title="Clip this moment" className="rp-btn">
                <Icon name="scissors" />
              </button>
            )}
            {canPip && (
              <button onClick={togglePip} aria-label={pip ? "Exit picture in picture" : "Picture in picture"} title="Picture in picture (p)" className={`rp-btn${pip ? " is-on" : ""}`}>
                <Icon name="picture-in-picture" />
              </button>
            )}
            {airplay && (
              <button onClick={pickAirplay} aria-label="AirPlay" title="AirPlay" className="rp-btn">
                <Icon name="airplay" />
              </button>
            )}
            {cast && (
              <button onClick={pickCast} aria-label="Cast" title="Cast to a device" className="rp-btn">
                <Icon name="cast" />
              </button>
            )}
            {onAudienceChange && (
              <button
                onClick={() => onAudienceChange(!audience)}
                aria-label={audience ? "Hide the audience" : "Show the audience"}
                aria-pressed={audience}
                title={audience ? "Hide the audience (a)" : "Show the audience (a)"}
                className={`rp-btn rp-audience${audience ? " is-on" : ""}`}
              >
                <Icon name="users" />
              </button>
            )}
            {onTheaterChange && !fs && (
              <button
                onClick={() => onTheaterChange(!theater)}
                aria-label={theater ? "Default view" : "Theater mode"}
                aria-pressed={theater}
                title={theater ? "Default view (t)" : "Theater mode (t)"}
                className={`rp-btn rp-theater${theater ? " is-on" : ""}`}
              >
                <Icon name="rectangle-horizontal" />
              </button>
            )}
            <button onClick={toggleFs} aria-label={fs ? "Exit fullscreen" : "Fullscreen"} title={fs ? "Exit fullscreen (f)" : "Fullscreen (f)"} className="rp-btn">
              <Icon name={fs ? "minimize" : "maximize"} />
            </button>
          </div>
        </div>

        {clipRoomId && editorAt !== null && (
          <ClipEditor
            videoRef={videoRef}
            duration={dur}
            captureAt={editorAt}
            roomId={clipRoomId}
            onClose={() => setEditorAt(null)}
          />
        )}
      </div>
    );
  }
);

export default ReplayPlayer;
