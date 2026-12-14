/* What ties a story on the news page to a conversation.

   A story has no row of its own. What it has is words: its headline,
   the questions drafted from it, and the questions people queued on
   from it (debate_topics.source_url is the article). A room is about a
   story when its motion is one of those sentences; a line is a story's
   when its question is. Pure: the page does the reading. */

import type { DraftedMotion, MotionShape } from "@/lib/motions";

/** One sentence compared with another: case and spacing aside. */
export function sameWords(text: string | null | undefined): string {
  return (text ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

export interface TiedStory {
  headline: string;
  url: string | null;
  motions?: DraftedMotion[];
}

/** A row of get_debate_topics: a question and who is waiting on it. */
export interface TopicLine {
  id: string;
  question: string;
  queue_count: number;
  pro_count: number;
  con_count: number;
  am_queued?: boolean | null;
}

/** A debate_topics row queued from an article. */
export interface AskedTopic {
  id: string;
  question: string;
  source_url: string | null;
}

export interface StoryQuestion {
  text: string;
  /** The drafted shape; null for a question a reader wrote. */
  shape: MotionShape | null;
  /** The standing topic, once anyone has queued on it. */
  topicId: string | null;
  waiting: number;
  pro: number;
  con: number;
  /** This account is one of the people waiting. */
  mine: boolean;
}

/* The questions to show on a story: the drafted ones in their order,
   then any a reader wrote from this article that someone is waiting on
   right now (nobody waiting, nothing to join: it isn't shown). */
export function questionsFor(story: TiedStory, lines: TopicLine[], asked: AskedTopic[]): StoryQuestion[] {
  const line = new Map(lines.map((l) => [sameWords(l.question), l]));
  const known = new Map(asked.map((a) => [sameWords(a.question), a]));
  const one = (text: string, shape: MotionShape | null): StoryQuestion => {
    const l = line.get(sameWords(text));
    return {
      text,
      shape,
      topicId: l?.id ?? known.get(sameWords(text))?.id ?? null,
      waiting: Number(l?.queue_count ?? 0),
      pro: Number(l?.pro_count ?? 0),
      con: Number(l?.con_count ?? 0),
      mine: !!l?.am_queued,
    };
  };
  const out = (story.motions ?? []).map((m) => one(m.text, m.shape));
  const shown = new Set(out.map((q) => sameWords(q.text)));
  const headline = sameWords(story.headline);
  for (const a of asked) {
    const words = sameWords(a.question);
    if (!story.url || a.source_url !== story.url || shown.has(words) || words === headline) continue;
    const q = one(a.question, null);
    if (q.waiting > 0 || q.mine) { out.push(q); shown.add(words); }
  }
  return out;
}

/** A debate_rooms row, as far as this needs it. */
export interface RoomRow {
  id: string;
  motion: string | null;
  status: string;
  viewer_count?: number | null;
  thumbnail_url?: string | null;
  recording_url?: string | null;
  recording_visibility?: string | null;
  recording_deleted_at?: string | null;
  recording_started_at?: string | null;
  recording_ended_at?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
}

export interface StoryRoom {
  id: string;
  motion: string;
  thumbnail_url: string | null;
  live: boolean;
  /** People in a live room. */
  watching: number;
  /** A recording's length in whole minutes, when both ends are known. */
  minutes: number | null;
}

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

/* The rooms about a story: live ones first, fullest first, then posted
   recordings, newest first. A recording nobody can watch (not posted
   yet, or deleted) is not one. */
export function roomsFor(story: TiedStory, rooms: RoomRow[], asked: AskedTopic[]): StoryRoom[] {
  const about = new Set<string>([sameWords(story.headline)]);
  for (const m of story.motions ?? []) about.add(sameWords(m.text));
  for (const a of asked) if (story.url && a.source_url === story.url) about.add(sameWords(a.question));
  about.delete("");

  const live: StoryRoom[] = [];
  const recorded: (StoryRoom & { at: number })[] = [];
  for (const r of rooms) {
    if (!r.motion || !about.has(sameWords(r.motion))) continue;
    const base = { id: r.id, motion: r.motion, thumbnail_url: r.thumbnail_url ?? null };
    if (r.status === "live") {
      live.push({ ...base, live: true, watching: Number(r.viewer_count ?? 0), minutes: null });
    } else if (r.status === "ended" && r.recording_url && !r.recording_deleted_at && (r.recording_visibility ?? "posted") === "posted") {
      const from = ms(r.recording_started_at ?? r.started_at);
      const to = ms(r.recording_ended_at ?? r.ended_at);
      const minutes = Number.isFinite(from) && Number.isFinite(to) && to > from ? Math.max(1, Math.round((to - from) / 60000)) : null;
      recorded.push({ ...base, live: false, watching: 0, minutes, at: Number.isFinite(to) ? to : 0 });
    }
  }
  live.sort((a, b) => b.watching - a.watching);
  recorded.sort((a, b) => b.at - a.at);
  return [...live, ...recorded.map((r) => ({ id: r.id, motion: r.motion, thumbnail_url: r.thumbnail_url, live: r.live, watching: r.watching, minutes: r.minutes }))];
}
