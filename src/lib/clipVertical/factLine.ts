/* The upright clip's fact-check card: the verdict, the words that were
   checked, and where the check looked, on one small line over the
   amphitheater's floor ("Misleading · Wikipedia, OECD +3"). A check
   often rests on several pages: the first one or two places are named
   and the rest counted; the recording's own page has the whole list. */

import { VERDICT_COLOR, VERDICT_LABEL, type FactCheck, type Verdict } from "@/lib/factCheck/verdicts";

/** Sites better known by a name than by their address. */
const KNOWN: Record<string, string> = {
  wikipedia: "Wikipedia",
  wikidata: "Wikidata",
  britannica: "Britannica",
  oecd: "OECD",
  who: "WHO",
  un: "UN",
  bbc: "BBC",
  nytimes: "The New York Times",
  reuters: "Reuters",
  apnews: "AP",
  worldbank: "World Bank",
  imf: "IMF",
  nih: "NIH",
  cdc: "CDC",
  nasa: "NASA",
  ourworldindata: "Our World in Data",
};
/** Endings that are not the name: "bbc.co.uk" is the BBC. */
const ENDINGS = new Set(["com", "org", "net", "gov", "edu", "int", "co", "ac", "io"]);

/** A site's name from a page's address: "Wikipedia" for en.wikipedia.org. */
export function siteName(url: string): string {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch { return ""; }
  const parts = host.replace(/^www\./, "").split(".");
  while (parts.length > 1 && (ENDINGS.has(parts[parts.length - 1]) || parts[parts.length - 1].length === 2)) parts.pop();
  const label = parts[parts.length - 1] ?? "";
  if (!label) return "";
  if (KNOWN[label]) return KNOWN[label];
  return label.length <= 4 ? label.toUpperCase() : label[0].toUpperCase() + label.slice(1);
}

export interface FactCard {
  /** Seconds on the clip's clock. */
  at: number;
  until: number;
  verdict: Verdict;
  label: string;
  color: string;
  /** What was said, as the transcript has it. */
  quote: string;
  /** "Wikipedia, OECD": the first one or two places it looked. */
  sources: string;
  /** How many more pages than those. */
  more: number;
}

/** How long a card stays up: a few seconds, however long the claim took to say. */
const LEAST = 5;
const MOST = 8;
/** Shown at most this many places by name. */
const NAMED = 2;

/** A check as its card, starting at `at` on the clip's clock. */
export function factCard(check: Pick<FactCheck, "verdict" | "quote" | "claim" | "sources" | "offset_seconds" | "end_seconds">, at: number): FactCard {
  const names: string[] = [];
  for (const s of check.sources) {
    const name = siteName(s.url);
    if (name && !names.includes(name) && names.length < NAMED) names.push(name);
  }
  /* Every page past the ones named: four pages of Wikipedia read
     "Wikipedia +3". */
  const more = Math.max(0, check.sources.length - names.length);
  const said = Math.max(0, check.end_seconds - check.offset_seconds);
  return {
    at,
    until: at + Math.max(LEAST, Math.min(MOST, said + 2)),
    verdict: check.verdict,
    label: VERDICT_LABEL[check.verdict],
    color: VERDICT_COLOR[check.verdict],
    quote: (check.quote || check.claim).trim(),
    sources: names.join(", "),
    more,
  };
}

/** The card on screen at `t`: the latest one begun. `cards` in order. */
export function factAt(cards: readonly FactCard[], t: number): FactCard | null {
  let shown: FactCard | null = null;
  for (const c of cards) {
    if (c.at > t) break;
    if (t < c.until) shown = c;
  }
  return shown;
}
