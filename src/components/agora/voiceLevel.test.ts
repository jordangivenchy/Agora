import { describe, expect, it } from "vitest";
import { levelOf, levelOfReported, VoiceTrace, voiceShown } from "./voiceLevel";

const tone = (amplitude: number, n = 512) => Float32Array.from({ length: n }, (_, i) => amplitude * Math.sin(i / 3));

describe("levelOf", () => {
  it("is nothing for silence and for an empty block", () => {
    expect(levelOf(new Float32Array(512))).toBe(0);
    expect(levelOf([])).toBe(0);
  });
  it("is nothing for room noise", () => {
    expect(levelOf(tone(0.002))).toBe(0);
  });
  it("rises with loudness and tops out", () => {
    const quiet = levelOf(tone(0.02));
    const speech = levelOf(tone(0.08));
    const loud = levelOf(tone(0.6));
    expect(quiet).toBeGreaterThan(0);
    expect(speech).toBeGreaterThan(quiet);
    expect(speech).toBeLessThan(1);
    expect(loud).toBe(1);
  });
});

describe("levelOfReported", () => {
  it("is nothing for someone the server does not list as speaking", () => {
    expect(levelOfReported(0.8, false)).toBe(0);
  });
  it("always shows a ring for someone who is, wider when louder", () => {
    expect(levelOfReported(0, true)).toBe(0.35);
    expect(levelOfReported(0.64, true)).toBeCloseTo(0.8);
    expect(levelOfReported(4, true)).toBe(1);
  });
});

describe("VoiceTrace", () => {
  const run = (t: VoiceTrace, raw: number, ms: number) => { for (let at = 0; at < ms; at += 16) t.step(raw, 16); };

  it("comes up within a few frames of a voice", () => {
    const t = new VoiceTrace();
    run(t, 0.8, 48);
    expect(t.talking).toBe(true);
    expect(t.level).toBeGreaterThan(0.4);
  });
  it("stays down for noise under the gate", () => {
    const t = new VoiceTrace();
    run(t, 0.12, 2000);
    expect(t.talking).toBe(false);
  });
  it("falls more slowly than it rises", () => {
    const t = new VoiceTrace();
    run(t, 0.8, 400);
    const top = t.level;
    run(t, 0, 48);
    expect(t.level).toBeGreaterThan(top * 0.7);
  });
  it("holds through the gap between two words, then lets go", () => {
    const t = new VoiceTrace();
    run(t, 0.8, 400);
    run(t, 0, 500);
    expect(t.talking).toBe(true); // the level is still falling, then the hold
    run(t, 0, 600);
    expect(t.talking).toBe(false);
    expect(t.level).toBeLessThan(0.02);
  });
  it("a second word inside the hold keeps the ring up", () => {
    const t = new VoiceTrace();
    run(t, 0.8, 400);
    run(t, 0, 600);
    run(t, 0.8, 100);
    run(t, 0, 600);
    expect(t.talking).toBe(true);
  });
});

describe("voiceShown", () => {
  const talking = (level: number) => Object.assign(new VoiceTrace(), { level, talking: true });
  const traces = new Map([["ana", talking(0.437)], ["ben", talking(0.9)], ["cy", new VoiceTrace()]]);

  it("is the person's level, to two places", () => {
    expect(voiceShown("ana", traces)).toBe("0.44");
  });
  it("is empty for someone quiet or unknown", () => {
    expect(voiceShown("cy", traces)).toBe("");
    expect(voiceShown("nobody", traces)).toBe("");
    expect(voiceShown("", traces)).toBe("");
  });
  it("takes the loudest of several people", () => {
    expect(voiceShown("cy ana ben", traces)).toBe("0.90");
  });
});
