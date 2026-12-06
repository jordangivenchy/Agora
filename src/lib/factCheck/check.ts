/* The model's two jobs on a recording: pick out the claims of fact in its
   transcript, then judge a few at a time against passages from Wikipedia
   (lib/factCheck/wikipedia) — free: Gemini on the key the transcripts
   already use, and Wikipedia's public API.

   Gemini is called over REST, as the transcript job calls it. Its own
   Google Search grounding isn't used: on Google's free tier only the
   older 2.5 models have it, and grounded answers come with Google's
   search chips to show beside them.

   Needs GEMINI_API_KEY. FACT_CHECK_MODEL overrides the model (else
   GEMINI_MODEL, else the rolling flash alias); a model out of capacity
   is retried, then the pinned fallback is asked. */

import { lastJson, readChecks, type CheckedClaim } from "./claims";
import { evidenceFor, type Passage } from "./wikipedia";
import type { FactSource } from "./verdicts";

export const FACT_CHECK_MODEL = process.env.FACT_CHECK_MODEL || process.env.GEMINI_MODEL || "gemini-flash-latest";
/* As the transcript job: the one asked when the alias is out of capacity. */
const FALLBACK_MODEL = "gemini-3.6-flash";

/** Claims checked in one request: they share its passages. */
export const CHECK_BATCH = 5;

export function factCheckConfigured(): boolean {
  return !!process.env.GEMINI_API_KEY;
}

/** The model wouldn't answer (its safety filters): the batch isn't shown. */
export class DeclinedError extends Error {
  constructor(why: string) {
    super(`declined: ${why}`);
    this.name = "DeclinedError";
  }
}

/** Google's free tier is out of requests for now: come back later,
    without counting it against the recording. */
export class RateLimitedError extends Error {
  constructor() {
    super("gemini_429");
    this.name = "RateLimitedError";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* Gemini 3's Flash models think at length before answering unless told
   otherwise ("high" by default): the first runs in production, on
   2026-11-16, spent all of a 110 s request picking claims from a 16-line
   transcript. "low" is the least every current Flash model takes; a
   model that won't take the setting at all is asked again without it. */
const THINKING = { thinkingLevel: "low" } as const;
const noThinkingSetting = new Set<string>();

async function askOnce(model: string, system: string, user: string, timeoutMs: number): Promise<{ text: string; model: string }> {
  const thinking = !noThinkingSetting.has(model);
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY! },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: {
        responseMimeType: "application/json",
        maxOutputTokens: 16_384,
        ...(thinking ? { thinkingConfig: THINKING } : {}),
      },
    }),
  });
  if (res.status === 400 && thinking) {
    const why = await res.text().catch(() => "");
    if (/thinking/i.test(why)) {
      noThinkingSetting.add(model);
      return askOnce(model, system, user, timeoutMs);
    }
    throw new Error(`gemini_400: ${why.slice(0, 300)}`);
  }
  if (!res.ok) throw new Error(`gemini_${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> }; finishReason?: string }>;
    promptFeedback?: { blockReason?: string };
    modelVersion?: string;
  };
  if (data.promptFeedback?.blockReason) throw new DeclinedError(data.promptFeedback.blockReason);
  const cand = data.candidates?.[0];
  if (cand?.finishReason && /SAFETY|BLOCKLIST|PROHIBITED|SPII|RECITATION/.test(cand.finishReason)) throw new DeclinedError(cand.finishReason);
  const text = (cand?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("").trim();
  if (!text) throw new Error(`gemini_empty (${cand?.finishReason ?? "no candidate"})`);
  return { text, model: data.modelVersion || model };
}

/** One request, through momentary capacity trouble: a short wait and
    again, then the fallback model — which is also asked when a request
    runs out of time (as the transcript job does). A spent free tier (429
    on both) is handed back as RateLimitedError. */
async function ask(system: string, user: string, msLeft: () => number): Promise<{ text: string; model: string }> {
  let last: unknown;
  let limited = false;
  for (const model of FACT_CHECK_MODEL === FALLBACK_MODEL ? [FALLBACK_MODEL] : [FACT_CHECK_MODEL, FALLBACK_MODEL]) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const left = msLeft();
      if (left < 15_000) throw last ?? new Error("out_of_time");
      try {
        return await askOnce(model, system, user, Math.min(110_000, left - 5_000));
      } catch (e) {
        if (e instanceof DeclinedError) throw e;
        last = e;
        const msg = String(e instanceof Error ? e.message : e);
        if (/gemini_429/.test(msg)) limited = true;
        if (/gemini_404/.test(msg)) break; // this model isn't there for the key: the next one
        // ran out of time: no second try at the same model, the next one
        if ((e instanceof Error && e.name === "TimeoutError") || /aborted due to timeout/.test(msg)) break;
        if (!/gemini_(429|500|502|503|504)/.test(msg)) throw e;
        await sleep(4_000 * (attempt + 1));
      }
    }
  }
  if (limited) throw new RateLimitedError();
  throw last;
}

/* ── picking the claims ───────────────────────────────────────────── */

const PICK_SYSTEM = `You pick out the claims of fact in the transcript of a recorded live discussion on AgoraSphere, so that each one can be checked against reliable reference sources and the result shown to viewers at the moment it was said.

A claim of fact is something that public evidence can show to be right or wrong: a number or statistic, a date, a historical event, a scientific or medical finding, what a law, policy or document says, what a named person or organisation said or did.

Leave out:
- opinions, values, predictions, promises, hypotheticals and proposals;
- personal experience ("my cousin…", "where I live…") and anything only the speaker could know;
- jokes, sarcasm, questions, and claims about the discussion itself;
- commonplace facts nobody would dispute;
- lines whose meaning you can't be sure of. The transcript is made by speech recognition and mishears words, names and numbers above all.

Choose the claims that matter most to the motion and would mislead viewers most if wrong, spread across the discussion. When a claim is repeated, take its first clear statement. Fewer good claims are better than many weak ones; if there are none, return none.

For each claim give:
- line: the number of the line it is said in; last_line: the number of the line it ends in (the same, or at most three lines on);
- quote: the words that make the claim, copied exactly from those lines, at most 40 words;
- claim: one plain sentence stating the claim so that it reads on its own (say who or what "it", "they" or "this" is from the context), adding nothing the speaker didn't say;
- search: one or two short Wikipedia searches (2 to 6 words each, the names of the topics, as article titles would put them) that would find the articles to check it against.

Reply with JSON only: {"claims":[{"line":0,"last_line":0,"quote":"…","claim":"…","search":["…"]}]}`;

export async function pickClaims(opts: { motion: string; when: string; transcript: string; budget: number }, msLeft: () => number): Promise<{ raw: unknown; model: string }> {
  const reply = await ask(PICK_SYSTEM, `Motion: ${opts.motion}\nDate of the discussion: ${opts.when}\nPick at most ${opts.budget} claims.\n\nTranscript:\n${opts.transcript}`, msLeft);
  const raw = lastJson(reply.text);
  if (!raw) throw new Error("pick_unreadable");
  return { raw, model: reply.model };
}

/* ── checking them ────────────────────────────────────────────────── */

const CHECK_SYSTEM = `You check claims of fact made by speakers in a recorded live discussion on AgoraSphere, against the passages from Wikipedia given with them. Your verdicts are shown to everyone who watches the recording, next to the speaker's name, at the moment the claim was made. Be accurate and fair.

Judge each claim only by what the passages say. You may use what you know to understand them, but a verdict must rest on a passage: when the passages don't settle the claim, the verdict is "unclear".

The verdicts:
- "true": the passages show it is accurate as stated, or in substance (reasonable rounding is fine).
- "misleading": partly accurate, but the passages show missing context that changes what it means, or that it is cherry-picked, out of date or exaggerated.
- "false": the passages contradict it.
- "unclear": the passages don't cover it, are mixed, or the claim is too vague to check; or the transcript may have misheard it (if the claim would hold with a likely mishearing, such as "fifteen" for "fifty", say so).

Judge a claim about the present as of the date of the discussion; mind that a passage may describe a different time.

Give a confidence from 0 to 1 for each verdict.

Write the explanation for a general audience, in one or two plain sentences (at most 45 words): say what the passages show, with the right figure or fact where there is one. Don't name the verdict in it, don't mention Wikipedia or "the passages", and don't hedge with boilerplate.

List as sources the ids of the one to three passages the verdict rests on ([] for "unclear" when none bears on it).

Reply with JSON only: {"checks":[{"id":"…","verdict":"true|misleading|false|unclear","confidence":0.0,"explanation":"…","sources":["S1"]}]}`;

export interface ClaimToCheck {
  id: string;
  speaker: string;
  quote: string;
  claim: string;
  search: string[];
}

function evidenceText(claims: ClaimToCheck[], passages: Passage[], byClaim: Map<string, string[]>): string {
  const out: string[] = ["Claims:"];
  for (const c of claims) {
    out.push(JSON.stringify({ id: c.id, speaker: c.speaker, said: c.quote, claim: c.claim, passages: byClaim.get(c.id) ?? [] }));
  }
  out.push("", "Passages:");
  for (const p of passages) out.push(`[${p.id}] ${p.title}\n${p.text}`, "");
  if (!passages.length) out.push("(none were found)");
  return out.join("\n");
}

export async function checkClaims(
  opts: { motion: string; when: string; lang: string; claims: ClaimToCheck[] },
  msLeft: () => number
): Promise<{ checks: CheckedClaim[]; model: string; passages: number }> {
  const { passages, byClaim } = await evidenceFor(opts.claims, opts.lang);
  const reply = await ask(CHECK_SYSTEM, `Motion: ${opts.motion}\nDate of the discussion: ${opts.when}\n\n${evidenceText(opts.claims, passages, byClaim)}`, msLeft);
  const sources = new Map<string, FactSource>(passages.map((p) => [p.id, { title: p.title, url: p.url }]));
  return { checks: readChecks(lastJson(reply.text), opts.claims.map((c) => c.id), sources), model: reply.model, passages: passages.length };
}
