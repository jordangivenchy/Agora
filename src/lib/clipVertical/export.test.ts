import { describe, expect, it } from "vitest";
import { EgressStatus } from "livekit-server-sdk";
import { clipBeingFilmed, clipFileKey, clipFileUrl, clipMarkKey, clipMarkUrl, exportState, filmStanding, filmedClipUrl, filmingAllowance, readMark } from "./export";

const ROOM = "7f7b70ac-ee44-4180-94dd-d20cfa53187e";
const CLIP = "0b1f6c1e-2a3b-4c5d-8e9f-a0b1c2d3e4f5";

describe("where an upright film is kept", () => {
  it("in the room's own folder, so it goes when the recording does", () => {
    expect(clipFileKey(ROOM, CLIP)).toBe(`${ROOM}/clips/${CLIP}.mp4`);
    expect(clipMarkKey(ROOM, CLIP)).toBe(`${ROOM}/clips/${CLIP}.json`);
    expect(clipFileKey(ROOM, CLIP).startsWith(`${ROOM}/`)).toBe(true);
  });

  it("and read from the bucket's public address, with or without a slash at its end", () => {
    expect(clipFileUrl("https://files.example/", ROOM, CLIP)).toBe(`https://files.example/${ROOM}/clips/${CLIP}.mp4`);
    expect(clipMarkUrl("https://files.example", ROOM, CLIP)).toBe(`https://files.example/${ROOM}/clips/${CLIP}.json`);
  });
});

describe("what the recorder films", () => {
  it("the clip's upright page, told it is being filmed", () => {
    expect(filmedClipUrl("https://agorasphere.net/", CLIP)).toBe(`https://agorasphere.net/clip/${CLIP}/vertical?film=1`);
    expect(filmedClipUrl("https://agorasphere.net/", CLIP, null)).toBe(`https://agorasphere.net/clip/${CLIP}/vertical?film=1`);
  });

  it("with what lets the recorder through the gate, while the site is invite-only", () => {
    const sent = filmedClipUrl("https://agorasphere.net", CLIP, { until: "1797000000", sig: "ab".repeat(32) });
    expect(sent).toBe(`https://agorasphere.net/clip/${CLIP}/vertical?film=1&until=1797000000&sig=${"ab".repeat(32)}`);
    const web = { request: { case: "web" as const, value: { url: sent } } } as unknown as Parameters<typeof clipBeingFilmed>[0];
    expect(clipBeingFilmed(web)).toBe(CLIP);
  });

  it("knows its own recorders from a room's", () => {
    const web = (url: string) => ({ request: { case: "web" as const, value: { url } } }) as unknown as Parameters<typeof clipBeingFilmed>[0];
    expect(clipBeingFilmed(web(filmedClipUrl("https://agorasphere.net", CLIP)))).toBe(CLIP);
    expect(clipBeingFilmed(web(`https://agorasphere.net/clip/${CLIP.toUpperCase()}/vertical?film=1`))).toBe(CLIP);
    expect(clipBeingFilmed(web(`https://agorasphere.net/agora/${ROOM}?token=a&url=b`))).toBeNull();
    expect(clipBeingFilmed(web(`https://agorasphere.net/clips/${CLIP}`))).toBeNull();
    expect(clipBeingFilmed({ request: { case: "roomComposite", value: {} } } as unknown as Parameters<typeof clipBeingFilmed>[0])).toBeNull();
    expect(clipBeingFilmed({ request: { case: undefined } } as unknown as Parameters<typeof clipBeingFilmed>[0])).toBeNull();
  });
});

describe("the note beside a film being made", () => {
  it("is read defensively", () => {
    expect(readMark(JSON.stringify({ egressId: "EG_1", startedAt: 1000 }))).toEqual({ egressId: "EG_1", startedAt: 1000 });
    expect(readMark(JSON.stringify({ egressId: null, startedAt: 1000, failed: true }))).toEqual({ egressId: null, startedAt: 1000, failed: true });
    expect(readMark(JSON.stringify({ egressId: 7, startedAt: 1000 }))).toEqual({ egressId: null, startedAt: 1000 });
    for (const bad of [null, undefined, "", "not json", "null", "[]", JSON.stringify({ egressId: "EG_1" }), JSON.stringify({ startedAt: "soon" })]) {
      expect(readMark(bad), String(bad)).toBeNull();
    }
  });
});

describe("where a clip's upright film stands", () => {
  const t0 = 1_800_000_000_000;
  const mark = { egressId: "EG_1", startedAt: t0 };

  it("ready as soon as the file is there, whatever the note says", () => {
    expect(exportState(true, null, 30, t0)).toEqual({ state: "ready", overdue: false });
    expect(exportState(true, { ...mark, failed: true }, 30, t0)).toEqual({ state: "ready", overdue: false });
  });

  it("nothing begun", () => {
    expect(exportState(false, null, 30, t0)).toEqual({ state: "none", overdue: false });
  });

  it("making, for as long as it could take", () => {
    expect(exportState(false, mark, 30, t0 + 5_000)).toEqual({ state: "making", overdue: false });
    expect(exportState(false, mark, 30, t0 + filmingAllowance(30) * 1000)).toEqual({ state: "making", overdue: false });
  });

  it("given up on once it has taken longer than that: the recorder is to be stopped", () => {
    expect(exportState(false, mark, 30, t0 + filmingAllowance(30) * 1000 + 1)).toEqual({ state: "failed", overdue: true });
  });

  it("a longer clip is given longer", () => {
    expect(filmingAllowance(180)).toBeGreaterThan(filmingAllowance(30));
    expect(exportState(false, mark, 180, t0 + filmingAllowance(30) * 1000 + 1).state).toBe("making");
  });

  it("failed stays failed, without stopping anything twice", () => {
    expect(exportState(false, { ...mark, failed: true }, 30, t0 + 10 * 60_000)).toEqual({ state: "failed", overdue: false });
  });
});

describe("what its recorder is doing", () => {
  const t0 = 1_800_000_000_000;
  const mark = { egressId: "EG_1", startedAt: t0 };
  const ns = (ms: number) => BigInt(ms) * BigInt(1_000_000);
  const info = (status: EgressStatus, over: object = {}) => ({ status, updatedAt: BigInt(0), endedAt: BigInt(0), fileResults: [], ...over }) as unknown as Parameters<typeof filmStanding>[0];

  it("getting ready, until LiveKit says it is filming", () => {
    expect(filmStanding(null, mark, 23, t0 + 4000)).toEqual({ stage: "starting", seconds: 4, length: 23 });
    expect(filmStanding(info(EgressStatus.EGRESS_STARTING, { updatedAt: ns(t0 + 3000) }), mark, 23, t0 + 4000)).toEqual({ stage: "starting", seconds: 4, length: 23 });
  });

  it("filming, counted from the film's first moment", () => {
    const film = info(EgressStatus.EGRESS_ACTIVE, { updatedAt: ns(t0 + 18_000), fileResults: [{ startedAt: ns(t0 + 20_000) }] });
    expect(filmStanding(film, mark, 23, t0 + 30_000)).toEqual({ stage: "filming", seconds: 10, length: 23 });
    expect(filmStanding(info(EgressStatus.EGRESS_ACTIVE, { updatedAt: ns(t0 + 18_000) }), mark, 23, t0 + 30_000)).toEqual({ stage: "filming", seconds: 12, length: 23 });
  });

  it("saving, for as long as the file could still be on its way", () => {
    expect(filmStanding(info(EgressStatus.EGRESS_ENDING, { updatedAt: ns(t0 + 40_000) }), mark, 23, t0 + 42_000)).toEqual({ stage: "saving", seconds: 2, length: 23 });
    const done = info(EgressStatus.EGRESS_COMPLETE, { endedAt: ns(t0 + 40_000) });
    expect(filmStanding(done, mark, 23, t0 + 43_000)).toEqual({ stage: "saving", seconds: 3, length: 23 });
    expect(filmStanding(done, mark, 23, t0 + 70_000)).toBe("stopped");
  });

  it("stopped, the moment it gives up (the first real one: \"CPU exhausted\" after fifteen seconds)", () => {
    for (const status of [EgressStatus.EGRESS_ABORTED, EgressStatus.EGRESS_FAILED, EgressStatus.EGRESS_LIMIT_REACHED]) {
      expect(filmStanding(info(status, { endedAt: ns(t0 + 15_000) }), mark, 23, t0 + 16_000)).toBe("stopped");
    }
  });
});
