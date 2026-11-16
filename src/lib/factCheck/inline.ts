/* Fact checks in the transcript (Jordan, 2026-11-15): each check sits
   under the line it was said in, and the words it quotes are marked in
   that line. Shared by the site's recording page (DebateReplay) and the
   app's (app/replay/[id]). Pure. */

/** Each check on the line it was said in: the last line that started by
    the check's moment, or a line just after it whose words hold the
    quote (a claim's quote can run into the next line). Keyed by line id;
    checks keep their order. Checks before the first line go on it. */
export function checksByLine<C extends { offset_seconds: number; quote: string }>(
  lines: ReadonlyArray<{ id: string; offset_seconds: number | null; content: string }>,
  checks: ReadonlyArray<C>
): Map<string, C[]> {
  const timed = lines.filter((l): l is typeof l & { offset_seconds: number } => typeof l.offset_seconds === "number");
  const out = new Map<string, C[]>();
  if (!timed.length) return out;
  for (const c of checks) {
    let i = 0;
    for (let k = 0; k < timed.length; k++) if (timed[k].offset_seconds <= c.offset_seconds + 0.01) i = k;
    if (c.quote && !quoteRange(timed[i].content, c.quote)) {
      for (let k = i + 1; k <= Math.min(i + 2, timed.length - 1); k++) {
        if (quoteRange(timed[k].content, c.quote)) { i = k; break; }
      }
    }
    const id = timed[i].id;
    out.set(id, [...(out.get(id) ?? []), c]);
  }
  return out;
}

/** Where the quote is in the line, ignoring case, spacing and the
    punctuation a transcript adds; null when it isn't there. A quote of
    fewer than two words isn't looked for: it would match anywhere. */
export function quoteRange(text: string, quote: string): { start: number; end: number } | null {
  const words = quote.toLowerCase().match(/[\p{L}\p{N}%$€£'’]+/gu) ?? [];
  if (words.length < 2) return null;
  // the line's words, with where each starts and ends in the line
  const found: { w: string; start: number; end: number }[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}%$€£'’]+/gu)) {
    found.push({ w: m[0].toLowerCase(), start: m.index!, end: m.index! + m[0].length });
  }
  outer: for (let i = 0; i + words.length <= found.length; i++) {
    for (let j = 0; j < words.length; j++) if (found[i + j].w !== words[j]) continue outer;
    return { start: found[i].start, end: found[i + words.length - 1].end };
  }
  return null;
}
