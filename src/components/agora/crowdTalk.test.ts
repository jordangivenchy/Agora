import { describe, expect, it } from "vitest";
import {
  KINDS_PER_FLUSH,
  MAX_PER_PACKET,
  ReactionOutbox,
  SayBudget,
  SenderGate,
  VoiceBus,
  clipSay,
  edgeX,
  isEmoji,
  sayMs,
  shownFor,
  type VoiceEvent,
  onLayer,
} from "./crowdTalk";

describe("what may be drawn as an emoji", () => {
  it("takes the picker's six, and emoji built from several parts", () => {
    for (const e of ["👏", "❤️", "😂", "🔥", "👍", "🤯", "👍🏽", "👨‍👩‍👧", "🇵🇭"]) expect(isEmoji(e)).toBe(true);
  });
  it("refuses words, markup and anything long", () => {
    for (const e of ["LOL", "a", "<b>", "🔥x", "x🔥", "", " ", "1", "🔥".repeat(20), 7, null, undefined]) expect(isEmoji(e)).toBe(false);
  });
});

describe("taps on their way out", () => {
  it("sends a burst of one emoji as one packet", () => {
    const box = new ReactionOutbox();
    for (let i = 0; i < 5; i++) box.add("🔥");
    expect(box.flush()).toEqual([{ e: "🔥", n: 5 }]);
    expect(box.empty).toBe(true);
    expect(box.flush()).toEqual([]);
  });
  it("sends the most tapped kinds and no packet stands for too many", () => {
    const box = new ReactionOutbox();
    for (let i = 0; i < 30; i++) box.add("👏");
    for (let i = 0; i < 3; i++) box.add("😂");
    box.add("🔥");
    const out = box.flush();
    expect(out).toHaveLength(KINDS_PER_FLUSH);
    expect(out[0]).toEqual({ e: "👏", n: MAX_PER_PACKET });
    expect(out[1]).toEqual({ e: "😂", n: 3 });
  });
});

describe("how much one sender is heard", () => {
  it("lets an honest sender through and holds a flood to a few a second", () => {
    const gate = new SenderGate();
    let honest = 0;
    for (let t = 0; t < 10_000; t += 150) if (gate.allow("ana", t)) honest++;
    expect(honest).toBe(67); // every packet of ten seconds at one per 150 ms
    let flood = 0;
    for (let t = 0; t < 10_000; t += 5) if (gate.allow("mallory", t)) flood++;
    expect(flood).toBeGreaterThan(80);
    expect(flood).toBeLessThanOrEqual(12 + 80); // the burst, then eight a second
  });
  it("counts each sender on their own", () => {
    const gate = new SenderGate(1, 1);
    expect(gate.allow("a", 0)).toBe(true);
    expect(gate.allow("a", 1)).toBe(false);
    expect(gate.allow("b", 1)).toBe(true);
  });
});

describe("the bus", () => {
  it("hands each event to whoever is listening, until they stop", () => {
    const bus = new VoiceBus();
    const got: VoiceEvent[] = [];
    const off = bus.on((e) => got.push(e));
    bus.react("ana", "🔥", 3);
    bus.say("ben", "Ben", "hello", true);
    off();
    bus.react("ana", "🔥");
    expect(got).toEqual([
      { kind: "react", id: "ana", emoji: "🔥", n: 3 },
      { kind: "say", id: "ben", name: "Ben", text: "hello", own: true },
    ]);
  });
  it("never passes on a count it would not send", () => {
    const bus = new VoiceBus();
    const got: number[] = [];
    bus.on((e) => e.kind === "react" && got.push(e.n));
    for (const n of [0, -4, 2.7, 500, NaN]) bus.react("ana", "🔥", n);
    expect(got).toEqual([1, 1, 2, MAX_PER_PACKET, 1]);
  });
});

describe("how much is drawn", () => {
  it("draws up to three for a packet while there is room", () => {
    expect(shownFor(1, 0, 240)).toBe(1);
    expect(shownFor(8, 0, 240)).toBe(3);
  });
  it("thins as the screen fills and stops when it is full", () => {
    expect(shownFor(8, 150, 240)).toBe(2);
    expect(shownFor(8, 210, 240)).toBe(1);
    expect(shownFor(8, 240, 240)).toBe(0);
    expect(shownFor(8, 9999, 240)).toBe(0);
    expect(shownFor(8, 0, 0)).toBe(0);
  });
  it("keeps someone with no seat at one place along the bottom, inside the picture", () => {
    for (const id of ["ana", "guest-4f2a", "11111111-1111-4111-8111-111111111111"]) {
      expect(edgeX(id)).toBe(edgeX(id));
      expect(edgeX(id)).toBeGreaterThanOrEqual(0.08);
      expect(edgeX(id)).toBeLessThanOrEqual(0.92);
    }
    expect(edgeX("ana")).not.toBe(edgeX("ben"));
  });
});

describe("a chat line over its writer", () => {
  it("is one run of text", () => {
    expect(clipSay("  hello\n\n  there  ")).toBe("hello there");
  });
  it("is clipped at a word when it is long", () => {
    const long = "this is a long message that keeps going well past what fits over a small figure in a very large crowd of people";
    const clipped = clipSay(long);
    expect(clipped.length).toBeLessThanOrEqual(90);
    expect(clipped.endsWith("…")).toBe(true);
    expect(long.startsWith(clipped.slice(0, -1))).toBe(true);
    expect(clipSay("x".repeat(200)).length).toBe(90);
  });
  it("stays up long enough to read, and not for ever", () => {
    expect(sayMs("ok")).toBeLessThan(3000);
    expect(sayMs("x".repeat(60))).toBeGreaterThan(5000);
    expect(sayMs("x".repeat(500))).toBe(6500);
  });
  it("lets a few lines appear at once and then a steady few", () => {
    const budget = new SayBudget(1, 3);
    expect([0, 1, 2, 3].map((t) => budget.take(t))).toEqual([true, true, true, false]);
    expect(budget.take(1100)).toBe(true);
    expect(budget.take(1200)).toBe(false);
  });
});

describe("a place in the picture, on what is drawn over it", () => {
  const out = { x: 0, y: 0, figure: 0 };
  it("is the same place where the two are one box", () => {
    const box = { left: 0, top: 0, width: 1000, height: 600 };
    expect(onLayer({ x: 0.3, y: 0.5, size: 0.03 }, box, box, out)).toBe(true);
    expect(out).toEqual({ x: 300, y: 300, figure: 18 });
  });
  it("is measured on the picture, which may run past the layer (the scene behind a room's chat)", () => {
    const picture = { left: 0, top: 0, width: 1920, height: 1000 };
    const layer = { left: 0, top: 0, width: 1600, height: 1000 };
    /* The middle of the column beside the chat is 800 px in: 0.4167 of
       the picture. Taken as a share of the layer it was 667, four seats
       to the left. */
    expect(onLayer({ x: 800 / 1920, y: 0.5, size: 0.02 }, picture, layer, out)).toBe(true);
    expect(out.x).toBeCloseTo(800, 5);
    expect(out.figure).toBe(20);
    /* A seat behind the chat is not on the layer. */
    expect(onLayer({ x: 0.9, y: 0.5, size: 0.02 }, picture, layer, out)).toBe(false);
  });
  it("allows for a layer that starts somewhere else on the page", () => {
    const picture = { left: 100, top: 50, width: 400, height: 250 };
    const layer = { left: 120, top: 60, width: 300, height: 200 };
    expect(onLayer({ x: 0.5, y: 0.5, size: 0.1 }, picture, layer, out)).toBe(true);
    expect(out).toEqual({ x: 180, y: 115, figure: 25 });
  });
});
