import { describe, expect, it } from "vitest";
import {
  DEFAULT_HAND_FAST_LANE_CAP,
  DEFAULT_HLS_AUDIENCE_THRESHOLD,
  OVERFLOW_START_SHARE,
  audienceThresholdFromEnv,
  countAudience,
  decideAudienceMode,
  decideOverflowBroadcast,
  handFastLaneCapFromEnv,
  overflowOn,
  overflowStartAt,
  type OverflowInput,
} from "./audienceMode";

const HLS = "https://cdn.example.com/room/live.m3u8";

describe("decideAudienceMode", () => {
  it("stage roles always get WebRTC, even in a packed room", () => {
    expect(
      decideAudienceMode({ isStage: true, audienceCount: 5000, hlsUrl: HLS, threshold: 15 })
    ).toEqual({ mode: "webrtc" });
  });

  it("audience below the threshold gets WebRTC", () => {
    expect(
      decideAudienceMode({ isStage: false, audienceCount: 14, hlsUrl: HLS, threshold: 15 })
    ).toEqual({ mode: "webrtc" });
  });

  it("audience at the threshold rides HLS", () => {
    expect(
      decideAudienceMode({ isStage: false, audienceCount: 15, hlsUrl: HLS, threshold: 15 })
    ).toEqual({ mode: "hls", url: HLS });
  });

  it("audience above the threshold rides HLS", () => {
    expect(
      decideAudienceMode({ isStage: false, audienceCount: 300, hlsUrl: HLS, threshold: 15 })
    ).toEqual({ mode: "hls", url: HLS });
  });

  it("no HLS stream → WebRTC regardless of size (fallback when egress dies)", () => {
    expect(
      decideAudienceMode({ isStage: false, audienceCount: 300, hlsUrl: null, threshold: 15 })
    ).toEqual({ mode: "webrtc" });
    expect(
      decideAudienceMode({ isStage: false, audienceCount: 300, hlsUrl: undefined, threshold: 15 })
    ).toEqual({ mode: "webrtc" });
    expect(
      decideAudienceMode({ isStage: false, audienceCount: 300, hlsUrl: "", threshold: 15 })
    ).toEqual({ mode: "webrtc" });
  });

  it("threshold 0 sends every new audience member to HLS", () => {
    expect(
      decideAudienceMode({ isStage: false, audienceCount: 0, hlsUrl: HLS, threshold: 0 })
    ).toEqual({ mode: "hls", url: HLS });
  });

  it("garbage threshold falls back to the default", () => {
    expect(
      decideAudienceMode({ isStage: false, audienceCount: 14, hlsUrl: HLS, threshold: NaN })
    ).toEqual({ mode: "webrtc" });
    expect(
      decideAudienceMode({
        isStage: false,
        audienceCount: DEFAULT_HLS_AUDIENCE_THRESHOLD,
        hlsUrl: HLS,
        threshold: -3,
      })
    ).toEqual({ mode: "hls", url: HLS });
  });
});

describe("raised-hand fast lane", () => {
  const packed = { isStage: false, audienceCount: 20000, hlsUrl: HLS, threshold: 15 };

  it("a raised hand inside the cap gets WebRTC even in a 20k room", () => {
    expect(
      decideAudienceMode({ ...packed, handQueueRank: 0, handFastLaneCap: 25 })
    ).toEqual({ mode: "webrtc" });
    expect(
      decideAudienceMode({ ...packed, handQueueRank: 24, handFastLaneCap: 25 })
    ).toEqual({ mode: "webrtc" });
  });

  it("a raised hand beyond the cap stays on HLS until the line moves", () => {
    expect(
      decideAudienceMode({ ...packed, handQueueRank: 25, handFastLaneCap: 25 })
    ).toEqual({ mode: "hls", url: HLS });
  });

  it("hand down (null rank) is unaffected by the lane", () => {
    expect(
      decideAudienceMode({ ...packed, handQueueRank: null, handFastLaneCap: 25 })
    ).toEqual({ mode: "hls", url: HLS });
  });

  it("cap 0 disables the fast lane entirely", () => {
    expect(
      decideAudienceMode({ ...packed, handQueueRank: 0, handFastLaneCap: 0 })
    ).toEqual({ mode: "hls", url: HLS });
  });

  it("garbage cap falls back to the default", () => {
    expect(
      decideAudienceMode({ ...packed, handQueueRank: DEFAULT_HAND_FAST_LANE_CAP - 1, handFastLaneCap: NaN })
    ).toEqual({ mode: "webrtc" });
    expect(
      decideAudienceMode({ ...packed, handQueueRank: DEFAULT_HAND_FAST_LANE_CAP, handFastLaneCap: -5 })
    ).toEqual({ mode: "hls", url: HLS });
  });

  it("the lane never bypasses the no-stream fallback", () => {
    expect(
      decideAudienceMode({ ...packed, hlsUrl: null, handQueueRank: 3 })
    ).toEqual({ mode: "webrtc" });
  });
});

describe("handFastLaneCapFromEnv", () => {
  it("parses a number, honoring an explicit 0", () => {
    expect(handFastLaneCapFromEnv("40")).toBe(40);
    expect(handFastLaneCapFromEnv("0")).toBe(0);
  });
  it("defaults on missing or garbage", () => {
    expect(handFastLaneCapFromEnv(undefined)).toBe(DEFAULT_HAND_FAST_LANE_CAP);
    expect(handFastLaneCapFromEnv("")).toBe(DEFAULT_HAND_FAST_LANE_CAP);
    expect(handFastLaneCapFromEnv("many")).toBe(DEFAULT_HAND_FAST_LANE_CAP);
    expect(handFastLaneCapFromEnv("-1")).toBe(DEFAULT_HAND_FAST_LANE_CAP);
  });
});

describe("audienceThresholdFromEnv", () => {
  it("parses a number", () => {
    expect(audienceThresholdFromEnv("25")).toBe(25);
    expect(audienceThresholdFromEnv("0")).toBe(0);
  });
  it("defaults on missing or garbage", () => {
    expect(audienceThresholdFromEnv(undefined)).toBe(DEFAULT_HLS_AUDIENCE_THRESHOLD);
    expect(audienceThresholdFromEnv("")).toBe(DEFAULT_HLS_AUDIENCE_THRESHOLD);
    expect(audienceThresholdFromEnv("lots")).toBe(DEFAULT_HLS_AUDIENCE_THRESHOLD);
    expect(audienceThresholdFromEnv("-1")).toBe(DEFAULT_HLS_AUDIENCE_THRESHOLD);
  });
});

/* A made-up room: `stage` people who may publish, `audience` who may
   not, the hidden recorder and a host's own streaming app. Nothing here
   speaks to LiveKit. */
function fakeRoom(audience: number, stage = 2, extras = true) {
  return [
    ...Array.from({ length: stage }, () => ({ permission: { canPublish: true } })),
    ...Array.from({ length: audience }, () => ({ permission: { canPublish: false } })),
    ...(extras ? [{ permission: { canPublish: false, hidden: true, recorder: true } }, { permission: { hidden: true } }] : []),
  ];
}

describe("countAudience", () => {
  it("counts the people who are connected and not on stage", () => {
    expect(countAudience(fakeRoom(37))).toBe(37);
    expect(countAudience(fakeRoom(0))).toBe(0);
  });

  it("leaves out the recorder and a host's streaming app, which are hidden", () => {
    expect(countAudience(fakeRoom(5, 1, true))).toBe(countAudience(fakeRoom(5, 1, false)));
  });

  it("counts someone LiveKit lists with no permissions at all as audience", () => {
    expect(countAudience([{}, { permission: null }])).toBe(2);
  });
});

describe("the overflow broadcast starting itself", () => {
  const big: Omit<OverflowInput, "audienceCount"> = { live: true, hlsUrl: null, threshold: 300, filmable: true, storage: true };
  const at = (audience: number, over: Partial<typeof big> = {}) =>
    decideOverflowBroadcast({ ...big, ...over, audienceCount: countAudience(fakeRoom(audience)) });

  it("starts at about four fifths of the ceiling", () => {
    expect(OVERFLOW_START_SHARE).toBe(0.8);
    expect(overflowStartAt(300)).toBe(240);
    expect(overflowStartAt(15)).toBe(12);
    expect(overflowStartAt(7)).toBe(6); // rounded up: never earlier than the share
  });

  it("does nothing in a room still well under it", () => {
    expect(at(0)).toEqual({ start: false, why: "small", startAt: 240 });
    expect(at(239)).toEqual({ start: false, why: "small", startAt: 240 });
  });

  it("starts as the audience reaches it, with nothing filming", () => {
    expect(at(240)).toEqual({ start: true, startAt: 240 });
    expect(at(5000)).toEqual({ start: true, startAt: 240 });
  });

  it("starts before anyone would be sent to a stream that is not there yet", () => {
    for (const threshold of [10, 50, 300, 1000]) {
      expect(overflowStartAt(threshold)).toBeLessThan(threshold);
      /* Whoever joins at the start point still gets a seat in the call. */
      expect(decideAudienceMode({ isStage: false, audienceCount: overflowStartAt(threshold), hlsUrl: HLS, threshold })).toEqual({ mode: "webrtc" });
    }
  });

  it("starts nothing when the room already has a stream: the recording's or its own", () => {
    expect(at(240, { hlsUrl: HLS })).toEqual({ start: false, why: "streaming", startAt: 240 });
    expect(at(9000, { hlsUrl: "https://cdn.example.com/overflow/room/a1/live.m3u8" }).start).toBe(false);
  });

  it("asked again and again while it runs, it starts once", () => {
    let hlsUrl: string | null = null;
    let starts = 0;
    for (let audience = 230; audience <= 320; audience++) {
      if (at(audience, { hlsUrl }).start) {
        starts++;
        hlsUrl = HLS; // what starting it writes down
      }
    }
    expect(starts).toBe(1);
  });

  it("never broadcasts a room behind a gate, however large", () => {
    expect(at(5000, { filmable: false })).toEqual({ start: false, why: "private", startAt: 240 });
  });

  it("does nothing where there is no storage to write a stream to", () => {
    expect(at(5000, { storage: false })).toEqual({ start: false, why: "no_storage", startAt: 240 });
  });

  it("does nothing in a room that is not live", () => {
    expect(at(5000, { live: false })).toEqual({ start: false, why: "not_live", startAt: 240 });
  });

  it("falls back to the usual ceiling when the setting is not a number", () => {
    expect(overflowStartAt(Number.NaN)).toBe(Math.ceil(DEFAULT_HLS_AUDIENCE_THRESHOLD * OVERFLOW_START_SHARE));
    expect(overflowStartAt(-5)).toBe(Math.ceil(DEFAULT_HLS_AUDIENCE_THRESHOLD * OVERFLOW_START_SHARE));
  });

  it("with a ceiling of zero (everyone on the broadcast) it starts with the first listener", () => {
    expect(overflowStartAt(0)).toBe(0);
    expect(at(0, { threshold: 0 })).toEqual({ start: true, startAt: 0 });
  });
});

describe("the host's status line", () => {
  it("says so only while new listeners are really being sent to the broadcast", () => {
    expect(overflowOn(true, HLS, 300, 300)).toBe(true);
    expect(overflowOn(true, HLS, 299, 300)).toBe(false); // a stream standing by is not news
    expect(overflowOn(true, null, 900, 300)).toBe(false); // nothing to send them to
    expect(overflowOn(false, HLS, 900, 300)).toBe(false);
  });

  it("agrees with what a newcomer is actually told", () => {
    for (const audience of [0, 14, 15, 16, 400]) {
      const told = decideAudienceMode({ isStage: false, audienceCount: audience, hlsUrl: HLS, threshold: 15 }).mode === "hls";
      expect(overflowOn(true, HLS, audience, 15)).toBe(told);
    }
  });
});
