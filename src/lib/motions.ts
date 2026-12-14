/* Motions drafted from a headline.

   A headline reports something that happened; a motion is a claim
   someone can refuse. "Energy secretary says US might not reach nuclear
   agreement with Iran" has no other side to take, so a queue built on it
   waits forever — which is what ours did. This turns a story into four
   questions people can actually disagree about.

   Four shapes cover most of the news: what should be done, whether it
   was right, what follows, and what matters more. They are written as
   yes/no questions to match the 600 curated topics already in
   debate_topics ("Should college be tuition-free?") and the For/Against
   the queue offers.

   Drafting is keyed to the story, not the article, and cached: the
   queue matches people by the exact text of the question, so two people
   reading the same story have to be offered the same sentence or they
   end up in two queues of one. */

import { createHash } from "node:crypto";
import { titleTokens } from "@/lib/newsRank";

export type MotionShape = "policy" | "judgment" | "prediction" | "priority";

export const MOTION_SHAPES: { key: MotionShape; label: string; hint: string }[] = [
  { key: "policy", label: "What to do", hint: "Someone should act, or shouldn't" },
  { key: "judgment", label: "Was it right", hint: "Worth it, or not" },
  { key: "prediction", label: "What follows", hint: "What this leads to" },
  { key: "priority", label: "What matters more", hint: "This against that" },
];

export interface DraftedMotion {
  shape: MotionShape;
  text: string;
}

export interface MotionStory {
  headline: string;
  summary?: string | null;
  category?: string | null;
}

/** The DB's own limits on debate_topics.question. */
export const MOTION_MIN = 5;
export const MOTION_MAX = 200;
/** Long enough to be specific, short enough to read on a chip. */
export const MOTION_IDEAL_MAX = 120;

/* The story a headline belongs to, by the words that carry its meaning.
   The feed has already merged near-duplicate headlines into one story
   (lib/newsRank clusterStories), so this only has to stay steady as the
   feed refreshes — same story, same four questions, same queue. */
export function storyKey(headline: string): string {
  const signature = [...titleTokens(headline)].sort().join(" ");
  return createHash("sha256").update(signature || headline.toLowerCase().trim()).digest("hex").slice(0, 32);
}

const OPENERS = /^(should|is|are|was|were|do|does|did|can|could|must|will|would|has|have|ought)\b/i;
/* "First Thing: …", "Analysis: …" — a newsletter's label, not the story. */
const PREFIX = /^[A-Z][A-Za-z' ]{2,20}:\s/;

/** What's wrong with this as a motion, in words to show the writer. */
export function motionProblem(raw: string): string | null {
  const text = raw.trim().replace(/\s+/g, " ");
  if (text.length < MOTION_MIN) return "Write the question you want to take a side on.";
  if (text.length > MOTION_MAX) return `Keep it under ${MOTION_MAX} characters.`;
  if (PREFIX.test(text)) return "Drop the “First Thing:” part — just the question.";
  if (!text.endsWith("?")) return "Make it a question — one people can answer yes or no.";
  if (!OPENERS.test(text)) return "Start with Should, Is, Will or Does, so there's a side to take.";
  return null;
}

/** Whether a drafted or typed motion is ready to queue on. */
export function motionOk(text: string): boolean {
  return motionProblem(text) === null;
}

const MOTION_RULES = `You turn a news story into questions people can take sides on at AgoraSphere, a live debate platform. Someone picks one of your questions, takes a side, and is matched with a person who takes the other.

Write exactly four questions about the story, one of each shape:
- policy: should someone act, and how
- judgment: was it right, was it worth it
- prediction: what this leads to, by when
- priority: whether one thing matters more than another

Rules:
- Every question must be answerable yes or no, and both answers must have a real case behind them. If nobody would take one side, the question is no good.
- Name who and what, concretely: "Should the EU fine carriers that…" beats "Should we do more about…". Never "we", "society" or "people".
- Ask what should follow, never what already happened. A verdict, a death toll or a share price can be looked up; those are not arguments.
- No loaded or emotive words, and no question that assumes its own answer.
- Plain words, the ones a person would use out loud. The story you are given is written in headline language and you must not copy it: no "rein in", "crack down", "curb", "slam", "blast", "vow", "spark", "mull", "eye", "soar", "plunge". Say what would actually happen instead — "Should the EU limit how much data AI firms can train on?", never "Should the EU rein in AI?".
- Under 120 characters. One sentence, ending in a question mark.
- Stay on the story you are given. Do not invent facts, numbers or quotes.

Some stories carry no argument at all — a death, a verdict already reached, a disaster with nobody to blame. When that is true, return an empty list rather than forcing a side.`;

export const MOTION_SYSTEM = `${MOTION_RULES}

Answer with JSON only, no prose and no code fence:
[{"shape":"policy","text":"…"},{"shape":"judgment","text":"…"},{"shape":"prediction","text":"…"},{"shape":"priority","text":"…"}]`;

/* The same rules for a whole feed in one request. The news page shows
   the questions on every story, so they are drafted when the feed
   refreshes rather than when someone taps: one request for all the new
   stories, because the free tier counts requests, and the fact checker
   lives on the same key. */
export const FEED_MOTION_SYSTEM = `${MOTION_RULES}

You are given several stories at once, numbered. Treat each one by itself: four questions for each, or an empty list for a story that carries no argument. Never carry one story's facts into another story's questions.

Answer with JSON only, no prose and no code fence, with one entry for every story you were given, in the order given:
[{"story":1,"motions":[{"shape":"policy","text":"…"},{"shape":"judgment","text":"…"},{"shape":"prediction","text":"…"},{"shape":"priority","text":"…"}]},{"story":2,"motions":[]}]`;

/** The story as the model sees it. */
export function motionRequest(story: MotionStory): string {
  const parts = [`Headline: ${story.headline.trim()}`];
  const summary = (story.summary ?? "").trim();
  if (summary) parts.push(`Summary: ${summary}`);
  const category = (story.category ?? "").trim();
  if (category) parts.push(`Section: ${category}`);
  return parts.join("\n");
}

/** Several stories as the model sees them, numbered from 1. */
export function feedMotionRequest(stories: MotionStory[]): string {
  return stories.map((story, i) => `Story ${i + 1}\n${motionRequest(story)}`).join("\n\n");
}

const SHAPES = new Set<string>(MOTION_SHAPES.map((s) => s.key));

/* The list in a reply. A model that was told to answer in JSON mostly
   does; this survives the times it wraps the array in a fence or a
   sentence. Null when there is no list to read: no brackets, or a reply
   cut off before it closed. */
function listIn(raw: string): unknown[] | null {
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(raw.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/* The questions worth offering out of what came back: anything that
   wouldn't pass the check a typed question has to pass is dropped, and
   one of each shape is kept, in the order the shapes are listed. */
function usable(items: unknown[]): DraftedMotion[] {
  const out: DraftedMotion[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const { shape, text } = item as { shape?: unknown; text?: unknown };
    if (typeof shape !== "string" || typeof text !== "string") continue;
    if (!SHAPES.has(shape)) continue;
    const clean = text.trim().replace(/\s+/g, " ");
    const key = clean.toLowerCase();
    if (!motionOk(clean) || seen.has(key)) continue;
    seen.add(key);
    out.push({ shape: shape as MotionShape, text: clean });
  }
  return MOTION_SHAPES.flatMap((s) => out.filter((m) => m.shape === s.key).slice(0, 1));
}

/* What a reply says about one story: its questions; an empty list,
   which is the model saying there is no side to take; or null, when the
   reply can't be read or none of its questions will do. The difference
   matters to whoever keeps the answer: this used to hand back an empty
   list for all three, so a reply that failed was kept as "no argument
   here" and that story was never asked about again. (All three drafts
   kept in production by 2026-12-14 were empty lists, one of them for a
   Supreme Court ruling on voter data.) */
export function readMotions(raw: string): DraftedMotion[] | null {
  const list = listIn(raw);
  if (!list) return null;
  if (list.length === 0) return [];
  const kept = usable(list);
  return kept.length > 0 ? kept : null;
}

/** The questions in a reply, or none: for showing, not for keeping. */
export function parseMotions(raw: string): DraftedMotion[] {
  return readMotions(raw) ?? [];
}

/* One answer for each story asked about, in the order asked: as
   readMotions, with null for a story the reply leaves out. */
export function parseFeedMotions(raw: string, count: number): (DraftedMotion[] | null)[] {
  const out: (DraftedMotion[] | null)[] = Array.from({ length: count }, () => null);
  const answered = new Set<number>();
  for (const entry of listIn(raw) ?? []) {
    if (!entry || typeof entry !== "object") continue;
    const { story, motions } = entry as { story?: unknown; motions?: unknown };
    const n = typeof story === "number" ? story : typeof story === "string" ? Number(story) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > count || answered.has(n) || !Array.isArray(motions)) continue;
    answered.add(n);
    if (motions.length === 0) { out[n - 1] = []; continue; }
    const kept = usable(motions);
    out[n - 1] = kept.length > 0 ? kept : null;
  }
  return out;
}
