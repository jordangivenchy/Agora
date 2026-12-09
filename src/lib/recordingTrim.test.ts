import { describe, expect, it } from "vitest";
import { MIN_KEEP, clampHandles, keptLength, playWindow, playlistState, readTrim, toTrim, trimRange } from "./recordingTrim";

const PLAYLIST = [
  "#EXTM3U",
  "#EXT-X-VERSION:3",
  "#EXT-X-TARGETDURATION:6",
  "#EXTINF:6.000,",
  "index_00001.ts",
  "#EXTINF:6.000,",
  "index_00002.ts",
  "#EXTINF:2.5,",
  "index_00003.ts",
].join("\n");

describe("playlistState", () => {
  it("adds up the segments and sees whether the recorder let go", () => {
    expect(playlistState(PLAYLIST)).toEqual({ final: false, duration: 14.5 });
    expect(playlistState(`${PLAYLIST}\n#EXT-X-ENDLIST\n`)).toEqual({ final: true, duration: 14.5 });
  });
  it("reads Windows line ends and an empty playlist", () => {
    expect(playlistState(`${PLAYLIST}\r\n#EXT-X-ENDLIST\r\n`).final).toBe(true);
    expect(playlistState("")).toEqual({ final: false, duration: 0 });
  });
});

describe("clampHandles", () => {
  it("keeps both handles inside the recording", () => {
    expect(clampHandles(-4, 900, 600)).toEqual({ start: 0, end: 600 });
  });
  it("keeps them MIN_KEEP apart, the dragged one giving way", () => {
    expect(clampHandles(100, 102, 600, "start")).toEqual({ start: 102 - MIN_KEEP, end: 102 });
    expect(clampHandles(100, 102, 600, "end")).toEqual({ start: 100, end: 100 + MIN_KEEP });
  });
  it("moves the other handle when the dragged one is pinned to an end", () => {
    expect(clampHandles(0, 1, 600, "end")).toEqual({ start: 0, end: MIN_KEEP });
    expect(clampHandles(599, 600, 600, "start")).toEqual({ start: 600 - MIN_KEEP, end: 600 });
  });
  it("lets a recording shorter than MIN_KEEP be all of itself", () => {
    expect(clampHandles(1, 2, 3)).toEqual({ start: 0, end: 3 });
  });
  it("has nothing to hold before the duration is known", () => {
    expect(clampHandles(10, 20, 0)).toEqual({ start: 0, end: 0 });
    expect(clampHandles(10, 20, NaN)).toEqual({ start: 0, end: 0 });
  });
});

describe("toTrim", () => {
  it("saves null at an end that isn't trimmed", () => {
    expect(toTrim(0, 600, 600)).toEqual({ start: null, end: null });
    expect(toTrim(0.3, 599.8, 600)).toEqual({ start: null, end: null });
  });
  it("saves a trimmed end to a tenth of a second", () => {
    expect(toTrim(12.345, 600, 600)).toEqual({ start: 12.3, end: null });
    expect(toTrim(0, 540.06, 600)).toEqual({ start: null, end: 540.1 });
    expect(toTrim(12, 540, 600)).toEqual({ start: 12, end: 540 });
  });
  it("saves nothing before the duration is known", () => {
    expect(toTrim(12, 540, 0)).toEqual({ start: null, end: null });
  });
});

describe("readTrim", () => {
  it("reads a saved trim", () => {
    expect(readTrim(12, 540)).toEqual({ start: 12, end: 540 });
    expect(readTrim(null, 540)).toEqual({ start: null, end: 540 });
    expect(readTrim(12, null)).toEqual({ start: 12, end: null });
  });
  it("is null when nothing is trimmed, or the values make no sense", () => {
    expect(readTrim(null, null)).toBeNull();
    expect(readTrim(undefined, undefined)).toBeNull();
    expect(readTrim(0, null)).toBeNull();
    expect(readTrim("12", NaN)).toBeNull();
    expect(readTrim(null, -3)).toBeNull();
  });
  it("drops an end that isn't past the start", () => {
    expect(readTrim(50, 40)).toEqual({ start: 50, end: null });
  });
});

describe("trimRange", () => {
  it("is the player's window, open-ended when only the start is trimmed", () => {
    expect(trimRange(null)).toBeNull();
    expect(trimRange({ start: null, end: null })).toBeNull();
    expect(trimRange({ start: 12, end: 540 })).toEqual({ start: 12, end: 540 });
    expect(trimRange({ start: null, end: 540 })).toEqual({ start: 0, end: 540 });
    expect(trimRange({ start: 12, end: null })).toEqual({ start: 12, end: 0 });
  });
});

describe("keptLength", () => {
  it("is what's left of the recording", () => {
    expect(keptLength(null, 600)).toBe(600);
    expect(keptLength({ start: 12, end: null }, 600)).toBe(588);
    expect(keptLength({ start: 12, end: 540 }, 600)).toBe(528);
  });
});

describe("playWindow", () => {
  it("is the whole recording without a range", () => {
    expect(playWindow(null, 600)).toEqual({ start: 0, end: null, length: 600 });
    expect(playWindow(undefined, 0)).toEqual({ start: 0, end: null, length: 0 });
  });
  it("is the part kept when both ends are trimmed", () => {
    expect(playWindow({ start: 30, end: 90 }, 600)).toEqual({ start: 30, end: 90, length: 60 });
  });
  it("runs to the recording's end when only the start is trimmed", () => {
    expect(playWindow(trimRange({ start: 30, end: null }), 600)).toEqual({ start: 30, end: null, length: 570 });
  });
  it("starts at the top when only the end is trimmed", () => {
    expect(playWindow(trimRange({ start: null, end: 90 }), 600)).toEqual({ start: 0, end: 90, length: 90 });
  });
  it("never runs past the recording, and knows its length before the player does", () => {
    expect(playWindow({ start: 30, end: 900 }, 600).length).toBe(570);
    expect(playWindow({ start: 30, end: 90 }, 0).length).toBe(60);
    expect(playWindow({ start: 30, end: 0 }, 0).length).toBe(0);
  });
});
