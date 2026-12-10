import { describe, expect, it } from "vitest";
import { anyTalking, dbOf, dbOfRms, GATE, QUIET_STANDS_MS, readTalk, stands, TALKING_STANDS_MS, VoiceGate } from "./voiceLevel";

/** Feed a gate `ms` of sound at one loudness, in the 20 ms stretches a meter hands over. */
const hear = (gate: VoiceGate, db: number, ms: number, each = 20) => {
  for (let t = 0; t < ms; t += each) gate.step(db, each);
  return gate.talking;
};

describe("loudness", () => {
  it("is in dB, 0 at full scale, with silence at the bottom", () => {
    expect(dbOfRms(1)).toBe(0);
    expect(dbOfRms(0.1)).toBeCloseTo(-20, 5);
    expect(dbOfRms(0)).toBe(-100);
    expect(dbOfRms(Number.NaN)).toBe(-100);
    expect(dbOf(new Float32Array(256))).toBe(-100);
    expect(dbOf(Float32Array.from({ length: 256 }, (_, i) => (i % 2 ? 0.1 : -0.1)))).toBeCloseTo(-20, 4);
  });
});

describe("the gate on one microphone", () => {
  it("comes up a few hundredths of a second into a word", () => {
    const gate = new VoiceGate();
    hear(gate, -70, 1000);
    expect(gate.talking).toBe(false);
    expect(hear(gate, -25, 40)).toBe(false);
    expect(hear(gate, -25, 40)).toBe(true); // 80 ms in
  });

  it("ignores a click: loud, but over before a word would be", () => {
    const gate = new VoiceGate();
    hear(gate, -70, 1000);
    for (let i = 0; i < 20; i++) {
      hear(gate, -15, 20); // a key
      hear(gate, -70, 180);
      expect(gate.talking).toBe(false);
    }
  });

  it("does not let typing hold up a ring that speech raised", () => {
    const gate = new VoiceGate();
    hear(gate, -70, 1000);
    expect(hear(gate, -25, 400)).toBe(true);
    /* Keys from here on, four or five a second, each as loud as the voice was. */
    let upMs = 0;
    for (let i = 0; i < 20; i++) {
      hear(gate, -15, 40);
      hear(gate, -70, 180);
      if (gate.talking) upMs += 220;
    }
    expect(gate.talking).toBe(false);
    expect(upMs).toBeLessThanOrEqual(440); // down as soon as after any last word
  });

  it("credits a late reading only with the sound it heard", () => {
    const gate = new VoiceGate();
    hear(gate, -70, 1000);
    /* Frames a tenth of a second apart, each having heard its last 21 ms: one loud reading is still one click. */
    gate.step(-15, 100, 21);
    expect(gate.talking).toBe(false);
    gate.step(-70, 100, 21);
    gate.step(-15, 100, 21);
    expect(gate.talking).toBe(false);
    gate.step(-15, 100, 21);
    gate.step(-15, 100, 21);
    expect(gate.talking).toBe(true); // three in a row is a voice
  });

  it("stays up through the gap between two words and comes down after the last", () => {
    const gate = new VoiceGate();
    hear(gate, -70, 1000);
    hear(gate, -25, 300);
    expect(hear(gate, -70, 300)).toBe(true);
    expect(hear(gate, -25, 200)).toBe(true);
    expect(hear(gate, -70, GATE.holdMs - 40)).toBe(true);
    expect(hear(gate, -70, 80)).toBe(false);
  });

  it("holds steady through speech that rises and falls, with no flicker", () => {
    const gate = new VoiceGate();
    hear(gate, -68, 1000);
    let drops = 0;
    for (let t = 0; t < 8000; t += 20) {
      /* Syllables four times a second, from loud down to nearly the room. */
      const db = -24 - 14 * (0.5 + 0.5 * Math.sin((t / 250) * Math.PI * 2)) - (t % 1300 < 160 ? 30 : 0);
      const was = gate.talking;
      gate.step(db, 20);
      if (was && !gate.talking) drops++;
    }
    expect(gate.talking).toBe(true);
    expect(drops).toBe(0);
  });

  it("never rings for a fan, from the first instant, and hears speech over it", () => {
    const gate = new VoiceGate();
    hear(gate, -100, 300); // the track before any sound flows: it teaches nothing
    let rang = false;
    for (let t = 0; t < 5000; t += 20) rang = gate.step(-47 + (t % 60 === 0 ? 1.5 : -1), 20) || rang;
    expect(rang).toBe(false);
    expect(gate.floor).toBeCloseTo(-48, 0);
    expect(hear(gate, -28, 200)).toBe(true);
    expect(hear(gate, -47, 1000)).toBe(false);
  });

  it("gives up within two seconds on a room as loud as quiet speech, and still hears speech over it", () => {
    const gate = new VoiceGate();
    expect(hear(gate, -41, 200)).toBe(true); // it could be a voice
    expect(hear(gate, -41, 1800)).toBe(false); // it wasn't
    hear(gate, -41, 3000);
    expect(gate.floor).toBeCloseTo(-41, 0);
    expect(hear(gate, -22, 200)).toBe(true);
    expect(hear(gate, -41, 1000)).toBe(false);
  });

  it("does not take the silence a noise filter leaves between words for the room", () => {
    const gate = new VoiceGate();
    hear(gate, -46, 2000); // the room, before the filter cuts in
    for (let i = 0; i < 6; i++) {
      hear(gate, -100, 600);
      expect(gate.floor).toBeGreaterThan(-50);
    }
    expect(gate.talking).toBe(false);
  });

  it("stops ringing for a noise that starts and stays", () => {
    const gate = new VoiceGate();
    hear(gate, -72, 2000);
    expect(hear(gate, -36, 500)).toBe(true); // a vacuum cleaner starts: it could be a voice
    expect(hear(gate, -36, 6000)).toBe(false); // it wasn't
    expect(hear(gate, -18, 200)).toBe(true); // a voice over it is
  });

  it("learns a quieter room at once", () => {
    const gate = new VoiceGate();
    hear(gate, -41, 4000);
    hear(gate, -75, 1200);
    expect(gate.floor).toBeLessThan(-70);
    expect(hear(gate, -40, 200)).toBe(true); // soft speech, now that the fan is off
  });

  it("is the same gate read once a frame as fifty times a second", () => {
    const gate = new VoiceGate();
    hear(gate, -70, 1000, 16);
    expect(hear(gate, -25, 48, 16)).toBe(false);
    expect(hear(gate, -25, 32, 16)).toBe(true);
    expect(hear(gate, -70, 320, 16)).toBe(true);
    expect(hear(gate, -70, 160, 16)).toBe(false);
  });

  it("forgets a word in progress when the microphone is muted", () => {
    const gate = new VoiceGate();
    hear(gate, -70, 500);
    hear(gate, -25, 300);
    gate.reset();
    expect(gate.talking).toBe(false);
    expect(hear(gate, -70, 100)).toBe(false);
  });
});

describe("what a speaker says about themselves", () => {
  it("reads only its own kind of message", () => {
    expect(readTalk({ t: "talk", s: 1 })).toBe(1);
    expect(readTalk({ t: "talk", s: 0 })).toBe(0);
    expect(readTalk({ t: "talk", s: -1 })).toBe(-1);
    expect(readTalk({ t: "talk", s: 2 })).toBeNull();
    expect(readTalk({ t: "talk", s: "1" })).toBeNull();
    expect(readTalk({ t: "reaction", e: "🔥" })).toBeNull();
    expect(readTalk(null)).toBeNull();
    expect(readTalk("talk")).toBeNull();
  });

  it("stands for a while, longer for quiet than for talking, and only for this stay in the call", () => {
    const talking = { s: 1 as const, at: 1000, sid: "PA_1" };
    expect(stands(talking, "PA_1", 1000 + TALKING_STANDS_MS - 1)).toBe(true);
    expect(stands(talking, "PA_1", 1000 + TALKING_STANDS_MS)).toBe(false);
    const quiet = { s: 0 as const, at: 1000, sid: "PA_1" };
    expect(stands(quiet, "PA_1", 1000 + TALKING_STANDS_MS)).toBe(true);
    expect(stands(quiet, "PA_1", 1000 + QUIET_STANDS_MS)).toBe(false);
    expect(stands(quiet, "PA_2", 1001)).toBe(false); // back on another device
    expect(stands(undefined, "PA_1", 1001)).toBe(false);
  });
});

describe("which elements wear the ring", () => {
  it("is any of the people an element stands for", () => {
    const talking = new Set(["ben"]);
    expect(anyTalking("ben", talking)).toBe(true);
    expect(anyTalking("ana ben cy", talking)).toBe(true);
    expect(anyTalking("ana cy", talking)).toBe(false);
    expect(anyTalking("", talking)).toBe(false);
  });
});
