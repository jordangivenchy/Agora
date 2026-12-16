import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { leftLabel, moreVideos, pickPlaying, videoPosts, withVideos, type ReelPost } from "./clipReel";

const CLIP = "dced1f3d-6d6e-4774-92be-744c4b761a70";
const ROOM = "ef202fa5-9e28-44a1-b110-7b630c509b20";
const BUCKET = "https://files.example";
const LINK = `https://agorasphere.net/clips/${CLIP}`;
const post = (id: string, body: string | null, extra: Partial<ReelPost> = {}) => ({ id, title: id, body, is_repost: false, ...extra }) as ReelPost;
const room = (extra: object = {}) => ({ id: ROOM, motion: "Thomaism", recording_url: `${BUCKET}/${ROOM}/index.m3u8`, recording_visibility: "posted", ...extra });

/** A database whose feed answers with these pages in turn, and whose one clip is this. */
function database(pages: object[][], clipRoom: object | null = room()) {
  const rpc = vi.fn(async () => ({ data: pages.shift() ?? [], error: null }));
  const from = () => ({ select: () => ({ in: async () => ({ data: [{ id: CLIP, room: clipRoom }] }) }) });
  return { client: { rpc, from } as unknown as SupabaseClient, rpc };
}
const item = (p: ReelPost, created_at: string, kind = "post") => ({ kind, created_at, payload: p });

describe("which clip plays", () => {
  it("is the one nearest the middle, of those mostly in view", () => {
    expect(pickPlaying([{ top: 100, height: 500 }, { top: 700, height: 500 }], 900)).toBe(0);
    expect(pickPlaying([{ top: -450, height: 500 }, { top: 150, height: 500 }], 900)).toBe(1);
    expect(pickPlaying([{ top: -20, height: 400 }, { top: 420, height: 400 }], 900)).toBe(1);
  });
  it("is none when none is mostly in view", () => {
    expect(pickPlaying([], 900)).toBe(-1);
    expect(pickPlaying([{ top: 700, height: 500 }], 900)).toBe(-1);
    expect(pickPlaying([{ top: 0, height: 0 }], 900)).toBe(-1);
  });
  it("can be one taller than the screen", () => {
    expect(pickPlaying([{ top: -50, height: 1200 }], 600)).toBe(0);
  });
});

describe("what the reel shows", () => {
  it("is the posts with an upright clip of their own, once each", () => {
    const posts = [post("a", `${LINK}?vertical=1`), post("b", LINK), post("c", "words"), post("d", `${LINK}?vertical=1`, { is_repost: true }), post("a", `${LINK}?vertical=1`), post("e", `${LINK}?vertical=1`)];
    expect(videoPosts(posts).map((p) => p.id)).toEqual(["a", "e"]);
    expect(videoPosts(posts, new Set(["a"])).map((p) => p.id)).toEqual(["e"]);
  });

  it("leaves out a clip whose recording is gone or kept private", async () => {
    const posts = [post("a", `${LINK}?vertical=1`)];
    expect((await withVideos(database([]).client, posts))[0].src).toBe(`${BUCKET}/${ROOM}/clips/${CLIP}.mp4`);
    for (const gone of [null, room({ recording_url: null }), room({ recording_visibility: "private" })]) {
      expect(await withVideos(database([], gone).client, posts)).toEqual([]);
    }
  });

  it("has the videos people upload in it too, with no clip looked up for them", async () => {
    const own = "https://agorasphere.net/videos/bbbbbbbbccccddddeeeeffffffffffff/kkkkkkkkllllmmmmnnnnoooooooooooo?s=1280x720";
    const posts = videoPosts([post("v", `Words\n\n${own}`), post("r", own, { is_repost: true }), post("a", `${LINK}?vertical=1`)]);
    expect(posts.map((p) => p.id)).toEqual(["v", "a"]);
    const items = await withVideos(database([]).client, posts);
    expect(items[0]).toMatchObject({ clip: null, width: 1280, height: 720, src: "/videos/bbbbbbbbccccddddeeeeffffffffffff/kkkkkkkkllllmmmmnnnnoooooooooooo.mp4" });
    expect(items[1]).toMatchObject({ clip: { id: CLIP, room: { id: ROOM } }, width: 9, height: 16 });
    const noClips = { from: () => { throw new Error("asked"); } } as unknown as SupabaseClient;
    expect(await withVideos(noClips, [posts[0]])).toHaveLength(1);
  });

  it("reads on through the feed until it ends", async () => {
    const full = Array.from({ length: 100 }, (_, i) => item(post(`t${i}`, "words"), `2026-12-14T00:00:${String(i % 60).padStart(2, "0")}Z`));
    const db = database([full, [item(post("z", `${LINK}?vertical=1`), "2026-12-13T00:00:00Z")]]);
    const first = await moreVideos(db.client, true, null, new Set());
    expect(first).toEqual({ items: [], next: "2026-12-14T00:00:00Z" });
    const second = await moreVideos(db.client, true, first.next, new Set());
    expect(second.items.map((i) => i.post.id)).toEqual(["z"]);
    expect(second.next).toBeNull();
    expect(db.rpc.mock.calls.map((c) => (c as unknown as [string, { p_filter: string; p_before: string | null }])[1])).toMatchObject([{ p_filter: "all", p_before: null }, { p_filter: "all", p_before: "2026-12-14T00:00:00Z" }]);
  });

  it("is what is popular for somebody signed out", async () => {
    const db = database([[]]);
    await moreVideos(db.client, false, null, new Set());
    expect(db.rpc).toHaveBeenCalledWith("get_home_feed", expect.objectContaining({ p_filter: "popular" }));
  });
});

it("counts down the time left", () => {
  expect(leftLabel(22.5, 0)).toBe("0:23");
  expect(leftLabel(75, 10)).toBe("1:05");
  expect(leftLabel(NaN, 0)).toBe("0:00");
  expect(leftLabel(8, 9)).toBe("0:00");
});
