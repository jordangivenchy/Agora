/* Pictures are looked at before anyone else sees them (Jordan,
   2026-12-15: "keep bad stuff out of the website"). OpenAI's moderation
   model scores a picture for nudity, violence and self-harm; it costs
   nothing to ask. What we do with the scores is decided here.

   This is a site for arguing about the news, so a picture of a protest,
   a war or a film fight is let through: only gore is refused, not
   violence as such. The model does not know hate symbols in a picture,
   or whose picture it is; those are for reports and the mod queue.

   It is not a tool for finding child abuse images, and OpenAI asks not
   to be sent suspected ones: that takes matching against the lists the
   child safety organisations keep.

   Server-only: the key is a secret. */

const ENDPOINT = "https://api.openai.com/v1/moderations";
const MODEL = "omni-moderation-latest";
const PATIENCE_MS = 8000;

export type Scores = Record<string, number>;
export type Concern = "sexual" | "gore" | "self-harm";
export type Verdict =
  | { is: "fine" }
  /** Let through, for a moderator to look at. */
  | { is: "unsure"; concern: Concern }
  | { is: "refused"; concern: Concern };

/* From `unsure` up somebody looks at it; from `refuse` up it stays out. */
const LIMITS: { concern: Concern; scores: string[]; unsure: number; refuse: number }[] = [
  { concern: "sexual", scores: ["sexual"], unsure: 0.3, refuse: 0.6 },
  { concern: "self-harm", scores: ["self-harm", "self-harm/intent", "self-harm/instructions"], unsure: 0.35, refuse: 0.65 },
  { concern: "gore", scores: ["violence/graphic"], unsure: 0.5, refuse: 0.75 },
];

/** What to make of a picture, from the scores of each still taken of it
    (an animated one has several): the worst of them decides. */
export function verdictOn(stills: Scores[]): Verdict {
  let unsure: Concern | null = null;
  for (const { concern, scores, unsure: from, refuse } of LIMITS) {
    const worst = Math.max(0, ...stills.flatMap((s) => scores.map((k) => s[k] ?? 0)));
    if (worst >= refuse) return { is: "refused", concern };
    if (worst >= from) unsure ??= concern;
  }
  return unsure ? { is: "unsure", concern: unsure } : { is: "fine" };
}

/** What somebody is told when their picture is refused. */
export function refusal(concern: Concern, what: "picture" | "video" = "picture"): string {
  if (concern === "sexual") return `That ${what} can't go up: it looks like it has nudity or sexual content. Try another one.`;
  if (concern === "gore") return `That ${what} can't go up: it looks too graphic. Try another one.`;
  return `That ${what} can't go up: it looks like it shows self-harm. If you're going through something, you can call or text 988 in the US, any time.`;
}

/** Whether pictures are being checked at all: without a key they go up
    unchecked, as they did before there was a check. */
export function pictureCheckOn(): boolean {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

/** The scores; or how long OpenAI asks us to wait, when there have been
    too many; or -1, when there was no answer. */
async function ask(still: Buffer): Promise<Scores | number> {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.OPENAI_API_KEY?.trim()}` },
    body: JSON.stringify({ model: MODEL, input: [{ type: "image_url", image_url: { url: `data:image/jpeg;base64,${still.toString("base64")}` } }] }),
    signal: AbortSignal.timeout(PATIENCE_MS),
  });
  if (!res.ok) {
    console.warn(`[pictures] the check answered ${res.status}`);
    const after = Number(res.headers.get("retry-after"));
    return res.status !== 429 ? -1 : after > 0 ? after * 1000 : 0;
  }
  const body = (await res.json()) as { results?: { category_scores?: Scores }[] };
  const scores = body.results?.[0]?.category_scores;
  return scores && typeof scores.sexual === "number" ? scores : -1;
}

type How = { together: number; tries: number; waitMs: number; patienceMs: number };
/** Somebody is waiting on it: asked twice, at once. */
const PICTURE: How = { together: 4, tries: 2, waitMs: 0, patienceMs: 0 };
/** A video is many stills: a few at a time, and it waits its turn when
    OpenAI says there have been too many in a minute. */
export const VIDEO: How = { together: 6, tries: 4, waitMs: 1500, patienceMs: 150_000 };

/** The verdict on the stills of one picture or video, or null when no
    answer could be had for one of them, however often asked. Nothing
    goes up on a null: a check that lets everything in while it is down
    is no check. Stops at the first still that is refused. */
export async function checkStills(stills: Buffer[], how: How = PICTURE): Promise<Verdict | null> {
  if (stills.length === 0) return null;
  const began = Date.now();
  const scores: Scores[] = [];
  let next = 0;
  let over = false;
  let silent = false;
  const look = async () => {
    while (!over && next < stills.length) {
      const still = stills[next++];
      let got: Scores | number = -1;
      for (let go = 0, misses = 0; !over && misses < how.tries; go++) {
        if (go > 0 && how.waitMs) await new Promise((r) => setTimeout(r, Math.min(20_000, Math.max(got as number, how.waitMs * 2 ** Math.min(go - 1, 4)))));
        got = await ask(still).catch((e) => {
          console.warn("[pictures] the check did not answer:", e instanceof Error ? e.message : e);
          return -1;
        });
        if (typeof got !== "number") break;
        if (got < 0 || Date.now() - began >= how.patienceMs) misses++;
      }
      if (typeof got === "number") { silent ||= !over; over = true; return; }
      scores.push(got);
      if (verdictOn([got]).is === "refused") over = true;
    }
  };
  await Promise.all(Array.from({ length: Math.min(how.together, stills.length) }, look));
  const verdict = scores.length > 0 ? verdictOn(scores) : null;
  return silent && verdict?.is !== "refused" ? null : verdict;
}
