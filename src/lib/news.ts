/** True when a real news provider is configured (NewsData, GNews, or Particle) —
    surfaced by /api/health. Without one, /api/news serves a sample feed
    that consumers refuse to render. */
export function newsConfigured(): boolean {
  return Boolean(process.env.NEWSDATA_API_KEY || process.env.GNEWS_API_KEY || process.env.PARTICLE_API_KEY);
}

/* NewsData categories → our topic keys (world desk → Foreign Policy). */
export function topicFor(category: string | null | undefined): string {
  switch (category) {
    case "politics": return "politics-law";
    case "business": return "economics";
    case "science":
    case "technology": return "science-tech";
    case "sports": return "sports";
    case "entertainment": return "culture";
    default: return "foreign-policy";
  }
}

/** The provider the feed asks first: the first key that is set. */
export function newsProvider(): "newsdata.io" | "gnews.io" | "particle.news" | null {
  if (process.env.NEWSDATA_API_KEY) return "newsdata.io";
  if (process.env.GNEWS_API_KEY) return "gnews.io";
  if (process.env.PARTICLE_API_KEY) return "particle.news";
  return null;
}

/* What the news page is actually being given, for /api/health. A key
   being set says nothing about the feed: on 2026-12-14 the key was set
   and the newest story was from the day before, the rest three days
   old. `sample` true means the page shows nothing at all. */
export interface FeedState {
  sample: boolean;
  stories: number;
  /** Stories that carry questions to take a side on. */
  withQuestions: number;
  /** When the feed was last fetched from the provider. */
  fetchedAt: string | null;
  /** When the newest story in it was published. */
  newestStoryAt: string | null;
}

export function feedState(body: unknown, fetchedAt: string | null): FeedState | null {
  const b = body as { sample?: unknown; stories?: unknown } | null;
  if (!b || !Array.isArray(b.stories)) return null;
  const stories = b.stories as { publishedAt?: unknown; motions?: unknown }[];
  let newest = NaN;
  for (const s of stories) {
    const t = typeof s?.publishedAt === "string" ? Date.parse(s.publishedAt) : NaN;
    if (Number.isFinite(t) && !(t <= newest)) newest = t;
  }
  return {
    sample: b.sample === true,
    stories: stories.length,
    withQuestions: stories.filter((s) => Array.isArray(s?.motions) && s.motions.length > 0).length,
    fetchedAt,
    newestStoryAt: Number.isFinite(newest) ? new Date(newest).toISOString() : null,
  };
}
