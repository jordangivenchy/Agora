import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ffmpeg from "ffmpeg-static";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* The whole way in, with real videos and the real ffmpeg; the bucket,
   OpenAI and the database are stand-ins. */
const ME = "11111111-1111-4111-8111-111111111111";
const ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
/** An id as a link has it. */
const BARE = (id: string) => videoPath(id, id).split("/")[2];
const OTHER = (n: number) => `bbbbbbbb-bbbb-4ccc-8ddd-${String(n).padStart(12, "0")}`;
const world = vi.hoisted(() => ({
  user: null as { id: string } | null,
  files: new Map<string, { bytes: Buffer; at: number; type: string }>(),
  posts: [] as string[],
  postsDown: false,
  reports: [] as Record<string, unknown>[],
  scores: (() => ({})) as (asked: number) => Record<string, number> | Response,
  asked: 0,
}));

vi.mock("@/lib/supabase-server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: world.user } }) } }) }));
vi.mock("@/lib/supabase-admin", () => {
  const admin = { from: (table: string) => table === "users"
    ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { username: "sam" } }) }) }) }
    : table === "community_posts"
      ? { select: () => ({ ilike: async (_: string, like: string) => world.postsDown ? { count: null, error: { message: "down" } } : { count: world.posts.filter((b) => b.includes(like.slice(1, -1))).length, error: null } }) }
      : { insert: async (row: Record<string, unknown>) => { world.reports.push(row); return { error: null }; } } };
  return { hasAdminCredentials: () => true, createAdminClient: () => admin };
});

import { checked } from "@/lib/pictures/report";
import { readHlsEnv } from "@/lib/recordingEgress";
import { createAdminClient } from "@/lib/supabase-admin";
import { PART_BYTES, videoPath } from "@/lib/videos/link";
import { sweepVideos } from "@/lib/videos/store";
import { GET } from "./route";
import { POST as finish } from "./[id]/finish/route";
import { POST as part } from "./[id]/part/[n]/route";
import { GET as watch } from "../../videos/[user]/[file]/route";

const dir = mkdtempSync(path.join(tmpdir(), "videos-test-"));
const film = (() => {
  const out = path.join(dir, "film.mp4");
  execFileSync(ffmpeg!, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=360x640:r=15:d=6", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", out]);
  return readFileSync(out);
})();
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** As much of R2 as we use. */
async function bucket(url: URL, init: RequestInit): Promise<Response> {
  const key = url.pathname.replace(/^\/files\/?/, "");
  if (init.method === "PUT") {
    world.files.set(key, { bytes: Buffer.from(init.body as Uint8Array), at: Date.now(), type: (init.headers as Record<string, string>)["content-type"] });
    return new Response("");
  }
  if (init.method === "POST") {
    for (const m of String(init.body).matchAll(/<Key>(.*?)<\/Key>/g)) world.files.delete(m[1]);
    return new Response("<DeleteResult/>");
  }
  if (url.searchParams.has("prefix")) {
    const all = [...world.files].filter(([k]) => k.startsWith(url.searchParams.get("prefix")!));
    return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${all.map(([k, f]) => `<Contents><Key>${k}</Key><LastModified>${new Date(f.at).toISOString()}</LastModified></Contents>`).join("")}</ListBucketResult>`);
  }
  const file = world.files.get(key);
  return file ? new Response(new Uint8Array(file.bytes)) : new Response("no such key", { status: 404 });
}

beforeEach(() => {
  Object.assign(world, { user: { id: ME }, scores: () => ({}), asked: 0, posts: [], postsDown: false });
  world.files.clear();
  world.reports.length = 0;
  for (const [k, v] of Object.entries({ OPENAI_API_KEY: "test", HLS_S3_ENDPOINT: "https://store.example", HLS_S3_REGION: "auto", HLS_S3_BUCKET: "files", HLS_S3_ACCESS_KEY: "a", HLS_S3_SECRET: "b", HLS_PUBLIC_BASE_URL: "https://watch.example/" })) vi.stubEnv(k, v);
  for (const say of ["log", "warn", "error"] as const) vi.spyOn(console, say).mockImplementation(() => {});
  vi.stubGlobal("fetch", async (to: string, init: RequestInit) => {
    const url = new URL(to);
    if (url.host === "store.example") return bucket(url, init);
    const scores = world.scores(++world.asked);
    return scores instanceof Response ? scores : Response.json({ results: [{ category_scores: { sexual: 0, ...scores } }] });
  });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const sendPart = async (n: number | string, bytes: Buffer, id = ID) => {
  const res = await part(new Request("https://site.example/", { method: "POST", body: new Uint8Array(bytes) }), { params: Promise.resolve({ id, n: String(n) }) });
  return { status: res.status, body: (await res.json()) as { error?: string } };
};
const sendFinish = async (parts: unknown, id = ID) => {
  const res = await finish(new Request("https://site.example/", { method: "POST", body: JSON.stringify({ parts }) }), { params: Promise.resolve({ id }) });
  return { status: res.status, body: (await res.json()) as { path?: string; width?: number; height?: number; error?: string; refused?: boolean } };
};
const sendFilm = async () => {
  const half = Math.ceil(film.length / 2);
  await sendPart(0, film.subarray(0, half));
  await sendPart(1, film.subarray(half));
  return sendFinish(2);
};
const up = () => [...world.files.keys()].sort();

describe("adding a video", () => {
  it("puts the pieces together, looks, and keeps the video and its picture", async () => {
    const got = await sendFilm();
    expect(got).toEqual({ status: 200, body: { path: `/videos/${BARE(ME)}/${BARE(ID)}`, width: 360, height: 640 } });
    expect(up()).toEqual([`videos/${ME}/${ID}.jpg`, `videos/${ME}/${ID}.mp4`]);
    expect(world.files.get(`videos/${ME}/${ID}.mp4`)?.type).toBe("video/mp4");
    expect(world.asked).toBeGreaterThanOrEqual(8);
    expect(world.reports).toEqual([]);
  }, 60_000);

  it("keeps nothing of one that doesn't pass, though only one moment of it is bad", async () => {
    world.scores = (asked): Record<string, number> => (asked === 5 ? { sexual: 0.97 } : {});
    const got = await sendFilm();
    expect(got.status).toBe(422);
    expect(got.body).toMatchObject({ refused: true, error: expect.stringContaining("That video can't go up") });
    expect(up()).toEqual([]);
  }, 60_000);

  it("puts one it isn't sure of up, and in the moderators' queue", async () => {
    world.scores = (asked): Record<string, number> => (asked === 3 ? { "violence/graphic": 0.6 } : {});
    expect((await sendFilm()).status).toBe(200);
    expect(checked(world.reports[0] as Parameters<typeof checked>[0])).toEqual({ what: "video", url: `/videos/${BARE(ME)}/${BARE(ID)}.mp4` });
  }, 60_000);

  it("takes nothing that isn't a video, and clears away what was sent", async () => {
    await sendPart(0, Buffer.from("just some words"));
    expect((await sendFinish(1)).status).toBe(415);
    expect(up()).toEqual([]);
    expect(world.asked).toBe(0);
  }, 60_000);

  it("takes nothing with a piece missing", async () => {
    await sendPart(0, film.subarray(0, 1000));
    expect((await sendFinish(2)).status).toBe(502);
    expect(up()).toEqual([]);
  }, 60_000);
});

describe("who may, and how much", () => {
  it("is only for people signed in, and only while videos can be checked", async () => {
    expect(await (await GET()).json()).toEqual({ on: true });
    world.user = null;
    expect((await sendPart(0, film)).status).toBe(401);
    expect((await sendFinish(1)).status).toBe(401);
    world.user = { id: ME };
    vi.stubEnv("OPENAI_API_KEY", "");
    expect(await (await GET()).json()).toEqual({ on: false });
    expect((await sendPart(0, film)).status).toBe(503);
    expect((await sendFinish(1)).status).toBe(503);
    expect(up()).toEqual([]);
  });

  it("is 64 MB at most, in pieces of 4", async () => {
    expect((await sendPart(0, Buffer.alloc(PART_BYTES))).status).toBe(200);
    expect((await sendPart(0, Buffer.alloc(PART_BYTES + 1))).status).toBe(413);
    expect((await sendPart(1, Buffer.alloc(0))).status).toBe(413);
    for (const n of [16, 99, -1, "x", "../1"]) expect((await sendPart(n, film)).status).toBe(400);
    for (const parts of [0, 17, 1.5, "2", null]) expect((await sendFinish(parts)).status).toBe(400);
    for (const id of ["..", "x", `${ID}/../y`]) expect((await sendPart(0, film, id)).status).toBe(400);
  });

  it("is twenty a day, and not many left half sent", async () => {
    const put = (key: string, hoursAgo: number) => world.files.set(key, { bytes: Buffer.from("x"), at: Date.now() - hoursAgo * 3600_000, type: "" });
    for (let i = 0; i < 20; i++) put(`videos/${ME}/${OTHER(i)}.mp4`, i < 19 ? 2 : 30);
    expect((await sendPart(0, film)).status).toBe(200);
    put(`videos/${ME}/${OTHER(50)}.mp4`, 1);
    expect((await sendPart(0, film)).status).toBe(429);
    world.files.clear();
    for (let i = 0; i < 5; i++) put(`videos-parts/${ME}/${OTHER(i)}/0`, 1);
    expect((await sendPart(0, film)).status).toBe(429);
  });
});

describe("watching one", () => {
  const at = async (user: string, file: string) => watch(new Request("https://site.example/"), { params: Promise.resolve({ user, file }) });
  it("leads to where it is kept", async () => {
    expect((await at(BARE(ME), `${BARE(ID)}.mp4`)).headers.get("location")).toBe(`https://watch.example/videos/${ME}/${ID}.mp4`);
    expect((await at(BARE(ME), `${BARE(ID)}.jpg`)).headers.get("location")).toBe(`https://watch.example/videos/${ME}/${ID}.jpg`);
    expect((await at(BARE(ME), BARE(ID))).headers.get("location")).toBe(`https://watch.example/videos/${ME}/${ID}.mp4`);
  });
  it("and nowhere else", async () => {
    for (const [user, file] of [[BARE(ME), `${BARE(ID)}.exe`], ["..", `${BARE(ID)}.mp4`], [BARE(ME), `${BARE(ID)}/../x.mp4`], [ME, `${ID}.mp4`]]) expect((await at(user, file)).status).toBe(404);
  });
});

describe("the daily tidy", () => {
  const put = (key: string, hoursAgo: number) => world.files.set(key, { bytes: Buffer.from("x"), at: Date.now() - hoursAgo * 3600_000, type: "" });
  const sweep = () => sweepVideos(createAdminClient(), readHlsEnv()!);
  beforeEach(() => {
    put(`videos/${ME}/${OTHER(1)}.mp4`, 48); put(`videos/${ME}/${OTHER(1)}.jpg`, 48); // in a post
    put(`videos/${ME}/${OTHER(2)}.mp4`, 48); put(`videos/${ME}/${OTHER(2)}.jpg`, 48); // its post has gone
    put(`videos/${ME}/${OTHER(3)}.mp4`, 1);                                           // being posted
    put(`videos-parts/${ME}/${OTHER(4)}/0`, 48);
    put(`videos-parts/${ME}/${OTHER(5)}/0`, 1);
    put("ef202fa5-9e28-44a1-b110-7b630c509b20/index.m3u8", 900);                      // a recording
    world.posts = [`Hello\n\nhttps://agorasphere.net/videos/${BARE(ME)}/${BARE(OTHER(1))}?s=720x1280`];
  });
  it("takes away videos no post has, and old pieces, and nothing else", async () => {
    expect(await sweep()).toEqual({ parts: 1, videos: 1 });
    expect(up()).toEqual([
      "ef202fa5-9e28-44a1-b110-7b630c509b20/index.m3u8",
      `videos-parts/${ME}/${OTHER(5)}/0`,
      `videos/${ME}/${OTHER(1)}.jpg`, `videos/${ME}/${OTHER(1)}.mp4`, `videos/${ME}/${OTHER(3)}.mp4`,
    ]);
  });
  it("takes no video away when the posts can't be looked up", async () => {
    world.postsDown = true;
    expect((await sweep()).videos).toBe(0);
    expect(world.files.has(`videos/${ME}/${OTHER(2)}.mp4`)).toBe(true);
  });
});
