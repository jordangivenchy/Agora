import { describe, expect, it } from "vitest";
import { layoutFeed } from "./feedLayout";

const v = (n: number) => `v${n}`;
const p = (n: number) => `p${n}`;
const shape = (stream: string[]) =>
  layoutFeed(stream, (x) => x.startsWith("v"), (x) => x).map((b) => (b.kind === "row" ? `[${b.items.join(" ")}]` : b.item));

describe("layoutFeed", () => {
  it("takes turns: a row of three videos, then four posts, starting with whichever ranks first", () => {
    expect(shape([v(1), p(1), v(2), p(2), v(3), p(3), p(4), p(5), v(4)])).toEqual(["[v1 v2 v3]", "p1", "p2", "p3", "p4", "[v4]", "p5"]);
    expect(shape([p(1), v(1), v(2), v(3), p(2)])).toEqual(["p1", "p2", "[v1 v2 v3]"]);
  });

  it("stacks rows into a gallery when there are only videos, and leaves posts as a timeline when there are none", () => {
    expect(shape([1, 2, 3, 4, 5, 6, 7].map(v))).toEqual(["[v1 v2 v3]", "[v4 v5 v6]", "[v7]"]);
    expect(shape([1, 2, 3].map(p))).toEqual(["p1", "p2", "p3"]);
    expect(shape([])).toEqual([]);
  });

  it("keeps every item, once, with a key for each block", () => {
    const stream = [v(1), v(2), p(1), v(3), v(4), p(2), p(3), p(4), p(5), p(6), v(5)];
    const blocks = layoutFeed(stream, (x) => x.startsWith("v"), (x) => x);
    const all = blocks.flatMap((b) => (b.kind === "row" ? b.items : [b.item]));
    expect([...all].sort()).toEqual([...stream].sort());
    expect(new Set(blocks.map((b) => b.key)).size).toBe(blocks.length);
  });
});
