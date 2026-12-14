/* GET /api/news — headline feed for the homepage hero + ticker.
 *
 * Providers, first configured wins (all env-gated, same pattern as
 * Resend/HLS — see /api/health `news`):
 *
 *   NEWSDATA_API_KEY   — newsdata.io. Free tier: 200 credits/day, top-tier
 *                        outlets via prioritydomain=top, debate-relevant
 *                        categories, ~12h publication delay (free-plan
 *                        limitation; paid plans are real-time).
 *   GNEWS_API_KEY      — gnews.io (commercial plan; cheapest licensed
 *                        source with real outlet coverage). Top headlines,
 *                        one outlet per story.
 *   PARTICLE_API_KEY   — particle.news (partner-gated). Stories are
 *                        multi-publisher clusters, the ideal shape.
 *   PARTICLE_API_URL   — stories endpoint (defaults to their v1 feed)
 *
 * Evaluated and rejected: Google News RSS (license forbids non-personal
 * use) and GDELT (429s after a handful of requests — unusable from shared
 * cloud egress).
 *
 * With no provider configured (or on upstream failure) the route returns
 * the static SAMPLE feed flagged `sample: true`. CONSUMERS MUST NOT RENDER
 * SAMPLE STORIES — they're invented headlines wearing real outlets' names,
 * kept only so the payload shape stays exercised. The response shape is
 * ours — swap-proof against upstream field churn:
 *
 *   { sample: boolean, stories: [{ id, headline, url, publishedAt,
 *       sources: [{ name, domain }], imageUrl, summary, category, major,
 *       motions?: [{ shape, text }] }] }
 *
 * `motions` are the questions to take a side on, drafted once per story
 * (lib/newsMotions): absent until a draft is kept, empty for a story
 * with no side to take.
 *
 * Stories come back RANKED (see lib/newsRank): near-duplicate headlines
 * from different outlets are clustered into one story carrying every
 * outlet, then scored by coverage + hard-news vocabulary + recency. The
 * top three with a picture are flagged `major` — the hero carousel shows
 * those, the ticker shows the rest, no overlap.
 */

/* The provider is asked afresh every time (cache: "no-store"). These
   requests used to go through Next's data cache as well (revalidate, an
   hour), which answers with the copy it holds and fetches a new one
   behind the answer: every refresh here was handed the provider's
   reply to the refresh before it. On a site visited a few times a day
   that is a day or more behind, and each request set aged on its own:
   the feed of 2026-12-14 04:04 UTC had nothing newer than 2026-12-11
   17:56 from the US desks beside stories of 2026-12-13 from the world
   desks, though both are asked for in the same breath. The copy kept
   below (memory, then the shared row, one refresh an hour across every
   instance) is the only cache the feed needs. */
import { rankStories, toUtcIso } from "@/lib/newsRank";
import { preferLargerImages, upgradeImage } from "@/lib/newsImages";
import { after } from "next/server";
import { attachKept, canDraft, draftMissing, motionDesk } from "@/lib/newsMotions";
import type { DraftedMotion } from "@/lib/motions";
import { createAdminClient, hasAdminCredentials } from "@/lib/supabase-admin";
import { promises as fs } from "fs";
import os from "os";
import path from "path";

/* An hour: two newsdata request sets × two pages = 4 credits a refresh,
   24 refreshes a day = 96 of the free tier's 200 — and one refresh per
   interval across every server instance (the shared copy below), with
   headroom for local runs against the same key. */
const TTL_MS = 60 * 60_000;

/* The refresh runs behind the response: four provider requests, the
   picture checks, then one drafting request of up to 45 s. */
export const maxDuration = 120;

/* The feed is answered from what we have and refreshed behind the
   response once it is older than the TTL, so a cold cache costs one
   background fetch, never a five-second page. Every instance keeps a
   copy in memory; the copy they all share is a row in the database
   (news_cache, migration 20260899), read when the memory copy is stale
   and written by whichever instance wins the claim to refresh — so a
   fresh instance starts from the last feed and several at once refresh
   once. Without the service role (a local run) the shared copy is a
   file in the temp directory instead. A refresh that only yields the
   sample keeps the last real feed. */
const ROW = "feed";
const CACHE_FILE = path.join(os.tmpdir(), "agorasphere-news-cache.json");
type Cached = { at: number; body: NewsPayload };
let cache: Cached | null = null;
let refreshing: Promise<boolean> | null = null;
let drafting: Promise<void> | null = null;
if (process.env.VERCEL && !hasAdminCredentials()) {
  console.warn("[news] no SUPABASE_SERVICE_ROLE_KEY: the feed cache is per instance");
}

async function readShared(): Promise<Cached | null> {
  if (!hasAdminCredentials()) {
    try {
      const c = JSON.parse(await fs.readFile(CACHE_FILE, "utf8")) as Cached;
      if (c && typeof c.at === "number" && c.body && Array.isArray(c.body.stories)) return c;
    } catch { /* none yet, or unreadable */ }
    return null;
  }
  try {
    const { data } = await createAdminClient().from("news_cache").select("body, fetched_at").eq("key", ROW).maybeSingle();
    const row = data as { body?: NewsPayload; fetched_at?: string } | null;
    if (row?.body && Array.isArray(row.body.stories) && row.fetched_at) {
      return { at: new Date(row.fetched_at).getTime(), body: row.body };
    }
  } catch (e) {
    console.error("[news] the shared copy is unreadable", e);
  }
  return null;
}

/* One refresh per interval across every instance: the claim is a row
   update only one caller wins. A claim older than two minutes is a
   refresh that died, and is taken over. */
async function claim(): Promise<boolean> {
  if (!hasAdminCredentials()) return true;
  try {
    const stale = new Date(Date.now() - 2 * 60_000).toISOString();
    const { data } = await createAdminClient()
      .from("news_cache")
      .update({ refreshing_at: new Date().toISOString() })
      .eq("key", ROW)
      .or(`refreshing_at.is.null,refreshing_at.lt.${stale}`)
      .select("key");
    return ((data as unknown[] | null)?.length ?? 0) > 0;
  } catch (e) {
    console.error("[news] the refresh claim failed", e);
    return false;
  }
}

async function remember(body: NewsPayload) {
  // The providers only gave the sample: keep the last real feed.
  const prev = cache?.body;
  const keep = body.sample && prev && !prev.sample ? prev : body;
  cache = { at: Date.now(), body: keep };
  console.log(`[news] feed refreshed: ${keep.stories.length} stories${keep.sample ? " (sample)" : ""}${keep !== body ? " (last real feed kept)" : ""}`);
  if (hasAdminCredentials()) {
    try {
      await createAdminClient()
        .from("news_cache")
        .upsert({ key: ROW, body: keep, fetched_at: new Date(cache.at).toISOString(), refreshing_at: null });
    } catch (e) {
      console.error("[news] the shared copy could not be written", e);
    }
  } else {
    try { await fs.writeFile(CACHE_FILE, JSON.stringify(cache)); } catch { /* read-only disk: memory only */ }
  }
}

/* The questions already kept for these stories (a database read), so a
   new feed carries them from its first answer. */
async function withKept(body: NewsPayload): Promise<NewsPayload> {
  const desk = body.sample ? null : motionDesk();
  if (!desk) return body;
  try {
    return { ...body, stories: await attachKept(body.stories, desk) };
  } catch (e) {
    console.error("[news] the kept questions could not be read", e);
    return body;
  }
}

/* One refresh at a time here; callers share it. With `claimed` the
   refresh first has to win the shared claim. True when this instance
   fetched the feed, which is the instance that then drafts for it. */
function refresh(claimed: boolean): Promise<boolean> {
  if (!refreshing) {
    refreshing = (async () => {
      if (claimed && !(await claim())) { console.log("[news] another instance is refreshing"); return false; }
      console.log("[news] refreshing the feed");
      await remember(await withKept(await fetchFeed()));
      return true;
    })()
      .catch((e) => { console.error("[news] refresh failed; serving the last feed", e); return false; })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

/* Questions for the stories that have none kept, after the feed itself
   is saved: a slow or failed draft never holds a feed back. The feed is
   saved again only if it is still the one that was drafted for. */
function draft(): Promise<void> {
  if (!drafting) {
    drafting = (async () => {
      const body = cache?.body;
      const desk = body && !body.sample && canDraft() ? motionDesk() : null;
      if (!body || !desk) return;
      const stories = await draftMissing(body.stories, desk);
      if (!stories) return;
      console.log(`[news] questions drafted: ${stories.filter((s) => s.motions?.length).length} of ${stories.length} stories have some`);
      if (cache?.body === body) await remember({ ...body, stories });
    })()
      .catch((e) => { console.error("[news] drafting failed; the feed goes without new questions", e); })
      .finally(() => { drafting = null; });
  }
  return drafting;
}

type Source = { name: string; domain: string };
type Story = { id: string; headline: string; url: string | null; publishedAt: string | null; sources: Source[]; imageUrl?: string | null; summary?: string | null; category?: string | null; major?: boolean; motions?: DraftedMotion[] };
type NewsPayload = { sample: boolean; stories: Story[] };

/* Defensive mapper over Particle's story-cluster shape. Field names are
 * guessed from their public product (title + per-publisher articles); the
 * fallbacks make this tolerant of naming drift until we have real docs. */
function normalizeParticle(json: unknown): Story[] {
  const list = (json as { stories?: unknown[]; data?: unknown[]; results?: unknown[] });
  const rows = list?.stories ?? list?.data ?? list?.results ?? [];
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, 20).flatMap((raw): Story[] => {
    const r = raw as Record<string, unknown>;
    const headline = (r.title ?? r.headline ?? r.name) as string | undefined;
    if (!headline) return [];
    const arts = (r.articles ?? r.items ?? []) as Array<Record<string, unknown>>;
    const sources: Source[] = [];
    const seen = new Set<string>();
    for (const a of Array.isArray(arts) ? arts : []) {
      const pub = (a.publisher ?? a.source ?? a.outlet) as Record<string, unknown> | string | undefined;
      const name = typeof pub === "string" ? pub : ((pub?.name ?? pub?.title) as string | undefined);
      const url = (a.url ?? a.link) as string | undefined;
      let domain = "";
      try { domain = url ? new URL(url).hostname.replace(/^www\./, "") : ""; } catch { /* bad url */ }
      if (name && !seen.has(name)) { seen.add(name); sources.push({ name, domain }); }
    }
    return [{
      id: String(r.id ?? headline),
      headline,
      url: (r.url ?? r.link ?? (arts?.[0]?.url as string | undefined) ?? null) as string | null,
      publishedAt: (r.published_at ?? r.publishedAt ?? r.updated_at ?? null) as string | null,
      sources,
    }];
  });
}

/* NewsData title-cases source names ("The Bbc"); restore the real marks. */
const OUTLET_NAMES: Record<string, string> = {
  cnn: "CNN",
  npr: "NPR",
  politico: "Politico",
  nytimes: "The New York Times",
  washingtonpost: "The Washington Post",
  "the bbc": "BBC", "bbc": "BBC", "aljazeera": "Al Jazeera", "al jazeera": "Al Jazeera",
  "the guardian": "The Guardian", "reuters": "Reuters", "apnews": "AP", "ap news": "AP",
  "associated press": "AP",
};
function outletName(raw: string): string {
  return OUTLET_NAMES[raw.trim().toLowerCase()] ?? raw;
}

/* newsdata.io /api/1/latest → our Story shape. One outlet per story. */
function normalizeNewsData(json: unknown): Story[] {
  const rows = (json as { results?: unknown })?.results;
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>();
  return rows.slice(0, 20).flatMap((raw): Story[] => {
    const r = raw as Record<string, unknown>;
    const headline = r.title as string | undefined;
    const url = (r.link as string | undefined) ?? null;
    if (!headline || !url || seen.has(headline)) return [];
    seen.add(headline);
    const name = outletName((r.source_name as string | undefined) ?? (r.source_id as string | undefined) ?? "");
    let domain = "";
    try { domain = new URL(url).hostname.replace(/^www\./, ""); } catch { /* bad url */ }
    const img = r.image_url as string | undefined;
    return [{
      id: String(r.article_id ?? url),
      headline,
      url,
      publishedAt: toUtcIso(r.pubDate as string | undefined),
      sources: name ? [{ name, domain }] : [],
      imageUrl: upgradeImage(img && /^https:\/\//.test(img) ? img : null),
      summary: clip(r.description as string | undefined),
      category: Array.isArray(r.category) ? (r.category[0] as string | undefined) ?? null : null,
    }];
  });
}

/** Teaser text: one clean sentence-ish, ≤220 chars. */
function clip(text: string | undefined): string | null {
  if (!text) return null;
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return null;
  return t.length > 220 ? t.slice(0, 217).replace(/\s+\S*$/, "") + "…" : t;
}

/* gnews.io v4 top-headlines → our Story shape. One outlet per story. */
function normalizeGNews(json: unknown): Story[] {
  const rows = (json as { articles?: unknown[] })?.articles ?? [];
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, 20).flatMap((raw): Story[] => {
    const r = raw as Record<string, unknown>;
    const headline = r.title as string | undefined;
    const url = (r.url as string | undefined) ?? null;
    if (!headline || !url) return [];
    const src = r.source as { name?: string; url?: string } | undefined;
    let domain = "";
    try { domain = src?.url ? new URL(src.url).hostname.replace(/^www\./, "") : new URL(url).hostname.replace(/^www\./, ""); } catch { /* bad url */ }
    const img = r.image as string | undefined;
    return [{
      id: url,
      headline,
      url,
      publishedAt: (r.publishedAt as string | undefined) ?? null,
      sources: src?.name ? [{ name: src.name, domain }] : [],
      imageUrl: upgradeImage(img && /^https:\/\//.test(img) ? img : null),
      summary: clip(r.description as string | undefined),
      category: null,
    }];
  });
}

/* Placeholder feed when no provider is configured. Never rendered by
 * consumers (they check `sample`); exists to keep the contract exercised. */
const SAMPLE: Story[] = [
  { id: "s1", headline: "Global leaders meet for climate summit as emissions targets slip", url: null, publishedAt: null,
    sources: [{ name: "Reuters", domain: "reuters.com" }, { name: "BBC", domain: "bbc.com" }, { name: "AP", domain: "apnews.com" }] },
  { id: "s2", headline: "Markets rally after central bank signals rate pause", url: null, publishedAt: null,
    sources: [{ name: "Bloomberg", domain: "bloomberg.com" }, { name: "Financial Times", domain: "ft.com" }, { name: "CNBC", domain: "cnbc.com" }] },
  { id: "s3", headline: "Breakthrough trial reports progress on universal flu vaccine", url: null, publishedAt: null,
    sources: [{ name: "NYT", domain: "nytimes.com" }, { name: "The Guardian", domain: "theguardian.com" }, { name: "STAT", domain: "statnews.com" }] },
  { id: "s4", headline: "New AI regulation framework clears key legislative hurdle", url: null, publishedAt: null,
    sources: [{ name: "The Verge", domain: "theverge.com" }, { name: "Wired", domain: "wired.com" }, { name: "Reuters", domain: "reuters.com" }] },
  { id: "s5", headline: "Historic turnout reported in regional elections across three continents", url: null, publishedAt: null,
    sources: [{ name: "AP", domain: "apnews.com" }, { name: "Al Jazeera", domain: "aljazeera.com" }, { name: "BBC", domain: "bbc.com" }] },
  { id: "s6", headline: "Space agency confirms crewed lunar mission window for next year", url: null, publishedAt: null,
    sources: [{ name: "NASA", domain: "nasa.gov" }, { name: "Space.com", domain: "space.com" }, { name: "NYT", domain: "nytimes.com" }] },
];

/* The providers, in order of preference; the sample feed when none answers. */
async function fetchFeed(): Promise<NewsPayload> {
  const key = process.env.PARTICLE_API_KEY;
  const url = process.env.PARTICLE_API_URL ?? "https://api.particle.news/v1/stories/top";
  let body: NewsPayload = { sample: true, stories: SAMPLE };

  const newsdataKey = process.env.NEWSDATA_API_KEY;
  if (newsdataKey) {
    /* Two request sets, so the ranker's coverage signal has something to
       cluster: the world desks of the international outlets, and the
       politics / tech / business / science desks of the US ones (the
       free tier allows five domains per request). Two pages each. No
       country filter on purpose. */
    const SETS = [
      { category: "world", domain: "bbc,aljazeera,theguardian,reuters,apnews" },
      { category: "politics,technology,business,science", domain: "nytimes,washingtonpost,cnn,npr,politico" },
    ];
    const fetchSet = async (set: { category: string; domain: string }): Promise<Story[]> => {
      const params = new URLSearchParams({
        apikey: newsdataKey,
        language: "en",
        category: set.category,
        domain: set.domain,
        removeduplicate: "1",
      });
      const res = await fetch(`https://newsdata.io/api/1/latest?${params}`, {
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      });
      if (!res.ok) return [];
      const first = await res.json();
      let articles = normalizeNewsData(first);
      const nextPage = (first as { nextPage?: string })?.nextPage;
      if (nextPage) {
        try {
          const res2 = await fetch(`https://newsdata.io/api/1/latest?${params}&page=${encodeURIComponent(nextPage)}`, {
            signal: AbortSignal.timeout(8000),
            cache: "no-store",
          });
          if (res2.ok) articles = articles.concat(normalizeNewsData(await res2.json()));
        } catch { /* one page is fine */ }
      }
      return articles;
    };
    try {
      const sets = await Promise.all(SETS.map((set) => fetchSet(set).catch(() => [] as Story[])));
      const seenUrl = new Set<string>();
      const articles = sets.flat().filter((a) => {
        if (!a.url || seenUrl.has(a.url)) return false;
        seenUrl.add(a.url);
        return true;
      });
      if (articles.length > 0) body = { sample: false, stories: rankStories(articles) };
    } catch {
      /* upstream down → fall through (GNews, Particle, then sample) */
    }
  }

  const gnewsKey = process.env.GNEWS_API_KEY;
  if (gnewsKey && body.sample) {
    try {
      const res = await fetch(
        `https://gnews.io/api/v4/top-headlines?category=general&lang=en&country=us&max=10&apikey=${encodeURIComponent(gnewsKey)}`,
        { signal: AbortSignal.timeout(8000), cache: "no-store" }
      );
      if (res.ok) {
        const stories = normalizeGNews(await res.json());
        if (stories.length > 0) body = { sample: false, stories: rankStories(stories) };
      }
    } catch {
      /* upstream down → fall through (Particle, then sample) */
    }
  }

  if (key && body.sample) {
    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      });
      if (res.ok) {
        const stories = normalizeParticle(await res.json());
        if (stories.length > 0) body = { sample: false, stories: rankStories(stories) };
      }
    } catch {
      /* upstream down → sample feed keeps the ticker alive */
    }
  }

  /* Larger pictures where the outlets publish them (lib/newsImages): one
     HEAD request per candidate, in parallel, behind the response. */
  if (!body.sample) body = { ...body, stories: await preferLargerImages(body.stories) };

  return body;
}

export async function GET() {
  // The memory copy is stale or missing: the shared copy may be newer.
  if (!cache || Date.now() - cache.at >= TTL_MS) {
    const shared = await readShared();
    if (shared && (!cache || shared.at > cache.at)) cache = shared;
  }
  const known = cache as Cached | null;
  if (known) {
    // Past the TTL: answer with what we have, refresh behind the response.
    if (Date.now() - known.at >= TTL_MS) after(async () => { if (await refresh(true)) await draft(); });
    return Response.json(known.body);
  }
  // Nothing anywhere yet (the first request after the first deploy):
  // the one time the fetch is waited for. The drafting is not.
  if (await refresh(false)) after(() => draft());
  const now = cache as Cached | null;
  return Response.json(now?.body ?? { sample: true, stories: SAMPLE });
}
