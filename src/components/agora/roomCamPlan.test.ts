import { describe, expect, it } from "vitest";
import { planGrid, type GridKind } from "./callGrid";
import {
  CAM_H,
  CAM_LAYOUT_SINCE,
  CAM_W,
  SKIP_MS,
  audienceOf,
  enlargeCam,
  filmedStage,
  layoutSince,
  notesBetween,
  planCam,
  playedBetween,
  presentAt,
  reactionFrom,
  sortNotes,
  type Box,
  type CamReaction,
} from "./roomCamPlan";
import { STAGE_SPOT } from "./crowdTalk";

const W = 1920;
const H = 1080;

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("which way a recording was filmed", () => {
  it("is centred before the change and moved left from it", () => {
    expect(layoutSince(CAM_LAYOUT_SINCE - 1)).toBe("centred");
    expect(layoutSince(CAM_LAYOUT_SINCE)).toBe("left");
    expect(layoutSince(CAM_LAYOUT_SINCE + 86_400_000)).toBe("left");
  });

  it("goes by the clock when the recording's start is not known yet", () => {
    expect(layoutSince(null, CAM_LAYOUT_SINCE - 1)).toBe("centred");
    expect(layoutSince(undefined, CAM_LAYOUT_SINCE + 1)).toBe("left");
    expect(layoutSince(NaN, CAM_LAYOUT_SINCE + 1)).toBe("left");
  });
});

describe("the filmed stage", () => {
  it("is the centred box of every recording before the cam", () => {
    expect(filmedStage(W, H)).toEqual({ x: 240, y: 88, w: 1440, h: 830 });
    expect(filmedStage(W, H, "centred")).toEqual({ x: 240, y: 88, w: 1440, h: 830 });
  });

  it("moves left to leave a column down the right", () => {
    expect(filmedStage(W, H, "left")).toEqual({ x: 40, y: 88, w: 1400, h: 830 });
  });

  it("stays centred in a frame too narrow to give up a column", () => {
    expect(filmedStage(1280, 720, "left")).toEqual(filmedStage(1280, 720, "centred"));
  });
});

describe("the cam's place", () => {
  it("is the middle of the right-hand column", () => {
    const cam = planCam(W, H, "left");
    expect(cam).toEqual({ x: 1496, y: 378, w: CAM_W, h: CAM_H });
    const stage = filmedStage(W, H, "left");
    /* Right middle: its middle is the stage's middle. */
    expect(cam!.y + cam!.h / 2).toBe(stage.y + stage.h / 2);
    /* Clear of the stage, and inside the frame. */
    expect(cam!.x).toBeGreaterThan(stage.x + stage.w);
    expect(cam!.x + cam!.w).toBeLessThan(W);
  });

  it("touches no window, whatever the arrangement", () => {
    const cam = planCam(W, H, "left")!;
    const stage = filmedStage(W, H, "left");
    for (let screens = 0; screens <= 2; screens++) {
      for (let people = 1; people <= 9; people++) {
        const kinds: GridKind[] = [
          ...Array.from({ length: screens }, () => "screen" as const),
          ...Array.from({ length: people }, () => "camera" as const),
        ].slice(0, 9);
        const plan = planGrid(kinds, stage.w, stage.h, 0, 16 / 9);
        for (const cell of plan.cells) {
          const win = { x: stage.x + cell.x, y: stage.y + cell.y, w: cell.w, h: cell.h };
          expect(overlaps(cam, win), `${people} people, ${screens} screens, window ${cell.index}`).toBe(false);
        }
      }
    }
  });

  it("is not offered for a recording filmed with its windows centred", () => {
    expect(planCam(W, H, "centred")).toBeNull();
  });

  it("is not offered in a frame with no column: 720p, upright, empty", () => {
    expect(planCam(1280, 720, "left")).toBeNull();
    expect(planCam(1080, 1920, "left")).toBeNull();
    expect(planCam(0, 0, "left")).toBeNull();
  });

  it("enlarges about its own middle, leftwards, inside the frame", () => {
    const cam = planCam(W, H, "left")!;
    const big = enlargeCam(W, H, cam);
    expect(big.w).toBe(700);
    expect(big.h).toBeCloseTo(437.5, 5);
    expect(big.x + big.w).toBe(cam.x + cam.w);
    expect(big.y + big.h / 2).toBeCloseTo(cam.y + cam.h / 2, 5);
    expect(big.x).toBeGreaterThanOrEqual(0);
    expect(big.y).toBeGreaterThanOrEqual(0);
    expect(big.y + big.h).toBeLessThanOrEqual(H);
  });
});

describe("who was in the audience", () => {
  const at = (s: number) => new Date(Date.UTC(2026, 11, 10, 18, 0, s)).toISOString();
  const ms = (s: number) => Date.UTC(2026, 11, 10, 18, 0, s);

  it("is the spectators nobody brought on stage, and never the host", () => {
    const rows = [
      { user_id: "host", role: "spectator", stage_role: "host", joined_at: at(0) },
      { user_id: "owner", role: "spectator", stage_role: null, joined_at: at(0) },
      { user_id: "speaker", role: "spectator", stage_role: "speaker", joined_at: at(1) },
      { user_id: "cohost", role: "spectator", stage_role: "cohost", joined_at: at(1) },
      { user_id: "debater", role: "debater", stage_role: null, joined_at: at(1) },
      { user_id: "ana", role: "spectator", stage_role: "audience", joined_at: at(5) },
      { user_id: "ben", role: "spectator", stage_role: null, joined_at: at(3) },
    ];
    expect(audienceOf(rows, "owner").map((p) => p.id)).toEqual(["ben", "ana"]);
  });

  it("leaves when the row says, or a little after it was last seen", () => {
    const rows = [
      { user_id: "left", role: "spectator", joined_at: at(0), left_at: at(30), last_seen_at: at(29) },
      { user_id: "vanished", role: "spectator", joined_at: at(1), left_at: null, last_seen_at: at(40) },
      { user_id: "stayed", role: "spectator", joined_at: at(2), left_at: null, last_seen_at: null },
      { user_id: "no-start", role: "spectator", joined_at: null },
    ];
    expect(audienceOf(rows, null)).toEqual([
      { id: "left", from: ms(0), to: ms(30) },
      { id: "vanished", from: ms(1), to: ms(40) + 120_000 },
      { id: "stayed", from: ms(2), to: null },
    ]);
  });

  it("counts a person once", () => {
    const rows = [
      { user_id: "ana", role: "spectator", joined_at: at(0) },
      { user_id: "ana", role: "spectator", joined_at: at(9) },
    ];
    expect(audienceOf(rows, null)).toHaveLength(1);
  });

  it("knows who is in at a moment, in the order they sat down", () => {
    const audience = [
      { id: "a", from: 0, to: 100 },
      { id: "b", from: 10, to: null },
      { id: "c", from: 50, to: 60 },
    ];
    expect(presentAt(audience, -1)).toEqual([]);
    expect(presentAt(audience, 5).map((p) => p.id)).toEqual(["a"]);
    expect(presentAt(audience, 55).map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(presentAt(audience, 60).map((p) => p.id)).toEqual(["a", "b"]);
    expect(presentAt(audience, 100).map((p) => p.id)).toEqual(["b"]);
  });
});

describe("what was written", () => {
  const notes = sortNotes([
    { id: "b", at: 2000, text: "second" },
    { id: "a", at: 1000, text: "first" },
    { id: "a", at: 9000, text: "third" },
  ]);

  it("is handed over as the video plays past it, once", () => {
    expect(notesBetween(notes, 500, 1000).map((n) => n.text)).toEqual(["first"]);
    expect(notesBetween(notes, 1000, 1250)).toEqual([]);
    expect(notesBetween(notes, 1000, 2500).map((n) => n.text)).toEqual(["second"]);
  });

  it("is not poured out after a skip, a rewind, or before the first look", () => {
    expect(notesBetween(notes, 0, SKIP_MS + 1)).toEqual([]);
    expect(notesBetween(notes, 9500, 500)).toEqual([]);
    expect(notesBetween(notes, null, 5000)).toEqual([]);
  });
});

describe("the emoji people sent", () => {
  const sent: CamReaction[] = [
    { id: "ana", at: 1000, e: "🔥", n: 2 },
    { id: "host", at: 1400, e: "👏", n: 1 },
    { id: "ana", at: 9000, e: "😂", n: 1 },
  ];

  it("are played as the video passes them, once, and not after a skip", () => {
    expect(playedBetween(sent, 500, 1500).map((r) => r.e)).toEqual(["🔥", "👏"]);
    expect(playedBetween(sent, 1500, 1750)).toEqual([]);
    expect(playedBetween(sent, 0, SKIP_MS + 1)).toEqual([]);
    expect(playedBetween(sent, null, 5000)).toEqual([]);
  });

  it("rise from the sender's seat, or from the stage for someone who was on it", () => {
    const inAudience = new Set(["ana"]);
    expect(reactionFrom("ana", inAudience)).toBe("ana");
    expect(reactionFrom("host", inAudience)).toBe(STAGE_SPOT);
  });

  it("come up along the bottom for someone listening without an account", () => {
    expect(reactionFrom("guest-4f9a1c2e", new Set())).toBe("guest-4f9a1c2e");
  });
});
