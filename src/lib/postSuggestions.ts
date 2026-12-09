/* What a personal post suggests, beside it (PostSuggestions): accounts
   and communities drawn from the post itself. The reading of the post
   (who it mentions, which words carry it) and the ranking live here so
   they can be tested without a database. */

/** Words too common to say what a post is about. */
const STOP = new Set(
  `about above after again against all also although always among another any anyone anything are aren't around because been before being
  below between both but can can't cannot could couldn't did didn't does doesn't doing don't down during each either else even ever every
  everyone everything few for from further get gets getting got had hadn't has hasn't have haven't having he'd he'll he's her here here's
  hers herself him himself his how how's i'd i'll i'm i've into isn't it's its itself just know last least less let let's like little
  look made make many may maybe might more most much must mustn't myself need never next nobody none nor not nothing now off often once
  one only onto other others ought our ours ourselves out over own people per really right said same say says see seem seems shall
  shan't she'd she'll she's should shouldn't since some someone something still such sure take than that that's the their theirs them
  themselves then there there's these they they'd they'll they're they've thing things think this those though through thus till too
  under until upon very via want was wasn't way we'd we'll we're we've well were weren't what what's when when's where where's whether
  which while who who's whom whose why why's will with within without won't would wouldn't yeah yes yet you you'd you'll you're you've
  your yours yourself yourselves going gonna wanna gotta lol lmao omg literally actually today tomorrow yesterday`.split(/\s+/),
);

/** The handles a post mentions (@name), lower-cased, first mention
    first, each once. Addresses (name@site) and the site's own links
    aren't mentions. */
export function mentionedHandles(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(^|[^\w@/.])@([a-z0-9_]{2,30})\b/gi)) {
    const h = m[2].toLowerCase();
    if (!out.includes(h)) out.push(h);
  }
  return out;
}

/** The words that say what a post is about, best first: repeated ones,
    then ones from the title, then longer ones. Links, mentions, picture
    markup and common words are left out. */
export function postKeywords(title: string, body: string | null, limit = 5): string[] {
  const clean = (s: string) => s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")          // pictures
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")        // links: keep their words
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/(^|\s)@[a-z0-9_]+/gi, " ");
  const words = (s: string) => (clean(s).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [])
    .map((w) => w.replace(/['’-]+$/, "").replace(/’/g, "'"))
    .filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w));
  const inTitle = new Set(words(title));
  const count = new Map<string, number>();
  for (const w of [...words(title), ...words(body ?? "")]) count.set(w, (count.get(w) ?? 0) + 1);
  return [...count.keys()]
    .sort((a, b) =>
      (count.get(b)! - count.get(a)!)
      || (Number(inTitle.has(b)) - Number(inTitle.has(a)))
      || (b.length - a.length)
      || a.localeCompare(b))
    .slice(0, limit);
}

/** The first of a post's words a community's name or description
    contains, for the line under it ("Talks about …"); null when the
    match came from elsewhere (the database's own word forms). */
export function matchedWord(keywords: readonly string[], ...texts: Array<string | null | undefined>): string | null {
  const hay = texts.filter(Boolean).join(" ").toLowerCase();
  return keywords.find((k) => new RegExp(`(^|[^\\p{L}\\p{N}])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(hay)) ?? null;
}

export type Pick<T> = { item: T; reason: string };

/** Candidates from each source in order of how closely they come from
    the post, each kept once (at its first, closest source), skipping the
    excluded ids, up to the limit. */
export function mergePicks<T extends { id: string }>(
  sources: ReadonlyArray<ReadonlyArray<Pick<T>>>,
  exclude: ReadonlySet<string>,
  limit: number,
): Pick<T>[] {
  const seen = new Set<string>();
  const out: Pick<T>[] = [];
  for (const source of sources) {
    for (const p of source) {
      if (out.length >= limit) return out;
      if (exclude.has(p.item.id) || seen.has(p.item.id)) continue;
      seen.add(p.item.id);
      out.push(p);
    }
  }
  return out;
}
