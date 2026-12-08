/* What "Trending" puts first (Jordan, 2026-12-06): it used to be the
   twelve newest rooms. Now rooms live this minute lead, the most watched
   first; then rooms open to join, newest first; then past discussions by
   how watched they are for their age — a recording's views count less
   with every few days it has been up. Pure; the feed's Popular filter
   draws it (components/feed/TrendingDiscussions). */

export interface TrendingRoom {
  status: string;
  created_at: string;
  ended_at?: string | null;
  viewer_count?: number | null;
  replay_views?: number | null;
}

/** Days for a recording's views to count a third as much (they halve sooner, then slow). */
const FADE_DAYS = 3;

export function trendingScore(room: TrendingRoom, now = Date.now()): number {
  const ageDays = Math.max(0, (now - Date.parse(room.ended_at ?? room.created_at)) / 86_400_000);
  return ((room.replay_views ?? 0) + 1) / Math.pow(1 + ageDays / FADE_DAYS, 1.5);
}

export function trendingOrder<T extends TrendingRoom>(rooms: readonly T[], now = Date.now()): T[] {
  const rank = (s: string) => (s === "live" ? 0 : s === "created" ? 1 : 2);
  return [...rooms].sort((a, b) => {
    const byStatus = rank(a.status) - rank(b.status);
    if (byStatus) return byStatus;
    if (a.status === "live") return (b.viewer_count ?? 0) - (a.viewer_count ?? 0);
    if (a.status === "created") return Date.parse(b.created_at) - Date.parse(a.created_at);
    return trendingScore(b, now) - trendingScore(a, now) || Date.parse(b.ended_at ?? b.created_at) - Date.parse(a.ended_at ?? a.created_at);
  });
}
