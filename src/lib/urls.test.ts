import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { knownRecording, parseRoomParam, replayPath } from "./urls";

const A = "0a1b2c3d-1111-4222-8333-444455556666";
const B = "9f8e7d6c-1111-4222-8333-444455556666";

describe("replayPath", () => {
  it("names the page by the title and the id's first eight characters", () => {
    expect(replayPath({ id: A, motion: "Is remote work good?" })).toBe("/replays/is-remote-work-good-0a1b2c3d");
    expect(parseRoomParam("is-remote-work-good-0a1b2c3d")).toEqual({ prefix: "0a1b2c3d" });
  });
});

describe("knownRecording", () => {
  describe("in the browser", () => {
    beforeEach(() => { vi.stubGlobal("window", {}); });
    afterEach(() => { vi.unstubAllGlobals(); });

    it("gives back what a link was drawn with", () => {
      replayPath({ id: A, motion: "Remote work", thumbnail_url: "https://x.test/a.jpg" });
      expect(knownRecording("0a1b2c3d")).toEqual({ id: A, motion: "Remote work", thumbnail_url: "https://x.test/a.jpg" });
      expect(knownRecording("0A1B2C3D")?.id).toBe(A);
    });

    it("keeps the picture when a later link has none", () => {
      replayPath({ id: A, motion: "Remote work", thumbnail_url: "https://x.test/a.jpg" });
      replayPath({ id: A, motion: "Remote work" });
      expect(knownRecording("0a1b2c3d")?.thumbnail_url).toBe("https://x.test/a.jpg");
    });

    it("knows nothing of a link it never drew, or of an id that isn't one", () => {
      expect(knownRecording("ffffffff")).toBeNull();
      expect(knownRecording(null)).toBeNull();
      replayPath({ id: "not-an-id", motion: "x" });
      expect(knownRecording("not-an-i")).toBeNull();
    });
  });

  it("remembers nothing on the server", () => {
    replayPath({ id: B, motion: "Server side" });
    expect(knownRecording("9f8e7d6c")).toBeNull();
  });
});
