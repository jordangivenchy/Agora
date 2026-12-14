import { describe, expect, it } from "vitest";
import { floorChanges, type Turn } from "@/lib/floor";
import { captionAt, captionsFor, captionsOf } from "./captions";
import { factAt, factCard, siteName } from "./factLine";
import { BIG_H, FRAME_H, FRAME_W, GAP, LINE_UNDER, MOST_TILES, SIDE, WORDS, WORDS_TOP, bowlHeight, planFaces, planTiles, rowsFor, topRow } from "./grid";
import { promote, seatingAt } from "./order";
import { sampleScript } from "./sample";
import { openingOrder, sampleNotes, sampleReactions, turnInClip } from "./script";

const turn = (id: string | null, from: number, to: number, text?: string): Turn => ({ id, from, to, text });

describe("the speakers' tiles", () => {
  it("one full, two side by side, four as two rows, nine as three", () => {
    expect(rowsFor(1)).toEqual([1]);
    expect(rowsFor(2)).toEqual([2]);
    expect(rowsFor(4)).toEqual([2, 2]);
    expect(rowsFor(6)).toEqual([3, 3]);
    expect(rowsFor(9)).toEqual([3, 3, 3]);
    expect(rowsFor(40)).toEqual([3, 3, 3]);
    expect(rowsFor(0)).toEqual([]);
  });

  it("fill the whole area below the amphitheater, whatever the count", () => {
    for (let n = 1; n <= 14; n++) {
      const plan = planTiles(n);
      const tiles = plan.tiles;
      expect(tiles.length, `${n} tiles`).toBe(Math.min(n, MOST_TILES));
      const top = Math.min(...tiles.map((t) => t.y));
      const bottom = Math.max(...tiles.map((t) => t.y + t.h));
      /* From just under the amphitheater to just above the frame's foot. */
      expect(top, `${n} top`).toBeCloseTo(plan.bowl.h + GAP, 5);
      expect(FRAME_H - bottom, `${n} foot`).toBeLessThanOrEqual(16.001);
      /* Every row runs margin to margin: no empty cell. */
      const rows = new Map<number, typeof tiles>();
      for (const t of tiles) rows.set(Math.round(t.y), [...(rows.get(Math.round(t.y)) ?? []), t]);
      for (const row of rows.values()) {
        expect(Math.min(...row.map((t) => t.x)), `${n} left`).toBeCloseTo(SIDE, 5);
        expect(Math.max(...row.map((t) => t.x + t.w)), `${n} right`).toBeCloseTo(FRAME_W - SIDE, 5);
      }
      /* And no two tiles overlap. */
      for (let a = 0; a < tiles.length; a++) {
        for (let b = a + 1; b < tiles.length; b++) {
          const apart = tiles[a].x + tiles[a].w <= tiles[b].x + 0.001 || tiles[b].x + tiles[b].w <= tiles[a].x + 0.001 || tiles[a].y + tiles[a].h <= tiles[b].y + 0.001 || tiles[b].y + tiles[b].h <= tiles[a].y + 0.001;
          expect(apart, `${n}: tiles ${a} and ${b}`).toBe(true);
        }
      }
    }
  });

  it("with a grid, the amphitheater has about 37% of the height", () => {
    for (const n of [1, 2, 4, 9, 12]) expect(bowlHeight(n) / FRAME_H).toBeCloseTo(0.37, 2);
  });

  it("three people: one big tile no taller than a third, two small above it, the rest to the amphitheater", () => {
    const plan = planTiles(3);
    const [big, left, right] = plan.tiles;
    expect(big.h).toBe(BIG_H);
    expect(big.h).toBeLessThanOrEqual(FRAME_H / 3);
    expect(big.w).toBe(FRAME_W - SIDE * 2);
    expect(left.y).toBe(right.y);
    expect(left.y + left.h).toBeLessThan(big.y);
    expect(left.h).toBeLessThan(big.h);
    expect(plan.bowl.h).toBeGreaterThan(bowlHeight(4));
    expect(topRow(3)).toBe(1);
  });

  it("past nine, the last tile counts the rest", () => {
    expect(planTiles(9).more).toBeNull();
    expect(planTiles(10).more).toEqual({ index: 8, count: 2 });
    expect(planTiles(13).more).toEqual({ index: 8, count: 5 });
  });
});

/* A person is their profile picture in a circle, and the words being
   said run over the bottom of the frame. */
describe("a face in its window", () => {
  const COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 13];

  it("is never under the words being said, whatever the count", () => {
    expect(WORDS_TOP).toBeLessThan(FRAME_H - WORDS.foot - WORDS.lines * WORDS.type * WORDS.line);
    for (const n of COUNTS) {
      const { tiles } = planTiles(n);
      planFaces(tiles).forEach((face, i) => {
        const box = tiles[i];
        const middle = box.y + face.room / 2;
        expect(middle + face.size / 2, `${n} people, window ${i}`).toBeLessThanOrEqual(WORDS_TOP);
        expect(middle - face.size / 2, `${n} people, window ${i}`).toBeGreaterThanOrEqual(box.y);
        expect(face.size, `${n} people, window ${i}`).toBeLessThanOrEqual(box.w);
      });
    }
  });

  it("is one size across windows of one width, so the row the words cross has people as large as the row above", () => {
    for (const n of [2, 4, 6]) {
      const sizes = new Set(planFaces(planTiles(n).tiles).filter((f) => !f.line).map((f) => f.size));
      expect(sizes.size, `${n} people`).toBe(1);
    }
  });

  it("is large enough to know someone by: a sixth of a phone's width with two across, an eighth with three", () => {
    for (const n of [2, 4]) for (const f of planFaces(planTiles(n).tiles)) expect(f.size).toBeGreaterThanOrEqual(FRAME_W / 6);
    for (const n of [6, 9]) for (const f of planFaces(planTiles(n).tiles).filter((face) => !face.line)) expect(f.size).toBeGreaterThanOrEqual(FRAME_W / 8);
  });

  it("with three rows, the bottom one is a small face with the name beside it; no other window is", () => {
    for (const n of COUNTS) {
      const { tiles } = planTiles(n);
      const rows = rowsFor(n);
      const lastRowFrom = n === 3 ? Infinity : tiles.length - rows[rows.length - 1];
      planFaces(tiles).forEach((face, i) => {
        const wanted = n !== 3 && rows.length === 3 && i >= lastRowFrom;
        expect(face.line, `${n} people, window ${i}`).toBe(wanted);
        if (face.line) {
          expect(face.room).toBeLessThan(LINE_UNDER);
          expect(face.size).toBeGreaterThanOrEqual(56);
          expect(face.size).toBeLessThan(face.room);
        }
      });
    }
  });
});

describe("who sits in which tile", () => {
  const people = ["a", "b", "c", "d", "e", "f", "g", "h", "i"];

  it("someone in the top row stays where they are", () => {
    expect(promote(people, "b", 3, new Map())).toEqual(people);
  });

  it("someone from lower down takes the place of the top row's quietest, who drops to the head of the rows below", () => {
    const lastSpoke = new Map([
      ["a", 10],
      ["b", 2],
      ["c", 7],
    ]);
    expect(promote(people, "g", 3, lastSpoke)).toEqual(["a", "g", "c", "b", "d", "e", "f", "h", "i"]);
  });

  it("two people trading turns do not shuffle the top row", () => {
    const changes = floorChanges([
      turn("a", 0, 3, "First point of the night."),
      turn("b", 3, 6, "I do not agree with that."),
      turn("a", 6, 9, "Then say why you do not."),
      turn("b", 9, 12, "Because of the cost of it."),
    ]);
    const orders = changes.map((c) => seatingAt(people, changes, c.at, 3).order.join(""));
    expect(new Set(orders).size).toBe(1);
  });

  it("the bottom row holds whoever has been quiet longest", () => {
    const changes = [
      { at: 1, id: "h" },
      { at: 5, id: "i" },
      { at: 9, id: "g" },
    ];
    const { order } = seatingAt(people, changes, 20, 3);
    expect(order.slice(0, 3).sort()).toEqual(["g", "h", "i"]);
    /* The three who were moved out head the rows below, and those who
       have said nothing are after them. */
    expect(order.slice(3, 6).sort()).toEqual(["a", "b", "c"]);
    expect(order.slice(6)).toEqual(["d", "e", "f"]);
  });

  it("whoever starts talking from the '+N' tile swaps into the grid", () => {
    const many = [...people, "j", "k", "l"];
    const { order } = seatingAt(many, [{ at: 4, id: "l" }], 5, 3);
    expect(order.indexOf("l")).toBeLessThan(3);
    expect(order).toHaveLength(many.length);
    expect(new Set(order).size).toBe(many.length);
  });

  it("with three, the talker takes the big tile", () => {
    const { order } = seatingAt(["a", "b", "c"], [{ at: 2, id: "c" }], 3, topRow(3));
    expect(order[0]).toBe("c");
  });

  it("the frame opens on whoever speaks first in the clip", () => {
    const speakers = ["a", "b", "c"].map((id) => ({ id, name: id, avatar: null, side: null }));
    expect(openingOrder(speakers, [turn("c", 1, 3, "Me first."), turn("a", 4, 6, "Then me.")])).toEqual(["c", "a", "b"]);
  });
});

describe("captions", () => {
  it("a few words at a time, each with its moment, in order", () => {
    const line = turn("a", 10, 20, "Germany charges fees for some degrees, and living costs are not covered. So the question is who pays, not whether it is free.");
    const captions = captionsOf(line);
    expect(captions.length).toBeGreaterThan(2);
    let last = 10;
    for (const c of captions) {
      expect(c.words.length).toBeLessThanOrEqual(10);
      expect(c.words.map((w) => w.text).join(" ").length).toBeLessThanOrEqual(64);
      expect(c.from).toBeGreaterThanOrEqual(last - 1e-9);
      for (const w of c.words) {
        expect(w.at).toBeGreaterThanOrEqual(last - 1e-9);
        last = w.at;
      }
      expect(c.to).toBeGreaterThan(c.from);
    }
    expect(captions[captions.length - 1].to).toBe(20);
    /* Every word, once. */
    expect(captions.flatMap((c) => c.words.map((w) => w.text)).join(" ")).toBe(line.text);
  });

  it("the word being said is the one lit", () => {
    const captions = captionsFor([turn("a", 0, 4, "One two three four")]);
    expect(captions).toHaveLength(1);
    const words = captions[0].words;
    expect(captionAt(captions, words[0].at + 0.01)?.lit).toBe(0);
    expect(captionAt(captions, words[2].at + 0.01)?.lit).toBe(2);
    expect(captionAt(captions, 3.99)?.lit).toBe(3);
  });

  it("nothing before the first word, and gone shortly after the last", () => {
    const captions = captionsFor([turn("a", 2, 4, "Only this."), turn("b", 20, 22, "And later this.")]);
    expect(captionAt(captions, 1)).toBeNull();
    expect(captionAt(captions, 4.3)?.caption.words[0].text).toBe("Only");
    expect(captionAt(captions, 6)).toBeNull();
    expect(captionAt(captions, 21)?.caption.words[0].text).toBe("And");
  });

  it("a bracketed sound is not a caption", () => {
    expect(captionsFor([turn("a", 0, 2, "[laughs]"), turn("b", 2, 4, "Fair enough.")])).toHaveLength(1);
  });
});

describe("the fact-check card", () => {
  const source = (url: string) => ({ title: "A page", url });

  it("names a site as people know it", () => {
    expect(siteName("https://en.wikipedia.org/wiki/Tuition")).toBe("Wikipedia");
    expect(siteName("https://www.oecd.org/education/")).toBe("OECD");
    expect(siteName("https://www.bbc.co.uk/news/1")).toBe("BBC");
    expect(siteName("https://data.example.com/x")).toBe("Example");
    expect(siteName("not an address")).toBe("");
  });

  it("names the first two places and counts the rest", () => {
    const card = factCard(
      {
        verdict: "misleading",
        quote: "Most countries have free college",
        claim: "Most countries offer free college.",
        offset_seconds: 30,
        end_seconds: 33,
        sources: [source("https://en.wikipedia.org/wiki/A"), source("https://www.oecd.org/b"), source("https://en.wikipedia.org/wiki/C"), source("https://ourworldindata.org/d"), source("https://www.bbc.com/e")],
      },
      12
    );
    expect(card.label).toBe("Misleading");
    expect(card.sources).toBe("Wikipedia, OECD");
    expect(card.more).toBe(3);
    expect(card.quote).toBe("Most countries have free college");
    expect(card.at).toBe(12);
    expect(card.until - card.at).toBeGreaterThanOrEqual(5);
    expect(card.until - card.at).toBeLessThanOrEqual(8);
  });

  it("is up for a few seconds, the latest one winning", () => {
    const check = { verdict: "true" as const, quote: "q", claim: "c", offset_seconds: 0, end_seconds: 2, sources: [] };
    const cards = [factCard(check, 5), factCard(check, 8)];
    expect(factAt(cards, 4)).toBeNull();
    expect(factAt(cards, 6)).toBe(cards[0]);
    expect(factAt(cards, 9)).toBe(cards[1]);
    expect(factAt(cards, 40)).toBeNull();
  });
});

describe("what the crowd adds", () => {
  it("a few chat lines, not the feed", () => {
    const notes = Array.from({ length: 40 }, (_, i) => ({ id: `u${i}`, at: i * 300, text: i === 0 ? "x".repeat(200) : `line ${i}` }));
    const shown = sampleNotes(notes);
    expect(shown.length).toBeLessThan(8);
    for (let i = 1; i < shown.length; i++) expect(shown[i].at - shown[i - 1].at).toBeGreaterThanOrEqual(2200);
    expect(shown.every((n) => n.text.length <= 70)).toBe(true);
  });

  it("emoji spaced out, a burst counted as a couple", () => {
    const shown = sampleReactions(Array.from({ length: 30 }, (_, i) => ({ id: "u", at: i * 100, e: "🔥", n: 9 })));
    expect(shown.length).toBeLessThanOrEqual(5);
    expect(shown.every((r) => r.n <= 2)).toBe(true);
  });
});

describe("a transcript's line on the clip's clock", () => {
  const toClip = (s: number) => s - 100;

  it("ends where it was saved to end, or where the next begins", () => {
    expect(turnInClip({ offset_seconds: 105, end_seconds: 109, text: "A whole sentence.", user_id: "a" }, undefined, toClip, 30)).toEqual({ id: "a", from: 5, to: 9, text: "A whole sentence." });
    expect(turnInClip({ offset_seconds: 105, end_seconds: 140, text: "A whole sentence.", user_id: "a" }, { offset_seconds: 108 }, toClip, 30)?.to).toBe(8);
  });

  it("with no end saved, lasts as long as its words would", () => {
    const t = turnInClip({ offset_seconds: 105, text: "one two three four five six seven eight nine ten eleven twelve thirteen", user_id: "a" }, undefined, toClip, 30);
    expect(t!.to - t!.from).toBeCloseTo(5, 1);
  });

  it("is left out when it falls outside the clip", () => {
    expect(turnInClip({ offset_seconds: 50, end_seconds: 60, text: "Before.", user_id: "a" }, undefined, toClip, 30)).toBeNull();
    expect(turnInClip({ offset_seconds: 140, end_seconds: 150, text: "After.", user_id: "a" }, undefined, toClip, 30)).toBeNull();
    expect(turnInClip({ offset_seconds: 110, end_seconds: 112, text: "  ", user_id: "a" }, undefined, toClip, 30)).toBeNull();
  });
});

describe("the sample clip", () => {
  it("has as many people on stage and in the seats as asked for, and something to show", () => {
    const script = sampleScript(12, 80, 30);
    expect(script.speakers).toHaveLength(12);
    expect(script.audience).toHaveLength(80);
    expect(script.video).toBeNull();
    expect(script.turns.length).toBeGreaterThan(4);
    expect(script.cards.length).toBeGreaterThan(0);
    expect(script.cards[0].sources).toBe("Wikipedia, OECD");
    expect(script.cards[0].more).toBe(3);
  });
});
