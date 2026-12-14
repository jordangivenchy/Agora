/* The questions on each story of the feed.

   A story on the news page is one tap from a conversation only if the
   question is already there: "Should NATO guarantee the ceasefire
   lines?" beside the headline, not behind a button that goes away to
   write it. So the questions are drafted when the feed refreshes, once
   per story, and kept (news_motions) under the same key the queue
   panel uses, which means whoever taps a story is offered the sentence
   everyone else was offered and lands in the same line.

   One request drafts every story that has nothing kept yet, a few at a
   time: the free tier counts requests, and the fact checker lives on
   the same key. A story the reply says nothing usable about is left
   for the next refresh rather than written down as having no argument.

   Needs the service role (somewhere shared to keep the drafts) and an
   AI key; without either the feed simply comes without questions and
   the queue panel drafts on a tap, as before. */

import { createAdminClient, hasAdminCredentials } from "@/lib/supabase-admin";
import { configuredProviders, generateAnswer } from "@/lib/ai/provider";
import { topicFor } from "@/lib/news";
import {
  FEED_MOTION_SYSTEM,
  feedMotionRequest,
  parseFeedMotions,
  storyKey,
  type DraftedMotion,
  type MotionStory,
} from "@/lib/motions";

/** How many stories one refresh drafts for. The rest wait an hour. */
export const DRAFTS_PER_REFRESH = 10;

export interface FeedStory {
  headline: string;
  url: string | null;
  summary?: string | null;
  category?: string | null;
  /** Kept questions: absent when none are kept yet, empty when the story has no side to take. */
  motions?: DraftedMotion[];
}

export interface KeptDraft {
  story_key: string;
  headline: string;
  topic_key: string;
  source_url: string | null;
  motions: DraftedMotion[];
}

/** Where drafts are kept, and who writes them: the database and the model, or stand-ins in a test. */
export interface MotionDesk {
  read(keys: string[]): Promise<Map<string, DraftedMotion[]>>;
  write(rows: KeptDraft[]): Promise<void>;
  draft(stories: MotionStory[]): Promise<(DraftedMotion[] | null)[]>;
}

/** Each story with the questions kept for it. Reads only. */
export async function attachKept<T extends FeedStory>(stories: T[], desk: Pick<MotionDesk, "read">): Promise<T[]> {
  if (stories.length === 0) return stories;
  const kept = await desk.read(stories.map((s) => storyKey(s.headline)));
  return stories.map((s) => {
    const motions = kept.get(storyKey(s.headline));
    return motions ? { ...s, motions } : s;
  });
}

/* Drafts for the stories that have nothing kept, most important first
   (the feed arrives ranked). Null when there was nothing to do or
   nothing came of it, so the caller knows not to save the feed again. */
export async function draftMissing<T extends FeedStory>(
  stories: T[],
  desk: MotionDesk,
  limit: number = DRAFTS_PER_REFRESH,
): Promise<T[] | null> {
  const todo = stories.filter((s) => !Array.isArray(s.motions)).slice(0, limit);
  if (todo.length === 0) return null;
  const answers = await desk.draft(todo.map((s) => ({ headline: s.headline, summary: s.summary ?? null, category: s.category ?? null })));
  const rows: KeptDraft[] = [];
  const drafted = new Map<T, DraftedMotion[]>();
  todo.forEach((s, i) => {
    const motions = answers[i];
    if (!motions) return; // nothing usable said about this one: ask again next time
    drafted.set(s, motions);
    rows.push({ story_key: storyKey(s.headline), headline: s.headline, topic_key: topicFor(s.category), source_url: s.url, motions });
  });
  if (rows.length === 0) return null;
  await desk.write(rows);
  return stories.map((s) => (drafted.has(s) ? { ...s, motions: drafted.get(s)! } : s));
}

/** The real desk, or null where there is nowhere to keep a draft. */
export function motionDesk(): MotionDesk | null {
  if (!hasAdminCredentials()) return null;
  const admin = createAdminClient();
  return {
    async read(keys) {
      const out = new Map<string, DraftedMotion[]>();
      const { data, error } = await admin.from("news_motions").select("story_key, motions").in("story_key", keys);
      if (error) throw new Error(error.message);
      for (const row of (data ?? []) as { story_key: string; motions: unknown }[]) {
        if (Array.isArray(row.motions)) out.set(row.story_key, row.motions as DraftedMotion[]);
      }
      return out;
    },
    async write(rows) {
      const { error } = await admin.from("news_motions").upsert(rows, { onConflict: "story_key" });
      if (error) throw new Error(error.message);
    },
    async draft(stories) {
      const { answer } = await generateAnswer({
        system: FEED_MOTION_SYSTEM,
        history: [],
        question: feedMotionRequest(stories),
        maxOutputTokens: 8192,
        json: true,
        timeoutMs: 45_000,
        only: "gemini",
      });
      return parseFeedMotions(answer, stories.length);
    },
  };
}

/** Whether this deployment can draft at all. */
export function canDraft(): boolean {
  return hasAdminCredentials() && configuredProviders().includes("gemini");
}
