/* The evidence a claim is checked against: Wikipedia, through its free
   public API (no key, no cost). For each claim, the article titles its
   search terms find, then those articles' text, of which only the
   paragraphs that talk about the claim are kept — the lead, and the
   ones sharing its words and its numbers. Every passage carries its
   article's address, which is what a fact check links to.

   Recent news is often not there yet: such a claim comes back "unclear"
   rather than being judged from the model's memory. */

export interface Passage {
  /** "S1", "S2"…: how the model points at it. */
  id: string;
  title: string;
  url: string;
  text: string;
}

type Fetch = typeof fetch;

/* Wikimedia asks automated clients to say who they are. */
const HEADERS = { "User-Agent": "AgoraSphere fact checks (https://agorasphere.net)", Accept: "application/json" };

/** Wikipedia's language: the room's own when it has one Wikipedia has. */
export function wikiLang(language: string | null | undefined): string {
  const code = (language ?? "").trim().toLowerCase().split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(code) ? code : "en";
}

export function articleUrl(lang: string, title: string): string {
  return `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
}

const STOP = new Set(
  "the and for that this with from have has had was were are been being not but all any can its into than then them they their there these those which who whom what when where while will would could should about after before over under more most much many some such only also very just like said says say per out our your his her she him one two use used".split(" ")
);

/** The words worth matching on, and the numbers (digits only, so "3.4"
    finds "3.4 percent" and "75,000" finds "75000"). */
export function keyTerms(text: string): { words: Set<string>; numbers: Set<string> } {
  const words = new Set<string>();
  const numbers = new Set<string>();
  for (const raw of text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.,'%-]*/gu) ?? []) {
    const n = raw.replace(/[,%]/g, "").replace(/\.$/, "");
    if (/^\d+(\.\d+)?$/.test(n)) {
      if (n.length >= 2 || Number(n) > 9) numbers.add(n);
      continue;
    }
    const w = raw.replace(/['.,%-]+$/g, "");
    if (w.length >= 3 && !STOP.has(w)) words.add(w.length > 5 ? w.slice(0, 6) : w); // a crude stem
  }
  return { words, numbers };
}

/** What of an article to give the model: its lead, then the paragraphs
    that share most with the claim, in the article's own order, up to
    `max` characters. */
export function bestPassages(article: string, about: string, max = 1800): string {
  const paras = article
    .split(/\n+/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 40 && !/^=+.*=+$/.test(p));
  if (!paras.length) return "";
  const { words, numbers } = keyTerms(about);
  const scored = paras.map((p, i) => {
    const t = keyTerms(p);
    let score = 0;
    for (const w of words) if (t.words.has(w)) score += 1;
    for (const n of numbers) if (t.numbers.has(n)) score += 3;
    return { i, p, score };
  });
  const keep = new Set<number>([0]);
  let used = Math.min(paras[0].length, max);
  for (const s of [...scored].sort((a, b) => b.score - a.score || a.i - b.i)) {
    if (s.score === 0 || keep.has(s.i)) continue;
    if (used + s.p.length > max) continue;
    keep.add(s.i);
    used += s.p.length;
  }
  const out = [...keep].sort((a, b) => a - b).map((i) => paras[i]);
  const text = out.join("\n");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

async function getJson(url: string, fetcher: Fetch, timeoutMs: number): Promise<unknown> {
  const res = await fetcher(url, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  if (!res.ok) throw new Error(`wikipedia_${res.status}`);
  return res.json();
}

/** Titles a search finds, best first. */
export async function searchTitles(query: string, lang: string, limit = 2, fetcher: Fetch = fetch, timeoutMs = 8000): Promise<string[]> {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srprop=&format=json&formatversion=2&srlimit=${limit}&srsearch=${encodeURIComponent(query)}`;
  const data = (await getJson(url, fetcher, timeoutMs)) as { query?: { search?: Array<{ title?: string }> } };
  return (data.query?.search ?? []).map((s) => s.title).filter((t): t is string => !!t);
}

/** An article's text, plain, following redirects. */
export async function articleText(title: string, lang: string, fetcher: Fetch = fetch, timeoutMs = 8000): Promise<{ title: string; text: string } | null> {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exsectionformat=plain&redirects=1&format=json&formatversion=2&titles=${encodeURIComponent(title)}`;
  const data = (await getJson(url, fetcher, timeoutMs)) as { query?: { pages?: Array<{ title?: string; extract?: string; missing?: boolean }> } };
  const page = data.query?.pages?.[0];
  if (!page || page.missing || !page.extract) return null;
  return { title: page.title ?? title, text: page.extract };
}

/** The passages for a batch of claims: each claim's search terms (at
    most two, two articles each), every article read once, and the
    passages the claim can be checked against, numbered across the batch.
    A search that fails costs that claim its evidence, not the batch. */
export async function evidenceFor(
  claims: Array<{ id: string; claim: string; quote: string; search: string[] }>,
  lang: string,
  opts: { fetcher?: Fetch; perArticle?: number } = {}
): Promise<{ passages: Passage[]; byClaim: Map<string, string[]> }> {
  const fetcher = opts.fetcher ?? fetch;
  const titlesByClaim = new Map<string, string[]>();
  await Promise.all(
    claims.map(async (c) => {
      const terms = (c.search.length ? c.search : [c.claim]).slice(0, 2);
      const found: string[] = [];
      for (const t of terms) {
        try {
          for (const title of await searchTitles(t, lang, 2, fetcher)) if (!found.includes(title)) found.push(title);
        } catch {
          /* no evidence from this search */
        }
      }
      titlesByClaim.set(c.id, found.slice(0, 3));
    })
  );
  const articles = new Map<string, { title: string; text: string } | null>();
  const wanted = [...new Set([...titlesByClaim.values()].flat())];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, wanted.length) }, async () => {
      while (next < wanted.length) {
        const title = wanted[next++];
        try {
          articles.set(title, await articleText(title, lang, fetcher));
        } catch {
          articles.set(title, null);
        }
      }
    })
  );
  const passages: Passage[] = [];
  const byClaim = new Map<string, string[]>();
  for (const c of claims) {
    const ids: string[] = [];
    for (const title of titlesByClaim.get(c.id) ?? []) {
      const a = articles.get(title);
      if (!a) continue;
      const text = bestPassages(a.text, `${c.claim} ${c.quote}`, opts.perArticle ?? 1800);
      if (!text) continue;
      const id = `S${passages.length + 1}`;
      passages.push({ id, title: a.title, url: articleUrl(lang, a.title), text });
      ids.push(id);
    }
    byClaim.set(c.id, ids);
  }
  return { passages, byClaim };
}
