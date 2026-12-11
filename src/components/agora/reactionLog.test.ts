import { describe, expect, it } from "vitest";
import { LOG_HELD, LOG_PER_SECOND, ReactionLog, isSender } from "./reactionLog";

const ANA = "7b1f0c9e-2a44-4c1d-9a51-0d6f3e8b2c10";
const BEN = "guest-4f9a1c2e";

describe("ReactionLog", () => {
  it("keeps who sent which emoji and when", () => {
    const log = new ReactionLog();
    log.add(ANA, "🔥", 1, 10_100);
    log.add(BEN, "👏", 2, 10_400);
    expect(log.take()).toEqual([
      { id: ANA, e: "🔥", n: 1, t: 10_100 },
      { id: BEN, e: "👏", n: 2, t: 10_400 },
    ]);
  });

  it("makes one entry of one sender's taps on one emoji within a second", () => {
    const log = new ReactionLog();
    log.add(ANA, "🔥", 2, 10_100);
    log.add(ANA, "🔥", 3, 10_700);
    log.add(ANA, "😂", 1, 10_800);
    log.add(ANA, "🔥", 1, 11_050);
    expect(log.take().map((r) => [r.e, r.n, r.t])).toEqual([
      ["🔥", 5, 10_100],
      ["😂", 1, 10_800],
      ["🔥", 1, 11_050],
    ]);
  });

  it("never counts more taps in an entry than one packet carries", () => {
    const log = new ReactionLog();
    log.add(ANA, "🔥", 99, 10_000);
    log.add(ANA, "🔥", 99, 10_100);
    expect(log.take()[0].n).toBe(8);
  });

  it("notes only so many entries a second, and starts again the next", () => {
    const log = new ReactionLog();
    for (let i = 0; i < LOG_PER_SECOND + 30; i++) log.add(`guest-${String(i).padStart(4, "0")}`, "👍", 1, 20_000 + i);
    log.add(ANA, "👍", 1, 21_000);
    const rows = log.take();
    expect(rows).toHaveLength(LOG_PER_SECOND + 1);
    expect(rows[rows.length - 1].id).toBe(ANA);
  });

  it("drops the oldest once it holds too much", () => {
    const log = new ReactionLog();
    for (let i = 0; i < LOG_HELD + 5; i++) log.add(ANA, "👍", 1, i * 1000);
    const rows = log.take();
    expect(rows).toHaveLength(LOG_HELD);
    expect(rows[0].t).toBe(5000);
  });

  it("hands everything over once, and takes back a report that did not arrive", () => {
    const log = new ReactionLog();
    log.add(ANA, "🔥", 1, 10_000);
    const first = log.take();
    expect(log.take()).toEqual([]);
    log.add(BEN, "👏", 1, 12_000);
    log.restore(first);
    expect(log.take().map((r) => r.id)).toEqual([ANA, BEN]);
  });

  it("does not add to an entry it has already handed over", () => {
    const log = new ReactionLog();
    log.add(ANA, "🔥", 1, 10_000);
    const first = log.take();
    log.add(ANA, "🔥", 1, 10_200);
    expect(first[0].n).toBe(1);
    expect(log.take()).toHaveLength(1);
  });

  it("leaves out a sender the call could not name", () => {
    const log = new ReactionLog();
    log.add("name:someone", "🔥", 1, 10_000);
    log.add("", "🔥", 1, 10_000);
    expect(log.take()).toEqual([]);
    expect(isSender(ANA)).toBe(true);
    expect(isSender(BEN)).toBe(true);
    expect(isSender("a".repeat(65))).toBe(false);
    expect(isSender(7)).toBe(false);
  });
});
