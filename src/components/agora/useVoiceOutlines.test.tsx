// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Room } from "livekit-client";

/* The loop that draws each person's ring from their voice, against a
   stand-in call: people whose microphones are as loud as the test says,
   an audio system that reports exactly that, and a clock the test turns
   a frame at a time. */
const device = vi.hoisted(() => ({ ios: false }));
vi.mock("./useAgoraCall", () => ({ get IOS_TOUCH() { return device.ios; } }));
import { useVoiceOutlines } from "./useVoiceOutlines";

type Mic = { readyState: "live" | "ended"; amplitude: number; silentTap?: boolean };
type Person = { identity: string; audioLevel: number; isSpeaking: boolean; mic: Mic | null };

const person = (identity: string, amplitude = 0): Person => ({ identity, audioLevel: 0, isSpeaking: false, mic: { readyState: "live", amplitude } });
const asParticipant = (p: Person) => ({
  get identity() { return p.identity; },
  get audioLevel() { return p.audioLevel; },
  get isSpeaking() { return p.isSpeaking; },
  getTrackPublication: () => (p.mic ? { track: { mediaStreamTrack: p.mic } } : undefined),
});
const roomOf = (me: Person, others: Person[]) =>
  ({ localParticipant: asParticipant(me), remoteParticipants: new Map(others.map((o) => [o.identity, asParticipant(o)])) }) as unknown as Room;

let contexts = 0;
let closed = 0;
class FakeStream {
  constructor(public tracks: Mic[]) {}
}
class FakeAudioContext {
  state = "running";
  constructor() { contexts++; }
  createMediaStreamSource(stream: FakeStream) {
    const mic = stream.tracks[0];
    return { connect: (analyser: { mic: Mic | null }) => { analyser.mic = mic; }, disconnect: () => undefined };
  }
  createAnalyser() {
    return {
      fftSize: 0,
      smoothingTimeConstant: 0,
      mic: null as Mic | null,
      getFloatTimeDomainData(buf: Float32Array) {
        const a = this.mic && !this.mic.silentTap ? this.mic.amplitude : 0;
        for (let i = 0; i < buf.length; i++) buf[i] = i % 2 ? a : -a;
      },
    };
  }
  resume() { return Promise.resolve(); }
  close() { closed++; return Promise.resolve(); }
}

let now = 0;
let frames: Map<number, FrameRequestCallback>;
let handle = 0;
/** Turn the clock, a frame (16 ms) at a time. */
const run = (ms: number) => {
  for (let at = 0; at < ms; at += 16) {
    now += 16;
    const due = [...frames.values()];
    frames.clear();
    due.forEach((cb) => cb(now));
  }
};

let host: HTMLDivElement;
let root: Root;
function Call({ room, on = true }: { room: Room | null; on?: boolean }) {
  const getRoom = vi.fn(() => room);
  useVoiceOutlines(getRoom, on);
  return null;
}
const mount = (room: Room | null, on = true) => act(async () => root.render(createElement(Call, { room, on })));
const tile = (ids: string) => {
  const el = document.createElement("div");
  el.dataset.voice = ids;
  document.body.appendChild(el);
  return el;
};
const ring = (el: HTMLElement) => (el.hasAttribute("data-talking") ? Number(el.style.getPropertyValue("--voice")) : null);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  device.ios = false;
  contexts = 0;
  closed = 0;
  now = 1000;
  frames = new Map();
  handle = 0;
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("MediaStream", FakeStream);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++handle, cb); return handle; });
  vi.stubGlobal("cancelAnimationFrame", (h: number) => { frames.delete(h); });
  vi.spyOn(performance, "now").mockImplementation(() => now);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the ring that follows a voice", () => {
  it("rings whoever is talking, wider when they are louder, and nobody else", async () => {
    const ana = person("ana", 0.03);
    const ben = person("ben", 0.3);
    const cy = person("cy", 0);
    const [a, b, c] = [tile("ana"), tile("ben"), tile("cy")];
    await mount(roomOf(ana, [ben, cy]));
    run(160);
    expect(ring(a)).toBeGreaterThan(0.2);
    expect(ring(b)).toBeGreaterThan(ring(a)!);
    expect(ring(c)).toBeNull();
    expect(contexts).toBe(1); // one audio context for the whole call
  });

  it("is up within a few frames of the first word and gone soon after the last", async () => {
    const ana = person("ana", 0);
    const a = tile("ana");
    await mount(roomOf(person("me"), [ana]));
    run(600);
    expect(ring(a)).toBeNull();
    ana.mic!.amplitude = 0.3;
    run(64);
    expect(ring(a)).toBeGreaterThan(0.2);
    ana.mic!.amplitude = 0;
    run(300);
    expect(ring(a)).not.toBeNull(); // the gap between two words
    run(900);
    expect(ring(a)).toBeNull();
    expect(a.style.getPropertyValue("--voice")).toBe("");
  });

  it("rings your own window from your own microphone", async () => {
    const me = person("me", 0.3);
    const mine = tile("me");
    await mount(roomOf(me, []));
    run(160);
    expect(ring(mine)).toBeGreaterThan(0.2);
  });

  it("lights a +N for anyone behind it, and a window put up mid-call", async () => {
    const ben = person("ben", 0.3);
    await mount(roomOf(person("me"), [person("ana"), ben]));
    const more = tile("ana ben");
    run(160);
    expect(ring(more)).toBeGreaterThan(0.2);
    const late = tile("ben");
    run(32);
    expect(ring(late)).toBeGreaterThan(0.2);
  });

  it("follows a microphone that is swapped, and drops one that is gone", async () => {
    const ana = person("ana", 0.3);
    const a = tile("ana");
    await mount(roomOf(person("me"), [ana]));
    run(160);
    expect(ring(a)).not.toBeNull();
    ana.mic = { readyState: "live", amplitude: 0 };
    run(1800);
    expect(ring(a)).toBeNull();
    ana.mic.amplitude = 0.3;
    run(160);
    expect(ring(a)).not.toBeNull();
    ana.mic = null;
    run(1800);
    expect(ring(a)).toBeNull();
  });

  it("uses the call server's figure on an iPhone, with no Web Audio at all", async () => {
    device.ios = true;
    const ana = person("ana", 0.3);
    const a = tile("ana");
    await mount(roomOf(person("me"), [ana]));
    run(300);
    expect(ring(a)).toBeNull(); // nothing listens to the sound there
    ana.isSpeaking = true;
    ana.audioLevel = 0.49;
    run(200);
    expect(ring(a)).toBeGreaterThan(0.5);
    expect(contexts).toBe(0);
  });

  it("falls back to the server's figure for a tap that only ever hands over silence", async () => {
    const ana = person("ana", 0.3);
    ana.mic!.silentTap = true;
    ana.isSpeaking = true;
    ana.audioLevel = 0.49;
    const a = tile("ana");
    await mount(roomOf(person("me"), [ana]));
    run(600);
    expect(ring(a)).toBeNull(); // not given up on yet
    run(1200);
    expect(ring(a)).toBeGreaterThan(0.5);
  });

  it("does not let the server's late list hold a ring up over a working tap", async () => {
    const ana = person("ana", 0.3);
    const a = tile("ana");
    await mount(roomOf(person("me"), [ana]));
    run(200);
    ana.mic!.amplitude = 0;
    ana.isSpeaking = true; // the server still lists them, as it does for a second
    ana.audioLevel = 0.5;
    run(1500);
    expect(ring(a)).toBeNull();
  });

  it("takes every ring down and closes its audio when the call ends", async () => {
    const ana = person("ana", 0.3);
    const a = tile("ana");
    const room = roomOf(person("me"), [ana]);
    await mount(room);
    run(160);
    expect(ring(a)).not.toBeNull();
    await mount(room, false);
    expect(ring(a)).toBeNull();
    expect(closed).toBe(1);
    expect(frames.size).toBe(0);
  });

  it("draws nothing between calls", async () => {
    const a = tile("ana");
    await mount(null);
    run(300);
    expect(ring(a)).toBeNull();
    expect(contexts).toBe(0);
  });
});
