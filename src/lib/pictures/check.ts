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
export const REFUSAL: Record<Concern, string> = {
  sexual: "That picture can't go up: it looks like it has nudity or sexual content. Try another one.",
  gore: "That picture can't go up: it looks too graphic. Try another one.",
  "self-harm": "That picture can't go up: it looks like it shows self-harm. If you're going through something, you can call or text 988 in the US, any time.",
};

/** Whether pictures are being checked at all: without a key they go up
    unchecked, as they did before there was a check. */
export function pictureCheckOn(): boolean {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

async function ask(still: Buffer): Promise<Scores | null> {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.OPENAI_API_KEY?.trim()}` },
    body: JSON.stringify({ model: MODEL, input: [{ type: "image_url", image_url: { url: `data:image/jpeg;base64,${still.toString("base64")}` } }] }),
    signal: AbortSignal.timeout(PATIENCE_MS),
  });
  if (!res.ok) {
    console.warn(`[pictures] the check answered ${res.status}`);
    return null;
  }
  const body = (await res.json()) as { results?: { category_scores?: Scores }[] };
  const scores = body.results?.[0]?.category_scores;
  return scores && typeof scores.sexual === "number" ? scores : null;
}

/** The verdict on a picture's stills, or null when no answer could be
    had, asked twice. Nothing goes up on a null: a check that lets
    everything in while it is down is no check. */
export async function checkStills(stills: Buffer[]): Promise<Verdict | null> {
  const scores = await Promise.all(stills.map(async (still) => {
    for (let go = 0; go < 2; go++) {
      const got = await ask(still).catch((e) => {
        console.warn("[pictures] the check did not answer:", e instanceof Error ? e.message : e);
        return null;
      });
      if (got) return got;
    }
    return null;
  }));
  return scores.length > 0 && scores.every((s) => s !== null) ? verdictOn(scores as Scores[]) : null;
}
