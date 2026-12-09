import { describe, expect, it } from "vitest";
import { canWatch, forViewer, isPosted } from "./recordingVisibility";

const URL = "https://recordings.example/room/replay.m3u8";

describe("isPosted", () => {
  it("counts a recording from before the column as posted", () => {
    expect(isPosted(undefined)).toBe(true);
    expect(isPosted(null)).toBe(true);
    expect(isPosted("posted")).toBe(true);
  });
  it("doesn't count one the host hasn't answered for, or kept", () => {
    expect(isPosted("pending")).toBe(false);
    expect(isPosted("private")).toBe(false);
  });
});

describe("canWatch", () => {
  it("lets anyone watch a posted recording", () => {
    expect(canWatch({ recording_visibility: "posted", host_id: "h" }, null)).toBe(true);
    expect(canWatch({ recording_visibility: "posted", host_id: "h" }, "someone")).toBe(true);
  });
  it("lets only the host watch one that isn't posted", () => {
    for (const v of ["pending", "private"]) {
      expect(canWatch({ recording_visibility: v, host_id: "h" }, "h")).toBe(true);
      expect(canWatch({ recording_visibility: v, host_id: "h" }, "someone")).toBe(false);
      expect(canWatch({ recording_visibility: v, host_id: "h" }, null)).toBe(false);
    }
  });
  it("lets nobody watch an unposted one when the row doesn't say whose it is", () => {
    expect(canWatch({ recording_visibility: "private" }, "h")).toBe(false);
    expect(canWatch({ recording_visibility: "private", host_id: null }, null)).toBe(false);
  });
});

describe("forViewer", () => {
  it("leaves a posted recording as it is", () => {
    const room = { id: "r", recording_url: URL, recording_visibility: "posted", host_id: "h" };
    expect(forViewer(room, null)).toBe(room);
  });
  it("takes the address off an unposted one for everyone but its host", () => {
    const room = { id: "r", recording_url: URL, recording_visibility: "private", host_id: "h" };
    expect(forViewer(room, "someone")).toEqual({ ...room, recording_url: null });
    expect(forViewer(room, null).recording_url).toBeNull();
    expect(forViewer(room, "h")).toBe(room);
  });
  it("has nothing to take off a room that wasn't recorded", () => {
    const room = { id: "r", recording_url: null, recording_visibility: "pending", host_id: "h" };
    expect(forViewer(room, null)).toBe(room);
  });
});
