/* The parts of a recording's fact checks that decide things, without the
   model or the database — so they can be tested: how the transcript is
   put to the model, how many claims a recording gets, where each picked
   claim sits in the recording and whose it is, and what is kept of the
   model's verdicts. lib/factCheck/check asks the model;
   /api/internal/fact-check-recording reads and writes the rows. */

import { isVerdict, hostOf, type FactSource, type Verdict } from "./verdicts";

/** A line of the finished transcript (replay_transcripts.lines). */
export interface TranscriptLine {
  offset_seconds: number;
  end_seconds: number;
  text: string;
  user_id: string | null;
  name: string;
}

/** The stored lines, read defensively, in time order. */
export function readTranscript(raw: unknown): TranscriptLine[] {
  if (!Array.isArray(raw)) return [];
  const out: TranscriptLine[] = [];
  for (const l of raw as Record<string, unknown>[]) {
    if (!l || typeof l.text !== "string" || !l.text.trim()) continue;
    const at = Number(l.offset_seconds);
    if (!Number.isFinite(at)) continue;
    const end = Number(l.end_seconds);
    const name = (typeof l.display_name === "string" && l.display_name.trim()) || (typeof l.username === "string" && l.username.trim()) || "";
    out.push({
      offset_seconds: at,
      end_seconds: Number.isFinite(end) && end >= at ? end : at,
      text: l.text.replace(/\s+/g, " ").trim(),
      user_id: typeof l.user_id === "string" ? l.user_id : null,
      name: name || "Unknown speaker",
    });
  }
  return out.sort((a, b) => a.offset_seconds - b.offset_seconds);
}

function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** The transcript as the model reads it: one numbered line each, with
    when and who. The numbers are how it points back at a line. */
export function transcriptForModel(lines: TranscriptLine[]): string {
  return lines.map((l, i) => `[${i}] ${clock(l.offset_seconds)} ${l.name}: ${l.text}`).join("\n");
}

/** Too little was said to look for claims in. */
export const MIN_LINES = 4;

/** At most one claim for every two minutes of talk, between 3 and 20:
    enough to follow a recording along, few enough that each one counts. */
export function claimBudget(lines: TranscriptLine[]): number {
  if (lines.length < MIN_LINES) return 0;
  const span = lines[lines.length - 1].end_seconds - lines[0].offset_seconds;
  return Math.max(3, Math.min(20, Math.round(span / 120)));
}

/** A claim, placed: where it is in the recording, whose it is, and what
    to look it up under (lib/factCheck/wikipedia). */
export interface PlacedClaim {
  offset_seconds: number;
  end_seconds: number;
  speaker_id: string | null;
  quote: string;
  claim: string;
  search_terms: string[];
}

/** At most two short search terms, as the model gave them. */
function readTerms(raw: unknown): string[] {
  if (!Array.isArray(raw)) return typeof raw === "string" && raw.trim() ? [raw.trim().slice(0, 80)] : [];
  return raw
    .filter((t): t is string => typeof t === "string" && !!t.trim())
    .map((t) => t.replace(/\s+/g, " ").trim().slice(0, 80))
    .slice(0, 2);
}

const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function words(s: string, n: number): string {
  const w = s.split(/\s+/).filter(Boolean);
  return w.length > n ? `${w.slice(0, n).join(" ")}…` : w.join(" ");
}

/** The model's picks, kept only where they point at real lines: each is
    timed from its first line and given to that line's speaker. A quote
    that isn't in those lines is replaced by the lines themselves — the
    card shows what the transcript has, never the model's version of it.
    Repeats go, the budget holds. */
export function placeClaims(raw: unknown, lines: TranscriptLine[], budget: number): PlacedClaim[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { claims?: unknown }).claims) ? ((raw as { claims: unknown[] }).claims as Record<string, unknown>[]) : [];
  const seen = new Set<string>();
  const out: PlacedClaim[] = [];
  for (const c of list) {
    if (!c || typeof c.claim !== "string") continue;
    const from = Number(c.line);
    if (!Number.isInteger(from) || from < 0 || from >= lines.length) continue;
    const lastRaw = Number(c.last_line);
    const to = Math.min(lines.length - 1, from + 3, Number.isInteger(lastRaw) && lastRaw >= from ? lastRaw : from);
    const claim = c.claim.replace(/\s+/g, " ").trim().slice(0, 300);
    if (claim.length < 8) continue;
    const key = squash(claim);
    if (seen.has(key)) continue;
    const said = lines.slice(from, to + 1).map((l) => l.text).join(" ");
    const quote = typeof c.quote === "string" ? c.quote.replace(/\s+/g, " ").trim() : "";
    const quoteHolds = quote.length >= 6 && squash(said).includes(squash(quote));
    seen.add(key);
    out.push({
      offset_seconds: lines[from].offset_seconds,
      end_seconds: Math.max(lines[to].end_seconds, lines[from].offset_seconds + 2),
      speaker_id: lines[from].user_id,
      quote: quoteHolds ? words(quote, 60) : words(said, 40),
      claim,
      search_terms: readTerms(c.search),
    });
  }
  return out.sort((a, b) => a.offset_seconds - b.offset_seconds).slice(0, Math.max(0, budget));
}

/* ── verdicts ─────────────────────────────────────────────────────── */

/** Below this the model isn't sure enough to say "checks out", "false"
    or "misleading" next to someone's name: it says "unclear". */
export const SURE_ENOUGH = 0.6;

/** No source, no verdict: a claim none of the passages settle is
    "unclear", whatever the model remembers. */
export const NEEDS_SOURCE = true;

export interface CheckedClaim {
  id: string;
  verdict: Verdict;
  confidence: number;
  explanation: string;
  sources: FactSource[];
}

/** The last JSON object in a reply that may have words around it. */
export function lastJson(text: string): unknown {
  const tries: string[] = [];
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  if (fenced.length) tries.push(fenced[fenced.length - 1]);
  tries.push(text);
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first >= 0 && last > first) tries.push(text.slice(first, last + 1));
  for (const t of tries) {
    try {
      return JSON.parse(t.trim());
    } catch {
      /* the next way */
    }
  }
  return null;
}

/** An address as the search saw it, for comparing: no fragment, no
    trailing slash, the host in lower case. */
export function sameUrl(url: string): string {
  try {
    const u = new URL(url.trim());
    u.hash = "";
    u.hostname = u.hostname.toLowerCase();
    return u.toString().replace(/\/$/, "");
  } catch {
    return url.trim();
  }
}

const FALLBACK_EXPLANATION: Record<Verdict, string> = {
  true: "This matches what reliable sources report.",
  misleading: "This leaves out context that changes what it means.",
  false: "Reliable sources say otherwise.",
  unclear: "The sources found don't settle this either way.",
};

/** The model's verdicts for the claims it was given (by id), kept to what
    can be shown: a known verdict, sure enough and resting on a source or
    else "unclear", a short explanation, and at most three sources — only
    the passages it was given (`passages`, by their ids "S1"…; a source
    given as an address is matched to a passage's too). */
export function readChecks(raw: unknown, ids: string[], passages: Map<string, FactSource>): CheckedClaim[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { checks?: unknown }).checks) ? ((raw as { checks: unknown[] }).checks as Record<string, unknown>[]) : [];
  const byUrl = new Map([...passages.values()].map((p) => [sameUrl(p.url), p]));
  const wanted = new Set(ids);
  const out = new Map<string, CheckedClaim>();
  for (const c of list) {
    if (!c || typeof c.id !== "string" || !wanted.has(c.id) || out.has(c.id)) continue;
    const confidence = Math.max(0, Math.min(1, Number(c.confidence) || 0));
    const sources: FactSource[] = [];
    const used = new Set<string>();
    for (const s of Array.isArray(c.sources) ? (c.sources as unknown[]) : []) {
      const ref = typeof s === "string" ? s.trim() : s && typeof s === "object" && typeof (s as { id?: unknown }).id === "string" ? ((s as { id: string }).id) : s && typeof s === "object" && typeof (s as { url?: unknown }).url === "string" ? (s as { url: string }).url : "";
      const page = passages.get(ref.toUpperCase()) ?? byUrl.get(sameUrl(ref));
      if (!page || used.has(page.url)) continue;
      used.add(page.url);
      sources.push({ title: (page.title || hostOf(page.url)).slice(0, 160), url: page.url });
      if (sources.length === 3) break;
    }
    let verdict: Verdict = isVerdict(c.verdict) ? c.verdict : "unclear";
    if (verdict !== "unclear" && confidence < SURE_ENOUGH) verdict = "unclear";
    /* A verdict with nothing under it: what the model said rests on its
       memory, so none of that is shown either. */
    const unsupported = verdict !== "unclear" && NEEDS_SOURCE && sources.length === 0;
    if (unsupported) verdict = "unclear";
    const said = unsupported ? "" : typeof c.explanation === "string" ? c.explanation.replace(/\s+/g, " ").trim() : "";
    out.set(c.id, {
      id: c.id,
      verdict,
      confidence,
      explanation: (said || FALLBACK_EXPLANATION[verdict]).slice(0, 420),
      sources,
    });
  }
  return ids.map((id) => out.get(id)).filter((c): c is CheckedClaim => !!c);
}
