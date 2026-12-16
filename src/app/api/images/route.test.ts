import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ME = "11111111-1111-4111-8111-111111111111";
const ROOM = "ef202fa5-9e28-44a1-b110-7b630c509b20";
const STORE = "https://db.example";
type Kept = { bucket: string; path: string; bytes: Buffer; opts: { contentType: string; upsert: boolean } };
const world = vi.hoisted(() => ({ user: null as { id: string } | null, kept: [] as unknown[], reports: [] as Record<string, unknown>[], scores: {} as Record<string, number>, down: false, asked: 0 }));
const kept = world.kept as Kept[];
const storage = { from: (bucket: string) => ({
  upload: async (path: string, bytes: Buffer, opts: Kept["opts"]) => { kept.push({ bucket, path, bytes, opts }); return { error: null }; },
  getPublicUrl: (path: string) => ({ data: { publicUrl: `https://db.example/storage/v1/object/public/${bucket}/${path}` } }),
}) };

/* The person's own client may not write to storage here: only the server's does. */
vi.mock("@/lib/supabase-server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: world.user } }) } }),
}));
vi.mock("@/lib/supabase-admin", () => ({
  hasAdminCredentials: () => true,
  createAdminClient: () => ({ storage, from: (table: string) => table === "users"
    ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { username: "sam" } }) }) }) }
    : { insert: async (row: Record<string, unknown>) => { world.reports.push(row); return { error: null }; } } }),
}));

import { POST } from "./route";
import { checked } from "@/lib/pictures/report";

const blue = (w = 60, h = 40) => sharp({ create: { width: w, height: h, channels: 3, background: "#2f7fe0" } });
const send = async (use: string, bytes: Buffer, room?: string) => {
  const res = await POST(new Request(`https://site.example/api/images?for=${use}${room ? `&room=${room}` : ""}`, { method: "POST", body: new Uint8Array(bytes) }));
  return { status: res.status, body: (await res.json()) as { url?: string; error?: string; refused?: boolean } };
};

beforeEach(() => {
  Object.assign(world, { user: { id: ME }, scores: {}, down: false, asked: 0 });
  kept.length = 0;
  world.reports.length = 0;
  vi.stubEnv("OPENAI_API_KEY", "test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", STORE);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", async () => {
    world.asked++;
    return world.down ? new Response("down", { status: 500 }) : new Response(JSON.stringify({ results: [{ category_scores: { sexual: 0, ...world.scores } }] }), { status: 200 });
  });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("adding a picture", () => {
  it("keeps one that passes, in its owner's own folder", async () => {
    const got = await send("post", await blue().jpeg().toBuffer());
    expect(got.status).toBe(200);
    expect(kept[0]).toMatchObject({ bucket: "post-images", opts: { contentType: "image/webp", upsert: false } });
    expect(kept[0].path.startsWith(`${ME}/`)).toBe(true);
    expect(got.body.url).toBe(`${STORE}/storage/v1/object/public/post-images/${kept[0].path}`);
    expect(world.reports).toEqual([]);
  });

  it("keeps nothing of one that doesn't, and says why", async () => {
    world.scores = { sexual: 0.97 };
    const got = await send("avatar", await blue().png().toBuffer());
    expect(got.status).toBe(422);
    expect(got.body).toMatchObject({ refused: true, error: expect.stringContaining("nudity") });
    expect(kept).toEqual([]);
  });

  it("lets nothing in while it can't be checked", async () => {
    world.down = true;
    expect((await send("post", await blue().png().toBuffer())).status).toBe(503);
    expect(kept).toEqual([]);
  });

  it("puts one it isn't sure of up, and in the moderators' queue", async () => {
    world.scores = { sexual: 0.45 };
    const got = await send("post", await blue().png().toBuffer());
    expect(got.status).toBe(200);
    expect(world.reports).toHaveLength(1);
    const report = world.reports[0] as { description: string; reporter_id: string; reported_user_id: string; reason: string };
    expect(report.reason).toBe("sexual_content");
    expect(checked(report)).toEqual({ what: "picture", url: got.body.url });
    expect(checked({ ...report, reporter_id: "somebody else" })).toBeNull();
    expect(checked({ ...report, description: "Picture check: https://elsewhere.example/x" })).toBeNull();
  });

  it("never shows moderators a picture from a message", async () => {
    world.scores = { sexual: 0.45 };
    expect((await send("message", await blue().png().toBuffer())).status).toBe(200);
    expect(world.reports).toEqual([]);
  });

  it("looks through a GIF, not only at its first frame, and leaves it moving", async () => {
    const frames = await Promise.all(["#000000", "#ff0000", "#00ff00", "#0000ff", "#ffffff", "#ffb700"].map((c) => sharp({ create: { width: 20, height: 20, channels: 3, background: c } }).png().toBuffer()));
    const gif = await sharp(frames, { join: { animated: true } }).gif().toBuffer();
    expect((await send("post", gif)).status).toBe(200);
    expect(world.asked).toBe(4);
    expect(kept[0].opts.contentType).toBe("image/gif");
    expect(kept[0].bytes.equals(gif)).toBe(true);
    await send("avatar", gif);
    expect(kept[1].opts.contentType).toBe("image/webp");
  });

  it("drops where a photo was taken", async () => {
    const photo = await blue().withExif({ IFD0: { Make: "Phone" }, IFD3: { GPSLatitude: "37/1 46/1 0/1" } }).webp().toBuffer();
    expect((await sharp(photo).metadata()).exif).toBeDefined();
    await send("post", photo);
    expect((await sharp(kept[0].bytes).metadata()).exif).toBeUndefined();
  });

  it("takes only pictures, from people who are signed in, of a size it can", async () => {
    expect((await send("post", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'><script/></svg>"))).status).toBe(415);
    expect((await send("post", Buffer.from("not a picture"))).status).toBe(415);
    expect((await send("post", Buffer.alloc(4 * 1024 * 1024 + 1))).status).toBe(413);
    expect((await send("elsewhere", await blue().png().toBuffer())).status).toBe(400);
    expect((await send("thumbnail", await blue().png().toBuffer(), "../x")).status).toBe(400);
    world.user = null;
    expect((await send("post", await blue().png().toBuffer())).status).toBe(401);
    expect(kept).toEqual([]);
    expect(world.asked).toBe(0);
  });

  it("puts each kind where the site looks for it", async () => {
    const png = await blue().png().toBuffer();
    expect((await send("banner", png)).body.url).toMatch(new RegExp(`/avatars/${ME}/banner\\.webp\\?v=\\d+$`));
    expect((await send("thumbnail", png, ROOM)).body.url).toBe(`${STORE}/storage/v1/object/public/thumbnails/${ME}/${ROOM}.webp`);
  });

  it("goes up unchecked while no key is set, as before", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    expect((await send("post", await blue().png().toBuffer())).status).toBe(200);
    expect(world.asked).toBe(0);
  });
});
