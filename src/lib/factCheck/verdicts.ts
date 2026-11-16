/* What a fact check can say, and how the site and the app show it. Pure,
   so the phone app (mobile/) imports it too. */

export type Verdict = "true" | "misleading" | "false" | "unclear";

export const VERDICTS: readonly Verdict[] = ["true", "misleading", "false", "unclear"];

export function isVerdict(v: unknown): v is Verdict {
  return typeof v === "string" && (VERDICTS as readonly string[]).includes(v);
}

/** The words on the card. "True" would sound like the final word on it;
    "Checks out" says what was done. */
export const VERDICT_LABEL: Record<Verdict, string> = {
  true: "Checks out",
  misleading: "Misleading",
  false: "False",
  unclear: "Unclear",
};

/** On the near-black pages: the pill's text and dot, and the seek bar's mark. */
export const VERDICT_COLOR: Record<Verdict, string> = {
  true: "#3fb950",
  misleading: "#f0883e",
  false: "#f85149",
  unclear: "#9a9aa6",
};

/** A source as stored: a page the check actually found. */
export interface FactSource {
  title: string;
  url: string;
}

/** A fact check as the replay pages read it (recording_fact_checks). */
export interface FactCheck {
  id: string;
  /** Seconds in the recording_started_at frame, like the transcript's lines. */
  offset_seconds: number;
  end_seconds: number;
  speaker_id: string | null;
  quote: string;
  claim: string;
  verdict: Verdict;
  explanation: string | null;
  sources: FactSource[];
}

export const FACT_CHECK_SELECT = "id, offset_seconds, end_seconds, speaker_id, quote, claim, verdict, explanation, sources";

/** Rows from the table, read defensively: anything malformed is left out. */
export function readFactChecks(rows: unknown): FactCheck[] {
  if (!Array.isArray(rows)) return [];
  const out: FactCheck[] = [];
  for (const r of rows as Record<string, unknown>[]) {
    if (!r || typeof r.id !== "string" || !isVerdict(r.verdict)) continue;
    const offset = Number(r.offset_seconds);
    if (!Number.isFinite(offset)) continue;
    const end = Number(r.end_seconds);
    const sources = Array.isArray(r.sources)
      ? (r.sources as Record<string, unknown>[])
          .filter((s) => s && typeof s.url === "string" && /^https?:\/\//.test(s.url as string))
          .map((s) => ({ url: s.url as string, title: typeof s.title === "string" && s.title.trim() ? (s.title as string).trim() : hostOf(s.url as string) }))
      : [];
    out.push({
      id: r.id,
      offset_seconds: offset,
      end_seconds: Number.isFinite(end) && end > offset ? end : offset + 6,
      speaker_id: typeof r.speaker_id === "string" ? r.speaker_id : null,
      quote: typeof r.quote === "string" ? r.quote : "",
      claim: typeof r.claim === "string" ? r.claim : "",
      verdict: r.verdict,
      explanation: typeof r.explanation === "string" && r.explanation.trim() ? r.explanation.trim() : null,
      sources,
    });
  }
  return out.sort((a, b) => a.offset_seconds - b.offset_seconds);
}

/** "nytimes.com" for a source with no title, and for the line under one. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** How long a card stays up after the moment it was said. */
export const CARD_SECONDS = 14;

/** The check whose moment playback is in: from where it was said until a
    little after (the next one takes over early). `toVideo` maps the
    stored offset to the video's own time. */
export function currentCheck<T extends { offset_seconds: number; end_seconds: number }>(
  checks: T[],
  videoSeconds: number,
  toVideo: (offset: number) => number = (x) => x
): T | null {
  let found: T | null = null;
  for (const c of checks) {
    const from = toVideo(c.offset_seconds);
    if (from > videoSeconds + 0.25) break;
    const until = Math.max(toVideo(c.end_seconds), from) + CARD_SECONDS;
    if (videoSeconds <= until) found = c;
  }
  return found;
}
