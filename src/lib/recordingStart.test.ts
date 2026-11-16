import { describe, expect, it } from "vitest";
import { firstSpeechAt, LEAD_SECONDS, MIN_SKIP_SECONDS } from "./recordingStart";

const same = (x: number) => x;

describe("firstSpeechAt", () => {
  it("opens a beat before the first transcript line, in video time", () => {
    const lines = [
      { id: "pt-1", offset_seconds: 40 },
      { id: "pt-0", offset_seconds: 17 },
    ];
    expect(firstSpeechAt(lines, same)).toBe(17 - LEAD_SECONDS.transcript);
    // the video starts 5 s after the stored frame
    expect(firstSpeechAt(lines, (x) => x - 5)).toBe(12 - LEAD_SECONDS.transcript);
  });

  it("gives a live caption more of a lead, since it is stamped when the phrase ends", () => {
    expect(firstSpeechAt([{ id: "u-9", offset_seconds: 30 }], same)).toBe(30 - LEAD_SECONDS.caption);
  });

  it("opens at the start when the quiet is short, or nothing was said", () => {
    expect(firstSpeechAt([{ id: "pt-0", offset_seconds: MIN_SKIP_SECONDS + 1 }], same)).toBeNull();
    expect(firstSpeechAt([{ id: "pt-0", offset_seconds: 2 }], same)).toBeNull();
    expect(firstSpeechAt([{ id: "x", offset_seconds: null }], same)).toBeNull();
    expect(firstSpeechAt([], same)).toBeNull();
    expect(firstSpeechAt([{ id: "pt-0", offset_seconds: 20 }], () => NaN)).toBeNull();
  });
});
