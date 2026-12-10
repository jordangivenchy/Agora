"use client";

/* The ring around a person in a call: up while they talk, down when
   they stop. One ring, one width, the same for everyone looking.

   Every element that draws a person in a call carries
   `data-voice="<their identity>"` (several identities for a "+N"). While
   the call is up this writes `data-talking` on those elements (agora.css
   draws the ring). Nothing goes through React.

   Who decides that someone is talking, best first (voiceLevel.ts has the
   why, and the gate itself):

     1. They do. A browser listens to its own microphone, runs the gate,
        and tells the call "talking" / "quiet" as it changes. Everyone
        draws that. It is the one place the sound can always be read, it
        is ahead of the sound rather than behind it, and every viewer
        sees the same ring. Their own ring is drawn from it directly.
     2. Your ear. Nothing heard from them lately (the app, an iPhone, an
        older page, a hidden page that can't listen): the same gate on
        their voice as it arrives here. Tried on real sound on
        2026-12-10 (app/dev/voice): read once a frame it missed speech
        over a fan at 20 frames a second, so it is metered like your own
        microphone wherever the browser has the meter.
     3. The call server's list of who is speaking: late and coarse, the
        last resort. iPhones and iPads have only this for anyone who
        does not speak for themselves: Web Audio beside a call has
        killed the tab there (useAgoraCall, IOS_TOUCH), so none is made.

   A muted or missing microphone has no ring, whatever anyone says. */

import { useEffect } from "react";
import { ConnectionState, RoomEvent, Track, type Participant, type RemoteParticipant, type Room } from "livekit-client";
import {
  anyTalking,
  dbOf,
  dbOfRms,
  readTalk,
  SAY_AGAIN_QUIET_MS,
  SAY_AGAIN_TALKING_MS,
  stands,
  VoiceGate,
  type Heard,
  type TalkMsg,
  type TalkState,
} from "./voiceLevel";
import { loadVoiceMeter, meterOff, meterOn } from "./voiceMeter";
import { IOS_TOUCH } from "./useAgoraCall";

/** What decided one person's ring this frame, for a readout (app/dev/voice). */
export type VoiceReading = {
  db: number;
  floor: number;
  talking: boolean;
  by: "own" | "word" | "ear" | "server" | "none";
};

type Ear = {
  track: MediaStreamTrack;
  nodes: AudioNode[];
  /** A meter that reads by itself (voiceMeter.ts)… */
  meter: AudioWorkletNode | null;
  /** …or, in a browser without one, a reading taken once a frame. */
  analyser: AnalyserNode | null;
  gate: VoiceGate;
  db: number;
  /** It has produced sound at least once. */
  heard: boolean;
  /** How long the server has heard them while this ear has heard nothing. */
  deafMs: number;
};

const SYNC_MS = 500;  // how often the microphones in the call are looked over
const DEAF_MS = 1200; // an ear silent this long under a talking person is given up on
const SILENT_DB = -100;
/* Speech lives between these; a fan's rumble and a hiss mostly don't. */
const BAND_LOW_HZ = 180;
const BAND_HIGH_HZ = 3600;

export function useVoiceOutlines(
  getRoom: () => Room | null,
  on: boolean,
  onReading?: (identity: string, reading: VoiceReading) => void
): void {
  useEffect(() => {
    if (!on || typeof window === "undefined") return;
    const AudioCtx: typeof AudioContext | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    const canListen = !IOS_TOUCH && !!AudioCtx;

    let dead = false;
    let ctx: AudioContext | null = null;
    /** The meter that reads by itself: not asked for yet, on its way, here, or not to be had. */
    let meter: "unasked" | "loading" | "yes" | "no" = "unasked";
    const ears = new Map<string, Ear>();
    let ownEar: Ear | null = null;
    const heardFrom = new Map<string, Heard>();
    const talking = new Set<string>();
    const written = new WeakMap<Element, boolean>();
    const block = new Float32Array(1024);
    /** How much sound one reading of `block` covers, about a fiftieth of a second. */
    let blockMs = 21;
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    let listeningTo: Room | null = null;
    let raf = 0;
    let last = performance.now();
    let syncedAt = -SYNC_MS;
    /** What this page last told the call about its own voice. */
    let said: TalkState | null = null;
    let saidAt = 0;

    const wake = () => {
      if (ctx && ctx.state === "suspended") void ctx.resume().catch(() => undefined);
    };

    /* ── Telling the call ── */
    const say = (s: TalkState, reliable: boolean, now: number) => {
      const room = getRoom();
      if (!room || room.state !== ConnectionState.Connected) {
        said = null; // not delivered: said again as soon as there is a call to say it to
        return;
      }
      said = s;
      saidAt = now;
      const msg: TalkMsg = { t: "talk", s };
      void room.localParticipant
        .publishData(enc.encode(JSON.stringify(msg)), { reliable, topic: "talk" })
        .catch(() => undefined);
    };
    /** After every stretch of your own microphone: say what changed, and
        say what hasn't again now and then. */
    const tell = (now: number) => {
      const pub = getRoom()?.localParticipant.getTrackPublication(Track.Source.Microphone);
      if (!ownEar || !pub || pub.isMuted) {
        if (said === 1) say(0, true, now);
        said = null;
        return;
      }
      const s: TalkState = ownEar.gate.talking ? 1 : 0;
      if (s !== said) say(s, true, now);
      else if (now - saidAt >= (s ? SAY_AGAIN_TALKING_MS : SAY_AGAIN_QUIET_MS)) say(s, false, now);
    };
    /** This page can no longer tell: the others judge for themselves. */
    const release = () => {
      if (said !== null && said !== -1) say(-1, true, performance.now());
    };

    /* ── Hearing the call ── */
    const onData = (payload: Uint8Array, from?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      if (!from || topic !== "talk") return;
      try {
        const s = readTalk(JSON.parse(dec.decode(payload)));
        if (s === null) return;
        if (s === -1) heardFrom.delete(from.identity);
        else heardFrom.set(from.identity, { s, at: performance.now(), sid: from.sid });
      } catch {
        /* not ours to read */
      }
    };

    /* ── Listening ── */
    const unlisten = (ear: Ear) => {
      if (ear.meter) meterOff(ear.meter);
      for (const n of ear.nodes) {
        try { n.disconnect(); } catch { /* already gone */ }
      }
    };
    const listenTo = (mst: MediaStreamTrack, gate: VoiceGate): Ear | null => {
      try {
        if (!ctx) {
          ctx = new AudioCtx!();
          if (ctx.sampleRate > 0) blockMs = (block.length / ctx.sampleRate) * 1000;
        }
        wake();
        const source = ctx.createMediaStreamSource(new MediaStream([mst]));
        const low = ctx.createBiquadFilter();
        low.type = "highpass";
        low.frequency.value = BAND_LOW_HZ;
        const high = ctx.createBiquadFilter();
        high.type = "lowpass";
        high.frequency.value = BAND_HIGH_HZ;
        source.connect(low);
        low.connect(high);
        const ear: Ear = { track: mst, nodes: [source, low, high], analyser: null, meter: null, gate, db: SILENT_DB, heard: false, deafMs: 0 };
        if (meter === "yes") {
          /* Every stretch of sound, measured where sound is processed:
             exact however few frames this page gets (a slow computer, a
             busy 3D scene), which a reading once a frame is not. */
          ear.meter = meterOn(ctx, high, (rms, ms) => {
            if (dead) return;
            ear.db = dbOfRms(rms);
            ear.gate.step(ear.db, ms);
            if (ownEar !== ear) return;
            const now = performance.now();
            tell(now);
            if (document.hidden && now - syncedAt >= SYNC_MS) look(now); // no frames back there
          });
        } else {
          const analyser = ctx.createAnalyser();
          analyser.fftSize = block.length;
          analyser.smoothingTimeConstant = 0;
          high.connect(analyser); // and nowhere else: it makes no sound
          ear.analyser = analyser;
          ear.nodes.push(analyser);
        }
        if (meter === "unasked") {
          meter = "loading";
          const forCtx = ctx;
          void loadVoiceMeter(forCtx).then((ok) => {
            if (dead || ctx !== forCtx) return;
            meter = ok ? "yes" : "no";
            syncedAt = -SYNC_MS; // look again at once: every ear moves to the meter
          });
        }
        return ear;
      } catch {
        return null; // no ear for them: the server's list draws their ring
      }
    };

    /* An ear on every microphone in the call; gone when its person or
       their microphone is. */
    const sync = (people: Participant[], myId: string | undefined) => {
      const present = new Set<string>();
      for (const p of people) {
        const mst = p.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack;
        if (!mst || mst.readyState !== "live") continue;
        present.add(p.identity);
        const had = ears.get(p.identity);
        const toMeter = meter === "yes" && !!had && !had.meter;
        if (had?.track === mst && !toMeter) continue;
        if (had) unlisten(had);
        ears.delete(p.identity);
        const ear = listenTo(mst, had?.track === mst ? had.gate : new VoiceGate());
        if (ear) ears.set(p.identity, ear);
      }
      for (const [id, ear] of ears) {
        if (present.has(id)) continue;
        unlisten(ear);
        ears.delete(id);
      }
      const mineNow = (myId && ears.get(myId)) || null;
      if (ownEar && !mineNow) release();
      ownEar = mineNow;
    };
    const everyone = (room: Room | null): Participant[] =>
      room ? [room.localParticipant, ...room.remoteParticipants.values()] : [];
    const look = (now: number) => {
      syncedAt = now;
      const room = getRoom();
      sync(everyone(room), room?.localParticipant.identity);
    };

    const paint = () => {
      document.querySelectorAll<HTMLElement>("[data-voice]").forEach((el) => {
        const ring = anyTalking(el.dataset.voice ?? "", talking);
        if (written.get(el) === ring) return;
        written.set(el, ring);
        el.toggleAttribute("data-talking", ring);
      });
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(100, Math.max(0, now - last));
      last = now;
      try {
        const room = getRoom();
        if (room !== listeningTo) {
          hearRoom(room);
          heardFrom.clear();
          said = null;
        }
        const me = room?.localParticipant;
        const people = everyone(room);
        if (canListen && now - syncedAt >= SYNC_MS) look(now);
        const listening = ctx?.state === "running";
        talking.clear();
        const here = new Set<string>();
        for (const p of people) {
          here.add(p.identity);
          const mine = p === me;
          const pub = p.getTrackPublication(Track.Source.Microphone);
          const open = !!pub && !pub.isMuted;
          const ear = listening ? ears.get(p.identity) : undefined;
          if (ear?.analyser) {
            ear.analyser.getFloatTimeDomainData(block);
            ear.db = dbOf(block);
            ear.gate.step(ear.db, dt, blockMs);
          }
          if (ear) {
            if (ear.db > SILENT_DB) {
              ear.heard = true;
              ear.deafMs = 0;
            } else if (!ear.heard && p.isSpeaking) {
              ear.deafMs += dt;
            }
          }
          const hears = !!ear && ear.deafMs < DEAF_MS;
          let ring = false;
          let by: VoiceReading["by"] = "none";
          if (!open) {
            ear?.gate.reset();
          } else if (mine) {
            if (hears) { ring = ear!.gate.talking; by = "own"; }
            else { ring = p.isSpeaking; by = "server"; }
          } else {
            const word = heardFrom.get(p.identity);
            if (stands(word, p.sid, now)) { ring = word.s === 1; by = "word"; }
            else if (hears) { ring = ear!.gate.talking; by = "ear"; }
            else { ring = p.isSpeaking; by = "server"; }
          }
          if (ring) talking.add(p.identity);
          onReading?.(p.identity, { db: ear?.db ?? SILENT_DB, floor: ear?.gate.floor ?? SILENT_DB, talking: ring, by });
        }
        /* Your own microphone read by the frame, not the meter: said from
           here, and only while this page is looked at (a hidden page's
           frames are too few to judge by; it has said so, below). */
        if (ownEar?.analyser && listening && !document.hidden) tell(now);
        for (const id of heardFrom.keys()) if (!here.has(id)) heardFrom.delete(id);
        paint();
      } catch {
        /* a frame that fails is skipped; the next one tries again */
      }
    };

    /* A microphone came, went, or was muted: looked at on the next frame,
       not up to half a second on. Someone who unmutes to speak is ringed
       from their first word. */
    const micsChanged = () => {
      syncedAt = -SYNC_MS;
    };
    const MIC_EVENTS = [
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
    ] as const;
    const hearRoom = (room: Room | null) => {
      if (listeningTo) {
        listeningTo.off(RoomEvent.DataReceived, onData);
        for (const ev of MIC_EVENTS) listeningTo.off(ev, micsChanged);
      }
      if (room) {
        room.on(RoomEvent.DataReceived, onData);
        for (const ev of MIC_EVENTS) room.on(ev, micsChanged);
      }
      listeningTo = room;
    };

    const onVisibility = () => {
      if (document.hidden && ownEar && !ownEar.meter) release();
    };
    /* A hidden page gets no frames, and a timer about once a second: enough
       to notice a microphone that came or went back there. */
    const tick = window.setInterval(() => {
      if (canListen && document.hidden) look(performance.now());
    }, 1000);

    /* A browser may hold an audio context back until the page is used. */
    const gestures = ["pointerdown", "keydown", "touchend"] as const;
    gestures.forEach((g) => document.addEventListener(g, wake, { passive: true }));
    document.addEventListener("visibilitychange", onVisibility);
    raf = requestAnimationFrame(frame);

    return () => {
      if (said === 1) say(0, true, performance.now());
      dead = true;
      cancelAnimationFrame(raf);
      window.clearInterval(tick);
      gestures.forEach((g) => document.removeEventListener(g, wake));
      document.removeEventListener("visibilitychange", onVisibility);
      hearRoom(null);
      ears.forEach(unlisten);
      ears.clear();
      ownEar = null;
      talking.clear();
      paint(); // every ring down
      void ctx?.close().catch(() => undefined);
    };
  }, [getRoom, on, onReading]);
}
