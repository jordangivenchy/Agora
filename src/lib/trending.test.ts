import { describe, expect, it } from "vitest";
import { trendingOrder, trendingScore } from "./trending";

const now = Date.parse("2026-12-06T12:00:00Z");
const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();

describe("trendingOrder", () => {
  it("puts live rooms first by who is watching, then open rooms newest first, then recordings", () => {
    const rooms = [
      { id: "old-hit", status: "ended", created_at: daysAgo(40), ended_at: daysAgo(40), replay_views: 50 },
      { id: "open", status: "created", created_at: daysAgo(0.1) },
      { id: "live-small", status: "live", created_at: daysAgo(0.05), viewer_count: 3 },
      { id: "open-older", status: "created", created_at: daysAgo(0.5) },
      { id: "live-big", status: "live", created_at: daysAgo(0.2), viewer_count: 40 },
      { id: "fresh", status: "ended", created_at: daysAgo(1), ended_at: daysAgo(1), replay_views: 8 },
    ];
    expect(trendingOrder(rooms, now).map((r) => r.id)).toEqual(["live-big", "live-small", "open", "open-older", "fresh", "old-hit"]);
  });

  it("weighs views against age: a well-watched recent one beats a new one nobody watched", () => {
    const watched = { status: "ended", created_at: daysAgo(4), ended_at: daysAgo(4), replay_views: 20 };
    const unwatched = { status: "ended", created_at: daysAgo(0.2), ended_at: daysAgo(0.2), replay_views: 0 };
    expect(trendingScore(watched, now)).toBeGreaterThan(trendingScore(unwatched, now));
    expect(trendingOrder([unwatched, watched], now)[0]).toBe(watched);
  });
});
