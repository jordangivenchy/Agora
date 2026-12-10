// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Room } from "livekit-client";

/* The loop that draws each person's ring, against a stand-in call:
   people whose microphones are as loud as the test says, an audio system
   that reports exactly that, messages the test delivers by hand, and a
   clock the test turns a few milliseconds at a time. */
const device = vi.hoisted(() => ({ ios: false }));
vi.mock("./useAgoraCall", () => ({ get IOS_TOUCH() { return device.ios; } }));
import { useVoiceOutlines } from "./useVoiceOutlines";
import { QUIET_STANDS_MS, SAY_AGAIN_TALKING_MS, TALKING_STANDS_MS } from "./voiceLevel";

type Mic = { readyState: "live" | "ended"; amplitude: number; silentTap?: boolean };
type Person = { identity: string; sid: string; isSpeaking: boolean; mic: Mic | null; muted: boolean };
type Sent = { msg: { t: string; s: number }; reliable: boolean; topic?: string };
type Handler = (payload: Uint8Array, from?: unknown, kind?: unknown, topic?: string) => void;

const LOUD = 0.3;   // about -10 dB
const SOFT = 0.03;  // about -30 dB
const person = (identity: string, amplitude = 0): Person => ({
  identity,
  sid: `PA_${identity}`,
  isSpeaking: false,
  mic: { readyState: "live", amplitude },
  muted: false,
});
const asParticipant = (p: Person, sent?: Sent[]) => ({
  get identity() { return p.identity; },
  get sid() { return p.sid; },
  get isSpeaking() { return p.isSpeaking; },
  getTrackPublication: () => (p.mic ? { track: { mediaStreamTrack: p.mic }, isMuted: p.muted } : undefined),
  publishData: (data: Uint8Array, opts: { reliable?: boolean; topic?: string }) => {
    sent?.push({ msg: JSON.parse(new TextDecoder().decode(data)), reliable: !!opts.reliable, topic: opts.topic });
    return Promise.resolve();
  },
});
type FakeRoom = Room & { sent: Sent[]; deliver: (from: Person | null, msg: unknown, topic?: string) => void; handlers: Set<Handler> };
const roomOf = (me: Person, others: Person[]): FakeRoom => {
  const sent: Sent[] = [];
  const handlers = new Set<Handler>();
  const remotes = new Map(others.map((o) => [o.identity, asParticipant(o)]));
  return {
    state: "connected",
    sent,
    handlers,
    localParticipant: asParticipant(me, sent),
    remoteParticipants: remotes,
    on: (_ev: string, cb: Handler) => { handlers.add(cb); },
    off: (_ev: string, cb: Handler) => { handlers.delete(cb); },
    deliver: (from: Person | null, msg: unknown, topic = "talk") => {
      const payload = new TextEncoder().encode(JSON.stringify(msg));
      handlers.forEach((h) => h(payload, from ? remotes.get(from.identity) : undefined, undefined, topic));
    },
  } as unknown as FakeRoom;
};

let contexts = 0;
let closed = 0;
/** Whether this browser has the meter that reads by itself. */
let hasMeter = false;
type Carrier = { mic: Mic | null; connect: (next: Carrier) => void; disconnect: () => void };
const carrier = (extra: object = {}): Carrier => {
  const c: Carrier = {
    mic: null,
    connect(next: Carrier) { next.mic = c.mic; },
    disconnect: () => undefined,
    ...extra,
  } as Carrier;
  return c;
};
class FakeStream {
  constructor(public tracks: Mic[]) {}
}
let meters: FakeMeter[] = [];
class FakeMeter {
  mic: Mic | null = null;
  stopped = false;
  port = {
    onmessage: null as null | ((ev: { data: unknown }) => void),
    postMessage: () => { this.stopped = true; },
  };
  constructor() { meters.push(this); }
  connect() { /* to the output, playing nothing */ }
  disconnect() { /* gone */ }
}
class FakeAudioContext {
  state = "running";
  sampleRate = 48000;
  destination = {};
  audioWorklet = hasMeter ? { addModule: () => Promise.resolve() } : undefined;
  constructor() { contexts++; }
  createMediaStreamSource(stream: FakeStream) {
    const c = carrier();
    c.mic = stream.tracks[0];
    return c;
  }
  createBiquadFilter() {
    return carrier({ type: "", frequency: { value: 0 } });
  }
  createAnalyser() {
    const c = carrier({
      fftSize: 0,
      smoothingTimeConstant: 0,
      getFloatTimeDomainData(buf: Float32Array) {
        const a = c.mic && !c.mic.silentTap ? c.mic.amplitude : 0;
        for (let i = 0; i < buf.length; i++) buf[i] = i % 2 ? a : -a;
      },
    });
    return c;
  }
  resume() { return Promise.resolve(); }
  close() { closed++; return Promise.resolve(); }
}

let now = 0;
let frames: Map<number, FrameRequestCallback>;
let handle = 0;
let hidden = false;
/** How often a looked-at page gets a frame. */
let frameEvery = 16;
/** Turn the clock. A looked-at page gets a frame every 16 ms; the meter,
    where there is one, hands over 20 ms of sound every 20 ms either way. */
const run = (ms: number) => {
  for (let at = 0; at < ms; at += 4) {
    now += 4;
    if (now % 20 === 0) {
      meters.forEach((m) => {
        if (!m.stopped) m.port.onmessage?.({ data: [m.mic && !m.mic.silentTap ? m.mic.amplitude : 0, 20] });
      });
    }
    if (now % frameEvery === 0 && !hidden) {
      const due = [...frames.values()];
      frames.clear();
      due.forEach((cb) => cb(now));
    }
  }
};
const hide = (to: boolean) => {
  hidden = to;
  document.dispatchEvent(new Event("visibilitychange"));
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
const ringed = (el: HTMLElement) => el.hasAttribute("data-talking");
const said = (room: FakeRoom) => room.sent.map((x) => x.msg.s);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  device.ios = false;
  hasMeter = false;
  hidden = false;
  frameEvery = 16;
  contexts = 0;
  closed = 0;
  meters = [];
  now = 1000;
  frames = new Map();
  handle = 0;
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("AudioWorkletNode", FakeMeter);
  vi.stubGlobal("MediaStream", FakeStream);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++handle, cb); return handle; });
  vi.stubGlobal("cancelAnimationFrame", (h: number) => { frames.delete(h); });
  vi.spyOn(performance, "now").mockImplementation(() => now);
  URL.createObjectURL = () => "blob:meter";
  URL.revokeObjectURL = () => undefined;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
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

describe("the ring, judged by ear (nobody has said anything about themselves)", () => {
  it("rings whoever is talking, loud or soft, and nobody else", async () => {
    const ana = person("ana", 0);
    const ben = person("ben", 0);
    const cy = person("cy", 0);
    const [a, b, c] = [tile("ana"), tile("ben"), tile("cy")];
    await mount(roomOf(person("me"), [ana, ben, cy]));
    run(600);
    ana.mic!.amplitude = SOFT;
    ben.mic!.amplitude = LOUD;
    run(200);
    expect(ringed(a)).toBe(true);
    expect(ringed(b)).toBe(true);
    expect(ringed(c)).toBe(false);
    expect(a.style.getPropertyValue("--voice")).toBe(""); // a switch: no width to follow
    expect(contexts).toBe(1); // one audio context for the whole call
  });

  it("is up within a tenth of a second of the first word and gone half a second after the last", async () => {
    const ana = person("ana", 0);
    const a = tile("ana");
    await mount(roomOf(person("me"), [ana]));
    run(600);
    expect(ringed(a)).toBe(false);
    ana.mic!.amplitude = LOUD;
    run(100);
    expect(ringed(a)).toBe(true);
    ana.mic!.amplitude = 0;
    run(300);
    expect(ringed(a)).toBe(true); // the gap between two words
    run(300);
    expect(ringed(a)).toBe(false);
  });

  it("lights a +N for anyone behind it, and a window put up mid-call", async () => {
    const ben = person("ben", LOUD);
    await mount(roomOf(person("me"), [person("ana"), ben]));
    const more = tile("ana ben");
    run(200);
    expect(ringed(more)).toBe(true);
    const late = tile("ben");
    run(32);
    expect(ringed(late)).toBe(true);
  });

  it("follows a microphone that is swapped, and drops one that is gone", async () => {
    const ana = person("ana", LOUD);
    const a = tile("ana");
    await mount(roomOf(person("me"), [ana]));
    run(200);
    expect(ringed(a)).toBe(true);
    ana.mic = { readyState: "live", amplitude: 0 };
    run(1800);
    expect(ringed(a)).toBe(false);
    ana.mic.amplitude = LOUD;
    run(200);
    expect(ringed(a)).toBe(true);
    ana.mic = null;
    run(600);
    expect(ringed(a)).toBe(false);
  });

  it("falls back to the server's list for an ear that only ever hears silence", async () => {
    const ana = person("ana", LOUD);
    ana.mic!.silentTap = true;
    ana.isSpeaking = true;
    const a = tile("ana");
    await mount(roomOf(person("me"), [ana]));
    run(600);
    expect(ringed(a)).toBe(false); // not given up on yet
    run(1200);
    expect(ringed(a)).toBe(true);
  });

  it("does not let the server's late list hold a ring up over a working ear", async () => {
    const ana = person("ana", LOUD);
    const a = tile("ana");
    await mount(roomOf(person("me"), [ana]));
    run(200);
    ana.mic!.amplitude = 0;
    ana.isSpeaking = true; // the server still lists them, as it does for a second
    run(1500);
    expect(ringed(a)).toBe(false);
  });

  it("gives a muted microphone no ring", async () => {
    const ana = person("ana", LOUD);
    const a = tile("ana");
    await mount(roomOf(person("me"), [ana]));
    run(200);
    expect(ringed(a)).toBe(true);
    ana.muted = true;
    run(32);
    expect(ringed(a)).toBe(false);
  });
});

describe("the ring, as each speaker says it themselves", () => {
  it("tells the call when you start and when you stop, and draws your own ring from the same", async () => {
    const me = person("me", 0);
    const mine = tile("me");
    const room = roomOf(me, [person("ana")]);
    await mount(room);
    run(600);
    expect(said(room)).toEqual([0]); // quiet, said once on arriving
    me.mic!.amplitude = LOUD;
    run(100);
    expect(ringed(mine)).toBe(true);
    expect(room.sent.at(-1)).toEqual({ msg: { t: "talk", s: 1 }, reliable: true, topic: "talk" });
    me.mic!.amplitude = 0;
    run(600);
    expect(ringed(mine)).toBe(false);
    expect(said(room)).toEqual([0, 1, 0]);
  });

  it("says it again now and then while nothing changes, for whoever just arrived", async () => {
    const me = person("me", LOUD);
    const room = roomOf(me, []);
    await mount(room);
    run(200);
    expect(said(room)).toEqual([0, 1]); // on arriving, then a few hundredths into the word
    run(SAY_AGAIN_TALKING_MS + 100);
    expect(said(room)).toEqual([0, 1, 1]);
    expect(room.sent[2].reliable).toBe(false);
  });

  it("draws a speaker's word, whatever this ear hears", async () => {
    const ben = person("ben", 0);
    const b = tile("ben");
    const room = roomOf(person("me"), [ben]);
    await mount(room);
    run(200);
    room.deliver(ben, { t: "talk", s: 1 });
    run(16);
    expect(ringed(b)).toBe(true); // at once: ahead of the sound, not behind it
    ben.mic!.amplitude = LOUD; // their voice arrives, and a fan with it
    run(400);
    room.deliver(ben, { t: "talk", s: 0 });
    run(16);
    expect(ringed(b)).toBe(false); // they say they have stopped: the fan is not a voice
    run(2000);
    expect(ringed(b)).toBe(false);
  });

  it("goes back to judging by ear when a speaker falls silent about themselves", async () => {
    const ben = person("ben", 0);
    const b = tile("ben");
    const room = roomOf(person("me"), [ben]);
    await mount(room);
    run(200);
    room.deliver(ben, { t: "talk", s: 1 });
    run(TALKING_STANDS_MS - 200);
    expect(ringed(b)).toBe(true);
    run(400);
    expect(ringed(b)).toBe(false); // nothing more from them, and nothing to hear
    room.deliver(ben, { t: "talk", s: 0 });
    ben.mic!.amplitude = LOUD;
    run(QUIET_STANDS_MS - 400);
    expect(ringed(b)).toBe(false);
    run(800);
    expect(ringed(b)).toBe(true); // their page has gone quiet on us: the ear takes over
  });

  it("judges by ear at once when a speaker says they can't tell", async () => {
    const ben = person("ben", LOUD);
    const b = tile("ben");
    const room = roomOf(person("me"), [ben]);
    await mount(room);
    run(200);
    room.deliver(ben, { t: "talk", s: 0 });
    run(32);
    expect(ringed(b)).toBe(false);
    room.deliver(ben, { t: "talk", s: -1 });
    run(32);
    expect(ringed(b)).toBe(true);
  });

  it("does not take a word from an earlier stay in the call, a muted speaker, or anything not addressed as talk", async () => {
    const ben = person("ben", 0);
    const b = tile("ben");
    const room = roomOf(person("me"), [ben]);
    await mount(room);
    run(200);
    room.deliver(ben, { t: "talk", s: 1 }, "chat");
    room.deliver(null, { t: "talk", s: 1 });
    room.deliver(ben, { t: "talk", s: 7 });
    run(32);
    expect(ringed(b)).toBe(false);
    room.deliver(ben, { t: "talk", s: 1 });
    run(32);
    expect(ringed(b)).toBe(true);
    ben.sid = "PA_ben_on_a_phone";
    run(32);
    expect(ringed(b)).toBe(false);
    room.deliver(ben, { t: "talk", s: 1 });
    ben.muted = true;
    run(32);
    expect(ringed(b)).toBe(false);
  });

  it("says quiet once when you mute mid-word, and your state again when you unmute", async () => {
    const me = person("me", LOUD);
    const mine = tile("me");
    const room = roomOf(me, []);
    await mount(room);
    run(200);
    expect(said(room)).toEqual([0, 1]);
    me.muted = true;
    run(200);
    expect(ringed(mine)).toBe(false);
    expect(said(room)).toEqual([0, 1, 0]);
    run(6000);
    expect(said(room)).toEqual([0, 1, 0]); // a muted microphone has nothing to keep saying
    me.muted = false;
    run(200);
    expect(said(room).at(-1)).toBe(1);
  });

  it("draws a desktop speaker's word on an iPhone, which can listen to nothing itself", async () => {
    device.ios = true;
    const ben = person("ben", LOUD);
    const b = tile("ben");
    const room = roomOf(person("me"), [ben]);
    await mount(room);
    run(300);
    expect(ringed(b)).toBe(false); // nothing listens to the sound there
    room.deliver(ben, { t: "talk", s: 1 });
    run(16);
    expect(ringed(b)).toBe(true);
    expect(contexts).toBe(0);
    expect(said(room)).toEqual([]); // and it says nothing about its own voice
  });

  it("uses the server's list on an iPhone for anyone who says nothing", async () => {
    device.ios = true;
    const ana = person("ana", LOUD);
    const a = tile("ana");
    await mount(roomOf(person("me"), [ana]));
    run(300);
    expect(ringed(a)).toBe(false);
    ana.isSpeaking = true;
    run(32);
    expect(ringed(a)).toBe(true);
  });
});

describe("a page that gets few frames (a slow computer, a busy scene)", () => {
  /* Speech over a fan, as tried on real sound: loud for 120 ms of every 240. */
  const speakOverAFan = (who: Person, ms: number) => {
    for (let t = 0; t < ms; t += 40) {
      who.mic!.amplitude = t % 240 < 120 ? LOUD : 0.004;
      run(40);
    }
  };

  it("still hears speech over a fan, with the meter", async () => {
    hasMeter = true;
    frameEvery = 48;
    const ana = person("ana", 0.004);
    const a = tile("ana");
    await mount(roomOf(person("me"), [ana]));
    await act(async () => { run(200); }); // the meter loads
    run(2000);
    expect(meters.length).toBeGreaterThan(0);
    expect(ringed(a)).toBe(false); // the fan alone
    speakOverAFan(ana, 960);
    expect(ringed(a)).toBe(true);
    let drops = 0;
    for (let i = 0; i < 10; i++) {
      speakOverAFan(ana, 240);
      if (!ringed(a)) drops++;
    }
    expect(drops).toBe(0);
    ana.mic!.amplitude = 0.004;
    run(800);
    expect(ringed(a)).toBe(false);
  });

  it("does not ring for typing, with or without the meter", async () => {
    for (const withMeter of [true, false]) {
      hasMeter = withMeter;
      frameEvery = 48;
      const ben = person(`ben-${withMeter}`, 0.0005);
      const b = tile(ben.identity);
      await mount(roomOf(person("me"), [ben]));
      await act(async () => { run(200); });
      run(1000);
      let rang = false;
      for (let i = 0; i < 30; i++) {
        ben.mic!.amplitude = 0.4; // a key
        run(12);
        ben.mic!.amplitude = 0.0005;
        run(180);
        rang = rang || ringed(b);
      }
      expect(rang).toBe(false);
      await mount(null);
    }
  });
});

describe("a speaker whose page is in the background", () => {
  it("keeps saying when they talk, from a meter that needs no frames", async () => {
    hasMeter = true;
    const me = person("me", 0);
    const room = roomOf(me, []);
    await mount(room);
    await act(async () => { run(200); }); // the meter loads
    run(600);
    expect(meters).toHaveLength(1);
    expect(said(room)).toEqual([0]);
    hide(true);
    me.mic!.amplitude = LOUD;
    run(200);
    expect(said(room)).toEqual([0, 1]);
    me.mic!.amplitude = 0;
    run(600);
    expect(said(room)).toEqual([0, 1, 0]);
  });

  it("says it can't tell where there is no such meter, and speaks for itself again on return", async () => {
    const me = person("me", 0);
    const room = roomOf(me, []);
    await mount(room);
    run(600);
    expect(said(room)).toEqual([0]);
    hide(true);
    expect(said(room)).toEqual([0, -1]);
    me.mic!.amplitude = LOUD;
    run(2000);
    expect(said(room)).toEqual([0, -1]); // nothing said blind
    hide(false);
    run(200);
    expect(said(room).at(-1)).toBe(1);
  });
});

describe("the end of a call", () => {
  it("takes every ring down, says quiet if you were mid-word, and closes its audio", async () => {
    const me = person("me", LOUD);
    const ana = person("ana", LOUD);
    const a = tile("ana");
    const room = roomOf(me, [ana]);
    await mount(room);
    run(200);
    expect(ringed(a)).toBe(true);
    await mount(room, false);
    expect(ringed(a)).toBe(false);
    expect(said(room)).toEqual([0, 1, 0]);
    expect(closed).toBe(1);
    expect(frames.size).toBe(0);
    expect(room.handlers.size).toBe(0);
  });

  it("draws nothing between calls", async () => {
    const a = tile("ana");
    await mount(null);
    run(300);
    expect(ringed(a)).toBe(false);
    expect(contexts).toBe(0);
  });
});
