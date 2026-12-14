import { describe, expect, it, vi } from "vitest";
import { attachKept, draftMissing, type FeedStory, type KeptDraft, type MotionDesk } from "./newsMotions";
import { storyKey, type DraftedMotion, type MotionStory } from "./motions";

const Q = (text: string): DraftedMotion => ({ shape: "policy", text });
const story = (headline: string, extra: Partial<FeedStory> = {}): FeedStory & { id: string } =>
  ({ id: headline, headline, url: `https://example.org/${encodeURIComponent(headline)}`, category: "politics", ...extra });

/* A desk in memory: what is kept, what was asked of the model, what was written. */
function desk(kept: Record<string, DraftedMotion[]>, answers: (DraftedMotion[] | null)[] = []) {
  const written: KeptDraft[] = [];
  const asked: string[][] = [];
  const d: MotionDesk = {
    read: vi.fn(async (keys: string[]) => new Map(Object.entries(kept).map(([h, m]) => [storyKey(h), m] as const).filter(([k]) => keys.includes(k)))),
    write: vi.fn(async (rows: KeptDraft[]) => { written.push(...rows); }),
    draft: vi.fn(async (stories: MotionStory[]) => { asked.push(stories.map((s) => s.headline)); return answers; }),
  };
  return { d, written, asked };
}

describe("the questions kept for a feed", () => {
  it("go on the stories they were drafted for, and nowhere else", async () => {
    const { d } = desk({ "Senate passes farm bill": [Q("Should the Senate pass the farm bill as written?")], "Actor dies at 91": [] });
    const got = await attachKept([story("Senate passes farm bill"), story("Actor dies at 91"), story("Storm closes ports")], d);
    expect(got.map((s) => s.motions)).toEqual([[Q("Should the Senate pass the farm bill as written?")], [], undefined]);
  });
  it("follow a story whose headline is reworded between refreshes", async () => {
    const { d } = desk({ "Senate passes the farm bill": [Q("Should the Senate pass the farm bill as written?")] });
    const [got] = await attachKept([story("Farm bill passes Senate")], d);
    expect(got.motions).toHaveLength(1);
  });
});

describe("drafting for a feed", () => {
  it("asks only about stories with nothing kept, and keeps what comes back", async () => {
    const a = story("Senate passes farm bill", { motions: [Q("Should the Senate pass the farm bill as written?")] });
    const b = story("Actor dies at 91", { motions: [] });
    const c = story("EU moves to fine carriers that overbook", { category: "business", summary: "A draft rule." });
    const { d, written, asked } = desk({}, [[Q("Should the EU fine carriers that overbook?")]]);
    const got = await draftMissing([a, b, c], d);
    expect(asked).toEqual([["EU moves to fine carriers that overbook"]]);
    expect(got?.map((s) => s.motions?.length)).toEqual([1, 0, 1]);
    expect(written).toEqual([{
      story_key: storyKey(c.headline),
      headline: c.headline,
      topic_key: "economics",
      source_url: c.url,
      motions: [Q("Should the EU fine carriers that overbook?")],
    }]);
  });
  it("keeps 'no side to take', but not a story the reply said nothing usable about", async () => {
    const stories = [story("Actor dies at 91"), story("Storm closes ports")];
    const { d, written } = desk({}, [[], null]);
    const got = await draftMissing(stories, d);
    expect(written.map((r) => [r.headline, r.motions])).toEqual([["Actor dies at 91", []]]);
    expect(got?.map((s) => s.motions)).toEqual([[], undefined]);
  });
  it("drafts for the top of the feed first and leaves the rest for next time", async () => {
    const stories = Array.from({ length: 5 }, (_, i) => story(`Story number ${i} about a different subject ${"x".repeat(i + 1)}`));
    const { d, asked } = desk({}, [[], []]);
    await draftMissing(stories, d, 2);
    expect(asked[0]).toEqual([stories[0].headline, stories[1].headline]);
  });
  it("does nothing, and writes nothing, when every story is drafted or nothing came back", async () => {
    const done = desk({});
    expect(await draftMissing([story("Actor dies at 91", { motions: [] })], done.d)).toBeNull();
    expect(done.d.draft).not.toHaveBeenCalled();
    const empty = desk({}, [null]);
    expect(await draftMissing([story("Storm closes ports")], empty.d)).toBeNull();
    expect(empty.d.write).not.toHaveBeenCalled();
  });
});
