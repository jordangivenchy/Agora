"use client";

/* The voice ring with no call (app/dev/voice): useVoiceOutlines run
   against a stand-in call whose people are made here. Development only. */

import { useCallback, useEffect, useRef, useState } from "react";
import type { Room } from "livekit-client";
import { useVoiceOutlines, type VoiceReading } from "./useVoiceOutlines";
import "@/app/agora/agora.css";

type Who = { id: string; name: string; note: string };
const PEOPLE: Who[] = [
  { id: "you", name: "You", note: "your microphone, once allowed; a made-up voice until then" },
  { id: "you-seen", name: "You, as others see you", note: "drawn only from what your page tells the call" },
  { id: "ana", name: "Ana", note: "a voice arriving over a real connection, judged by ear" },
  { id: "ben", name: "Ben", note: "types, never talks" },
  { id: "cy", name: "Cy", note: "talks with a fan on" },
];

const gainOf = (db: number) => Math.pow(10, db / 20);

/* A stand-in for a voice, made in the audio graph alone so it keeps
   going on a hidden page: a buzz through three mouth-shaped filters,
   rising and falling four times a second, two and a half seconds on and
   two and a half off. */
function madeUpVoice(ctx: AudioContext, opts: { speechDb?: number; noiseDb?: number; clicks?: boolean; offsetS?: number }) {
  const out = ctx.createMediaStreamDestination();
  const stop: Array<() => void> = [];
  const start = (n: AudioScheduledSourceNode, at = 0) => {
    n.start(ctx.currentTime + at);
    stop.push(() => { try { n.stop(); } catch { /* never started */ } });
  };
  if (opts.speechDb !== undefined) {
    const buzz = ctx.createOscillator();
    buzz.type = "sawtooth";
    buzz.frequency.value = 128;
    const mouth = ctx.createGain();
    for (const [hz, g] of [[720, 1], [1240, 0.6], [2600, 0.35]] as const) {
      const f = ctx.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.value = hz;
      f.Q.value = 6;
      const fg = ctx.createGain();
      fg.gain.value = g;
      buzz.connect(f);
      f.connect(fg);
      fg.connect(mouth);
    }
    /* Syllables: the level swings between about a tenth and full. */
    const syllables = ctx.createGain();
    syllables.gain.value = 0.55;
    const beat = ctx.createOscillator();
    beat.frequency.value = 4.1;
    const beatDepth = ctx.createGain();
    beatDepth.gain.value = 0.45;
    beat.connect(beatDepth);
    beatDepth.connect(syllables.gain);
    /* Sentences: on and off. */
    const sentence = ctx.createGain();
    /* Nothing until its first sentence starts. */
    sentence.gain.setValueAtTime(0, ctx.currentTime);
    sentence.gain.setValueAtTime(0.5, ctx.currentTime + (opts.offsetS ?? 0));
    const turn = ctx.createOscillator();
    turn.type = "square";
    turn.frequency.value = 0.2;
    const turnDepth = ctx.createGain();
    turnDepth.gain.value = 0.5;
    turn.connect(turnDepth);
    turnDepth.connect(sentence.gain);
    const level = ctx.createGain();
    level.gain.value = gainOf(opts.speechDb) * 4;
    mouth.connect(syllables);
    syllables.connect(sentence);
    sentence.connect(level);
    level.connect(out);
    start(buzz);
    start(beat);
    start(turn, opts.offsetS ?? 0);
  }
  if (opts.noiseDb !== undefined || opts.clicks) {
    const seconds = 5;
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buf.getChannelData(0);
    const bed = opts.noiseDb !== undefined ? gainOf(opts.noiseDb) * 1.7 : 0;
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * bed;
    if (opts.clicks) {
      /* Keys: a dozen milliseconds each, loud, a few a second. */
      for (let at = 0.2; at < seconds - 0.1; at += 0.12 + Math.random() * 0.3) {
        const from = Math.floor(at * ctx.sampleRate);
        const len = Math.floor(0.012 * ctx.sampleRate);
        for (let i = 0; i < len; i++) data[from + i] += (Math.random() * 2 - 1) * 0.5 * (1 - i / len);
      }
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    noise.connect(out);
    start(noise);
  }
  return { track: out.stream.getAudioTracks()[0], stop: () => stop.forEach((s) => s()) };
}

/* The same track after a trip through a real connection, as a caller's
   voice arrives: encoded, sent, received, decoded. */
async function throughAConnection(track: MediaStreamTrack) {
  const a = new RTCPeerConnection();
  const b = new RTCPeerConnection();
  a.onicecandidate = (e) => { if (e.candidate) void b.addIceCandidate(e.candidate); };
  b.onicecandidate = (e) => { if (e.candidate) void a.addIceCandidate(e.candidate); };
  const arrived = new Promise<MediaStreamTrack>((resolve) => { b.ontrack = (e) => resolve(e.track); });
  a.addTrack(track, new MediaStream([track]));
  const offer = await a.createOffer();
  await a.setLocalDescription(offer);
  await b.setRemoteDescription(offer);
  const answer = await b.createAnswer();
  await b.setLocalDescription(answer);
  await a.setRemoteDescription(answer);
  return { track: await arrived, close: () => { a.close(); b.close(); } };
}

type Seat = { identity: string; sid: string; isSpeaking: boolean; audioLevel: number; mic: MediaStreamTrack | null; muted: boolean };
type Handler = (payload: Uint8Array, from?: unknown, kind?: unknown, topic?: string) => void;

export default function VoicePreview() {
  const [room, setRoom] = useState<Room | null>(null);
  const [started, setStarted] = useState(false);
  const [mic, setMic] = useState<"none" | "asking" | "on" | "refused">("none");
  const [muted, setMuted] = useState(false);
  const [hear, setHear] = useState(false);
  const seats = useRef(new Map<string, Seat>());
  const audioEl = useRef<HTMLAudioElement | null>(null);
  const readouts = useRef(new Map<string, HTMLElement>());
  const saidEl = useRef<HTMLDivElement | null>(null);

  const onReading = useCallback((id: string, r: VoiceReading) => {
    const el = readouts.current.get(id);
    const BY = { own: "its own microphone", word: "what they said", ear: "this page's ear", server: "the call server", none: "nothing (no microphone)" } as const;
    const text = `${r.talking ? "talking" : "quiet"} · by ${BY[r.by]} · ${r.db <= -100 ? "silent" : `${r.db.toFixed(0)} dB`} · room ${r.floor <= -100 ? "?" : `${r.floor.toFixed(0)} dB`}`;
    if (el && el.textContent !== text) el.textContent = text;
    (window as unknown as { __voice?: Record<string, VoiceReading> }).__voice = {
      ...((window as unknown as { __voice?: Record<string, VoiceReading> }).__voice ?? {}),
      [id]: r,
    };
  }, []);
  const getRoom = useCallback(() => room, [room]);
  useVoiceOutlines(getRoom, !!room, onReading);

  /* The stand-in call, built on the first press (sound needs one). */
  useEffect(() => {
    if (!started) return;
    let gone = false;
    const ctx = new AudioContext();
    const made = [
      madeUpVoice(ctx, { speechDb: -24 }),
      madeUpVoice(ctx, { speechDb: -24, offsetS: 1.2 }),
      madeUpVoice(ctx, { noiseDb: -62, clicks: true }),
      madeUpVoice(ctx, { speechDb: -20, noiseDb: -40, offsetS: 2.1 }),
    ];
    let closeLink: (() => void) | null = null;
    const handlers = new Set<Handler>();
    const seat = (id: string, track: MediaStreamTrack | null): Seat => ({ identity: id, sid: `PA_${id}`, isSpeaking: false, audioLevel: 0, mic: track, muted: false });
    const asParticipant = (s: Seat) => ({
      get identity() { return s.identity; },
      get sid() { return s.sid; },
      get isSpeaking() { return s.isSpeaking; },
      get audioLevel() { return s.audioLevel; },
      /* "You, as others see you" has a microphone it can't be heard
         through here: only its word can ring it. */
      getTrackPublication: () => (s.mic || s.identity === "you-seen" ? { track: s.mic ? { mediaStreamTrack: s.mic } : undefined, isMuted: s.muted } : undefined),
    });
    void (async () => {
      const linked = await throughAConnection(made[1].track);
      if (gone) { linked.close(); return; }
      closeLink = linked.close;
      /* A call plays what arrives; a browser only decodes what is played. */
      if (audioEl.current) {
        audioEl.current.srcObject = new MediaStream([linked.track]);
        void audioEl.current.play().catch(() => undefined);
      }
      const all = seats.current;
      all.clear();
      all.set("you", seat("you", made[0].track));
      all.set("you-seen", seat("you-seen", null));
      all.set("ana", seat("ana", linked.track));
      all.set("ben", seat("ben", made[2].track));
      all.set("cy", seat("cy", made[3].track));
      const seen = asParticipant(all.get("you-seen")!);
      const fake = {
        state: "connected",
        localParticipant: {
          ...asParticipant(all.get("you")!),
          get identity() { return "you"; },
          getTrackPublication: asParticipant(all.get("you")!).getTrackPublication,
          /* What your page tells the call goes to the one viewer here. */
          publishData: (data: Uint8Array, opts: { topic?: string; reliable?: boolean }) => {
            const s = (JSON.parse(new TextDecoder().decode(data)) as { s: number }).s;
            if (saidEl.current) {
              const line = document.createElement("div");
              line.textContent = `${new Date().toLocaleTimeString()}  ${s === 1 ? "talking" : s === 0 ? "quiet" : "can't tell"}${opts.reliable ? "" : "  (said again)"}${document.hidden ? "  — while this page was hidden" : ""}`;
              saidEl.current.prepend(line);
              while (saidEl.current.childElementCount > 12) saidEl.current.lastElementChild?.remove();
            }
            handlers.forEach((h) => h(data, seen, undefined, opts.topic));
            return Promise.resolve();
          },
        },
        remoteParticipants: new Map(["you-seen", "ana", "ben", "cy"].map((id) => [id, id === "you-seen" ? seen : asParticipant(all.get(id)!)])),
        on: (_ev: string, cb: Handler) => { handlers.add(cb); },
        off: (_ev: string, cb: Handler) => { handlers.delete(cb); },
      };
      setRoom(fake as unknown as Room);
    })();
    return () => {
      gone = true;
      made.forEach((m) => m.stop());
      closeLink?.();
      void ctx.close().catch(() => undefined);
      setRoom(null);
    };
  }, [started]);

  const askForMic = async () => {
    setMic("asking");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const you = seats.current.get("you");
      if (you) you.mic = stream.getAudioTracks()[0];
      setMic("on");
    } catch {
      setMic("refused");
    }
  };
  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    for (const id of ["you", "you-seen"]) {
      const s = seats.current.get(id);
      if (s) s.muted = next;
    }
  };

  const button = { font: "inherit", fontSize: 13, fontWeight: 600, padding: "8px 14px", borderRadius: 10, background: "#000", color: "#fff", border: "0.5px solid rgba(255,255,255,0.3)", cursor: "pointer" } as const;
  return (
    <div className="ag-root" style={{ background: "#000", color: "#fff", minHeight: "100vh", display: "block", overflow: "auto" }}>
      <div style={{ maxWidth: 1100, margin: "0 auto", padding: "28px 24px 60px" }}>
        <h1 style={{ fontSize: 20, fontWeight: 700, margin: "0 0 6px" }}>Voice rings</h1>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "#9a9aa6", maxWidth: 720, lineHeight: 1.5 }}>
          A ring is up while its person talks. Each speaker&apos;s own page decides that and tells the call; everyone else draws what they were told.
        </p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 20 }}>
          {!started ? (
            <button type="button" style={{ ...button, background: "#2f7fe0", border: "0.5px solid #2f7fe0" }} onClick={() => setStarted(true)}>Start</button>
          ) : (
            <>
              <button type="button" style={button} onClick={() => { void askForMic(); }} disabled={mic === "asking" || mic === "on"}>
                {mic === "on" ? "Using your microphone" : mic === "asking" ? "Asking…" : mic === "refused" ? "Microphone refused: try again" : "Use my microphone"}
              </button>
              <button type="button" style={button} onClick={toggleMute}>{muted ? "Unmute" : "Mute"}</button>
              <button type="button" style={button} onClick={() => setHear((h) => !h)}>{hear ? "Stop hearing Ana" : "Hear Ana"}</button>
            </>
          )}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 22 }}>
          {PEOPLE.map((p) => (
            <div key={p.id}>
              <div className="ag-lt" data-voice={p.id}>
                <span className="ag-lt-video ag-lt-video--off">
                  <span className="ag-pane-avatar ag-pane-initial ag-pane-avatar--none">
                    <span className="ag-pane-glyph">{p.name.slice(0, 1)}</span>
                  </span>
                </span>
                <span className="ag-lt-tag">{p.name}</span>
              </div>
              <div style={{ marginTop: 10, fontSize: 12.5, color: "#9a9aa6", lineHeight: 1.45 }}>{p.note}</div>
              <div ref={(el) => { if (el) readouts.current.set(p.id, el); else readouts.current.delete(p.id); }} style={{ marginTop: 4, fontSize: 12.5, fontVariantNumeric: "tabular-nums", minHeight: 18 }} />
            </div>
          ))}
        </div>
        <h2 style={{ fontSize: 14, fontWeight: 700, margin: "28px 0 8px" }}>The round faces</h2>
        <div style={{ display: "flex", gap: 18 }}>
          {PEOPLE.map((p) => (
            <span key={p.id} className="ag-lgal-face" data-voice={p.id} style={{ width: 56, height: 56, display: "inline-grid", placeItems: "center", borderRadius: 999 }}>
              {p.name.slice(0, 1)}
            </span>
          ))}
        </div>
        <h2 style={{ fontSize: 14, fontWeight: 700, margin: "28px 0 8px" }}>What your page told the call</h2>
        <div ref={saidEl} style={{ fontSize: 12.5, color: "#9a9aa6", fontVariantNumeric: "tabular-nums", lineHeight: 1.6, minHeight: 60 }} />
        <audio ref={audioEl} muted={!hear} />
      </div>
    </div>
  );
}
