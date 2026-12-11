import { describe, expect, it } from "vitest";
import { UPDATES, dayLabel, latestUpdate, pathStops, shippedUpdates, upcomingUpdates, type Update } from "./updates";

const shipped = (id: string, date: string, milestone = false): Update => ({ id, state: "shipped", date, title: id, text: id, milestone });
const next = (id: string, milestone = true): Update => ({ id, state: "next", title: id, text: id, milestone });

describe("the list of updates", () => {
  it("gives every entry its own id, a title and a sentence", () => {
    expect(new Set(UPDATES.map((u) => u.id)).size).toBe(UPDATES.length);
    for (const u of UPDATES) {
      expect(u.title.trim().length).toBeGreaterThan(0);
      expect(u.text.trim().length).toBeGreaterThan(0);
    }
  });

  it("dates everything that has gone live with a real day", () => {
    for (const u of shippedUpdates()) {
      expect(u.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(`${u.date}T00:00:00Z`))).toBe(false);
    }
  });

  it("never calls a recording a replay or a vod", () => {
    for (const u of UPDATES) expect(`${u.title} ${u.text}`).not.toMatch(/\breplays?\b|\bvods?\b/i);
  });

  it("has something on the carousel's path", () => {
    expect(pathStops().length).toBeGreaterThan(0);
    expect(latestUpdate()).not.toBeNull();
  });
});

describe("shippedUpdates and upcomingUpdates", () => {
  const list = [next("soon"), shipped("b", "2026-12-08"), shipped("c", "2026-12-10"), shipped("a", "2026-12-06")];

  it("puts what went live newest first, whatever order it was written in", () => {
    expect(shippedUpdates(list).map((u) => u.id)).toEqual(["c", "b", "a"]);
  });

  it("keeps same-day entries in the order written", () => {
    const sameDay = [shipped("first", "2026-12-10"), shipped("second", "2026-12-10")];
    expect(shippedUpdates(sameDay).map((u) => u.id)).toEqual(["first", "second"]);
  });

  it("keeps what is on the way apart", () => {
    expect(upcomingUpdates(list).map((u) => u.id)).toEqual(["soon"]);
  });
});

describe("pathStops", () => {
  const list = [
    next("soon"), next("later"),
    shipped("e", "2026-12-10", true), shipped("small", "2026-12-10"),
    shipped("d", "2026-12-09", true), shipped("c", "2026-12-08", true),
    shipped("b", "2026-12-07", true), shipped("a", "2026-12-06", true),
  ];

  it("walks the last milestones oldest first, then the next thing on the way", () => {
    expect(pathStops(list).map((u) => u.id)).toEqual(["b", "c", "d", "e", "soon"]);
  });

  it("leaves out what is not a milestone", () => {
    expect(pathStops(list).some((u) => u.id === "small")).toBe(false);
    expect(pathStops([next("quiet", false), shipped("x", "2026-12-01", true)]).map((u) => u.id)).toEqual(["x"]);
  });

  it("stands on the newest milestone", () => {
    expect(latestUpdate(list)?.id).toBe("e");
  });

  it("falls back to the newest entry when nothing is a milestone, and to nothing when nothing has shipped", () => {
    expect(latestUpdate([shipped("only", "2026-12-01")])?.id).toBe("only");
    expect(latestUpdate([next("soon")])).toBeNull();
    expect(pathStops([])).toEqual([]);
  });
});

describe("dayLabel", () => {
  it("writes the day short and in full", () => {
    expect(dayLabel("2026-12-10")).toBe("Dec 10");
    expect(dayLabel("2026-12-10", true)).toBe("December 10, 2026");
    expect(dayLabel("2027-01-05")).toBe("Jan 5");
  });

  it("hands back what it cannot read", () => {
    expect(dayLabel("soon")).toBe("soon");
    expect(dayLabel("2026-13-01")).toBe("2026-13-01");
  });
});
