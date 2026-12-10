"use client";

/* The ring around a person in a call moves with their voice.

   Every element that draws a person in a call carries
   `data-voice="<their identity>"` (several identities for a "+N"). While
   the call is up, one loop reads how loud each microphone is right now
   and writes it to those elements: `data-talking` while their ring is
   up, and `--voice` (0..1) for how wide it is (agora.css). Nothing goes
   through React, so sixty updates a second cost no renders.

   Where the loudness comes from: an analyser on each microphone's sound
   as it arrives, your own included, all on one audio context that plays
   nothing itself. Where that can't be had, the call server's figure
   stands in (voiceLevel.ts levelOfReported):
     · iPhones and iPads: Web Audio beside a call has killed the tab
       there (useAgoraCall, IOS_TOUCH), so none is made;
     · an audio context the browser has not let start yet;
     · a tap that hands over pure silence while the server hears the
       person talking (some browsers do that for incoming call audio). */

import { useEffect } from "react";
import { Track, type Participant, type Room } from "livekit-client";
import { levelOf, levelOfReported, VoiceTrace, voiceShown } from "./voiceLevel";
import { IOS_TOUCH } from "./useAgoraCall";

type Tap = {
  track: MediaStreamTrack;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  /** It has produced sound at least once. */
  heard: boolean;
  /** How long the server has heard them while this tap has heard nothing. */
  deafMs: number;
};

const SYNC_MS = 500;  // how often the microphones in the call are looked over
const DEAF_MS = 1200; // a tap silent this long under a talking person is given up on

export function useVoiceOutlines(getRoom: () => Room | null, on: boolean): void {
  useEffect(() => {
    if (!on || typeof window === "undefined") return;
    const AudioCtx: typeof AudioContext | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    const canListen = !IOS_TOUCH && !!AudioCtx;

    let ctx: AudioContext | null = null;
    const taps = new Map<string, Tap>();
    const traces = new Map<string, VoiceTrace>();
    const written = new WeakMap<Element, string>();
    const block = new Float32Array(512);
    let raf = 0;
    let last = performance.now();
    let syncedAt = -SYNC_MS;

    const untap = (tap: Tap) => {
      try { tap.source.disconnect(); } catch { /* already gone */ }
    };
    const wake = () => {
      if (ctx && ctx.state === "suspended") void ctx.resume().catch(() => undefined);
    };

    /* An analyser on every microphone in the call; gone when its person
       or their microphone is. */
    const sync = (people: Participant[]) => {
      const present = new Set<string>();
      for (const p of people) {
        const mst = p.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack;
        if (!mst || mst.readyState !== "live") continue;
        present.add(p.identity);
        const had = taps.get(p.identity);
        if (had?.track === mst) continue;
        if (had) untap(had);
        taps.delete(p.identity);
        try {
          ctx ??= new AudioCtx!();
          wake();
          const source = ctx.createMediaStreamSource(new MediaStream([mst]));
          const analyser = ctx.createAnalyser();
          analyser.fftSize = block.length;
          analyser.smoothingTimeConstant = 0;
          source.connect(analyser); // and nowhere else: this context makes no sound
          taps.set(p.identity, { track: mst, source, analyser, heard: false, deafMs: 0 });
        } catch {
          /* no tap for them: the server's figure draws their ring */
        }
      }
      for (const [id, tap] of taps) {
        if (present.has(id)) continue;
        untap(tap);
        taps.delete(id);
      }
    };

    const paint = () => {
      document.querySelectorAll<HTMLElement>("[data-voice]").forEach((el) => {
        const show = voiceShown(el.dataset.voice ?? "", traces);
        if (written.get(el) === show) return;
        written.set(el, show);
        if (show) {
          el.style.setProperty("--voice", show);
          el.setAttribute("data-talking", "");
        } else {
          el.style.removeProperty("--voice");
          el.removeAttribute("data-talking");
        }
      });
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(100, Math.max(0, now - last));
      last = now;
      try {
        const room = getRoom();
        const people: Participant[] = room ? [room.localParticipant, ...room.remoteParticipants.values()] : [];
        if (canListen && now - syncedAt >= SYNC_MS) {
          syncedAt = now;
          sync(people);
        }
        const listening = ctx?.state === "running";
        const here = new Set<string>();
        for (const p of people) {
          here.add(p.identity);
          const reported = levelOfReported(p.audioLevel, p.isSpeaking);
          const tap = listening ? taps.get(p.identity) : undefined;
          let raw = reported;
          if (tap && tap.deafMs < DEAF_MS) {
            tap.analyser.getFloatTimeDomainData(block);
            raw = levelOf(block);
            if (raw > 0) {
              tap.heard = true;
              tap.deafMs = 0;
            } else if (!tap.heard && reported > 0) {
              tap.deafMs += dt;
            }
          }
          let trace = traces.get(p.identity);
          if (!trace) traces.set(p.identity, (trace = new VoiceTrace()));
          trace.step(raw, dt);
        }
        for (const id of traces.keys()) if (!here.has(id)) traces.delete(id);
        paint();
      } catch {
        /* a frame that fails is skipped; the next one tries again */
      }
    };

    /* A browser may hold an audio context back until the page is used. */
    const gestures = ["pointerdown", "keydown", "touchend"] as const;
    gestures.forEach((g) => document.addEventListener(g, wake, { passive: true }));
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      gestures.forEach((g) => document.removeEventListener(g, wake));
      taps.forEach(untap);
      taps.clear();
      traces.clear();
      paint(); // every ring down
      void ctx?.close().catch(() => undefined);
    };
  }, [getRoom, on]);
}
