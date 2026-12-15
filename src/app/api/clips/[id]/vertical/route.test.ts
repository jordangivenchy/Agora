import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ROOM = "7f7b70ac-ee44-4180-94dd-d20cfa53187e";
const CLIP = "0b1f6c1e-2a3b-4c5d-8e9f-a0b1c2d3e4f5";
const BASE = "https://files.example";

const desk = vi.hoisted(() => ({
  user: null as { id: string } | null,
  clip: null as { room_id: string; start_seconds: number; end_seconds: number } | null,
  script: null as { video: { src: string } | null } | null,
  active: [] as unknown[],
  /** What LiveKit says of one recorder, asked for by its id. */
  recorder: null as object | null,
  started: [] as string[],
  stopped: [] as string[],
  put: [] as { key: string; body: string }[],
}));

vi.mock("@/lib/supabase-server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: desk.user } }) } }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: desk.clip }) }) }) }),
  }),
}));
vi.mock("@/lib/appConfig", () => ({ getAppConfig: async () => ({ app_origin: "https://agorasphere.net" }) }));
vi.mock("@/lib/clipVertical/read", () => ({ MOST_SECONDS: 180, readClipScript: async () => desk.script }));
vi.mock("@/lib/recordingEgress", () => ({
  readHlsEnv: () => ({ endpoint: "acct.example", region: "auto", bucket: "recordings", accessKey: "AK", secret: "SK", publicBase: BASE }),
  egressClient: () => ({
    listEgress: async (ask: { egressId?: string }) => (ask.egressId ? (desk.recorder ? [desk.recorder] : []) : desk.active),
    stopEgress: async (id: string) => void desk.stopped.push(id),
    startWebEgress: async (url: string) => {
      desk.started.push(url);
      return { egressId: "EG_new" };
    },
  }),
  putObject: async (_hls: unknown, key: string, body: string) => void desk.put.push({ key, body }),
}));

import { GET, POST } from "./route";
import { filmLinkOpens } from "@/lib/betaGate";

const params = { params: Promise.resolve({ id: CLIP }) };
const ask = () => new Request(`https://agorasphere.net/api/clips/${CLIP}/vertical`);

/** The bucket: is the file there, and what the note says. */
function bucket(file: boolean, note: object | null) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      const at = String(url);
      if (init?.method === "HEAD") return new Response(null, { status: file && at.split("?")[0].endsWith(".mp4") ? 200 : 404 });
      if (at.includes(".json")) return note ? new Response(JSON.stringify(note), { status: 200 }) : new Response("", { status: 404 });
      return new Response("", { status: 404 });
    })
  );
}

describe("a clip's upright video", () => {
  const saved = { code: process.env.BETA_INVITE_CODE, url: process.env.NEXT_PUBLIC_SUPABASE_URL, anon: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY };
  beforeEach(() => {
    delete process.env.BETA_INVITE_CODE;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://db.example";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    desk.user = { id: "u1" };
    desk.clip = { room_id: ROOM, start_seconds: 100, end_seconds: 130 };
    desk.script = { video: { src: `${BASE}/${ROOM}/index.m3u8` } };
    desk.active = [];
    desk.recorder = null;
    desk.started = [];
    desk.stopped = [];
    desk.put = [];
    bucket(false, null);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    for (const [name, value] of [["BETA_INVITE_CODE", saved.code], ["NEXT_PUBLIC_SUPABASE_URL", saved.url], ["NEXT_PUBLIC_SUPABASE_ANON_KEY", saved.anon]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("while the site is invite-only, sends the recorder with a link of its own that the gate will open for this clip", async () => {
    process.env.BETA_INVITE_CODE = "the-code";
    expect(await (await GET(ask(), params)).json()).toEqual({ state: "none" });
    const res = await POST(ask(), params);
    expect(res.status).toBe(202);
    expect(desk.started).toHaveLength(1);
    const sent = new URL(desk.started[0]);
    expect(sent.origin + sent.pathname).toBe(`https://agorasphere.net/clip/${CLIP}/vertical`);
    expect(sent.searchParams.get("film")).toBe("1");
    const [until, sig] = [sent.searchParams.get("until"), sent.searchParams.get("sig")];
    expect(await filmLinkOpens("the-code", CLIP, until, sig)).toBe(true);
    expect(await filmLinkOpens("the-code", ROOM, until, sig)).toBe(false);
    expect(await filmLinkOpens("another-code", CLIP, until, sig)).toBe(false);
  });

  it("still needs someone signed in while the site is invite-only, and a clip a visitor could watch", async () => {
    process.env.BETA_INVITE_CODE = "the-code";
    desk.user = null;
    expect((await POST(ask(), params)).status).toBe(401);
    desk.user = { id: "u1" };
    desk.script = null;
    expect((await POST(ask(), params)).status).toBe(409);
    expect(desk.started).toEqual([]);
  });

  it("needs someone signed in", async () => {
    desk.user = null;
    const res = await POST(ask(), params);
    expect(res.status).toBe(401);
    expect(desk.started).toEqual([]);
  });

  it("is not made of a clip a visitor could not watch", async () => {
    desk.script = null;
    const res = await POST(ask(), params);
    expect(res.status).toBe(409);
    expect(desk.started).toEqual([]);
  });

  it("starts one recorder on the clip's upright page, and leaves a note", async () => {
    const res = await POST(ask(), params);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ state: "making" });
    expect(desk.started).toEqual([`https://agorasphere.net/clip/${CLIP}/vertical?film=1`]);
    const last = desk.put[desk.put.length - 1];
    expect(last.key).toBe(`${ROOM}/clips/${CLIP}.json`);
    expect(JSON.parse(last.body)).toMatchObject({ egressId: "EG_new" });
  });

  it("a second press while one is being made starts nothing", async () => {
    bucket(false, { egressId: "EG_1", startedAt: Date.now() - 20_000 });
    const res = await POST(ask(), params);
    expect(res.status).toBe(202);
    expect(desk.started).toEqual([]);
    expect(await (await GET(ask(), params)).json()).toMatchObject({ state: "making", progress: { stage: "starting", length: 30 } });
  });

  it("says how far along it is, from what its recorder says", async () => {
    bucket(false, { egressId: "EG_1", startedAt: Date.now() - 30_000 });
    desk.recorder = { status: 1, updatedAt: BigInt(0), endedAt: BigInt(0), fileResults: [{ startedAt: BigInt(Date.now() - 12_000) * BigInt(1_000_000) }] };
    const now = await (await GET(ask(), params)).json();
    expect(now).toMatchObject({ state: "making", progress: { stage: "filming", length: 30 } });
    expect(now.progress.seconds).toBeCloseTo(12, 0);
    expect(desk.put).toEqual([]);
  });

  it("one whose recorder gave up is failed at once, not when its time is up, and can be made again", async () => {
    bucket(false, { egressId: "EG_1", startedAt: Date.now() - 16_000 });
    desk.recorder = { status: 5, updatedAt: BigInt(0), endedAt: BigInt(0), fileResults: [], error: "Start signal not received", details: "End reason: CPU exhausted" };
    expect(await (await GET(ask(), params)).json()).toEqual({ state: "failed" });
    expect(JSON.parse(desk.put[desk.put.length - 1].body)).toMatchObject({ egressId: "EG_1", failed: true });
    expect(desk.stopped).toEqual([]);
    expect((await POST(ask(), params)).status).toBe(202);
    expect(desk.started).toHaveLength(1);
  });

  it("nor does a press when it is already made", async () => {
    bucket(true, { egressId: "EG_1", startedAt: Date.now() - 300_000 });
    const res = await POST(ask(), params);
    expect(await res.json()).toEqual({ state: "ready", url: `${BASE}/${ROOM}/clips/${CLIP}.mp4` });
    expect(desk.started).toEqual([]);
  });

  it("waits its turn when two others are being made", async () => {
    const other = (n: number) => ({ request: { case: "web", value: { url: `https://agorasphere.net/clip/0000000${n}-2a3b-4c5d-8e9f-a0b1c2d3e4f5/vertical?film=1` } } });
    desk.active = [other(1), other(2), { request: { case: "roomComposite", value: {} } }];
    const res = await POST(ask(), params);
    expect(res.status).toBe(429);
    expect(desk.started).toEqual([]);
  });

  it("one that has taken far too long is stopped and marked failed, and can be made again", async () => {
    bucket(false, { egressId: "EG_stuck", startedAt: Date.now() - 10 * 60_000 });
    expect(await (await GET(ask(), params)).json()).toEqual({ state: "failed" });
    expect(desk.stopped).toEqual(["EG_stuck"]);
    expect(JSON.parse(desk.put[desk.put.length - 1].body)).toMatchObject({ egressId: "EG_stuck", failed: true });
    const res = await POST(ask(), params);
    expect(res.status).toBe(202);
    expect(desk.started).toHaveLength(1);
  });

  it("says unavailable for a clip that is not there", async () => {
    desk.clip = null;
    expect(await (await GET(ask(), params)).json()).toEqual({ state: "unavailable" });
    expect((await POST(ask(), params)).status).toBe(404);
  });
});
