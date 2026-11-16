import { describe, expect, it } from "vitest";
import { articleUrl, bestPassages, evidenceFor, keyTerms, wikiLang } from "./wikipedia";

describe("wikiLang and articleUrl", () => {
  it("uses the room's language where it is one, English otherwise", () => {
    expect(wikiLang("fr")).toBe("fr");
    expect(wikiLang("pt-BR")).toBe("pt");
    expect(wikiLang(null)).toBe("en");
    expect(wikiLang("english!")).toBe("en");
  });
  it("addresses an article as Wikipedia does", () => {
    expect(articleUrl("en", "Unemployment in the United States")).toBe("https://en.wikipedia.org/wiki/Unemployment_in_the_United_States");
    expect(articleUrl("en", "AT&T")).toBe("https://en.wikipedia.org/wiki/AT%26T");
  });
});

describe("keyTerms", () => {
  it("keeps the words that matter and the numbers, written either way", () => {
    const t = keyTerms("Unemployment fell to 3.4% — 75,000 members since 1969, and the rest.");
    expect([...t.numbers].sort()).toEqual(["1969", "3.4", "75000"]);
    expect(t.words.has("unempl")).toBe(true);
    expect(t.words.has("the")).toBe(false);
    expect(t.words.has("fell")).toBe(true);
  });
});

describe("bestPassages", () => {
  const article = [
    "The Eiffel Tower is a wrought-iron lattice tower on the Champ de Mars in Paris, France.",
    "== History ==",
    "The design of the tower is attributed to Maurice Koechlin and Émile Nouguier, two senior engineers.",
    "Construction began in January 1887 and was finished on 31 March 1889, in time for the World's Fair.",
    "Gustave Eiffel's company built the tower, which was the tallest man-made structure in the world until 1930.",
    "The tower receives millions of visitors every year and has been painted many times.",
  ].join("\n");

  it("keeps the lead and the paragraphs that share the claim's words and numbers, in order", () => {
    const text = bestPassages(article, "The Eiffel Tower was finished in 1889 in Berlin.", 400);
    const paras = text.split("\n");
    expect(paras[0]).toMatch(/^The Eiffel Tower is a wrought-iron/);
    expect(paras).toContain("Construction began in January 1887 and was finished on 31 March 1889, in time for the World's Fair.");
    expect(text).not.toContain("== History ==");
    expect(text.length).toBeLessThanOrEqual(400);
  });

  it("gives nothing for an empty article", () => {
    expect(bestPassages("", "anything")).toBe("");
  });
});

describe("evidenceFor", () => {
  /** Wikipedia in memory: a search answers titles, a page answers its text. */
  function fakeWiki(pages: Record<string, string>, opts: { failSearch?: string } = {}) {
    const asked: string[] = [];
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      asked.push(url.searchParams.get("srsearch") ?? url.searchParams.get("titles") ?? "");
      expect((init?.headers as Record<string, string>)["User-Agent"]).toMatch(/AgoraSphere/);
      if (url.searchParams.get("list") === "search") {
        const q = url.searchParams.get("srsearch")!;
        if (q === opts.failSearch) return new Response("busy", { status: 503 });
        const titles = Object.keys(pages).filter((t) => t.toLowerCase().includes(q.toLowerCase().split(" ")[0]));
        return Response.json({ query: { search: titles.map((title) => ({ title })) } });
      }
      const title = url.searchParams.get("titles")!;
      return Response.json({ query: { pages: [pages[title] ? { title, extract: pages[title] } : { title, missing: true }] } });
    }) as typeof fetch;
    return { fetcher, asked };
  }

  it("numbers the passages across the batch and says which claim each belongs to", async () => {
    const wiki = fakeWiki({
      "Eiffel Tower": "The Eiffel Tower is a wrought-iron lattice tower in Paris, finished in 1889 for the World's Fair.",
      "Unemployment in the United States": "In January 2023 the unemployment rate was 3.4 percent, the lowest since 1969, according to the Bureau of Labor Statistics.",
    });
    const { passages, byClaim } = await evidenceFor(
      [
        { id: "c1", claim: "The Eiffel Tower was finished in 1889.", quote: "", search: ["Eiffel Tower"] },
        { id: "c2", claim: "Unemployment was 3.4 percent.", quote: "", search: ["Unemployment"] },
        { id: "c3", claim: "Nothing on this.", quote: "", search: ["Zebra crossings"] },
      ],
      "en",
      { fetcher: wiki.fetcher }
    );
    expect(passages.map((p) => [p.id, p.title, p.url])).toEqual([
      ["S1", "Eiffel Tower", "https://en.wikipedia.org/wiki/Eiffel_Tower"],
      ["S2", "Unemployment in the United States", "https://en.wikipedia.org/wiki/Unemployment_in_the_United_States"],
    ]);
    expect(byClaim.get("c1")).toEqual(["S1"]);
    expect(byClaim.get("c2")).toEqual(["S2"]);
    expect(byClaim.get("c3")).toEqual([]);
  });

  it("costs a claim its evidence, not the batch, when a search fails", async () => {
    const wiki = fakeWiki({ "Eiffel Tower": "The Eiffel Tower is a wrought-iron lattice tower in Paris, finished in 1889 for the World's Fair." }, { failSearch: "Broken" });
    const { passages, byClaim } = await evidenceFor(
      [
        { id: "a", claim: "x", quote: "", search: ["Broken"] },
        { id: "b", claim: "The Eiffel Tower was finished in 1889.", quote: "", search: ["Eiffel"] },
      ],
      "en",
      { fetcher: wiki.fetcher }
    );
    expect(byClaim.get("a")).toEqual([]);
    expect(byClaim.get("b")).toEqual(["S1"]);
    expect(passages).toHaveLength(1);
  });
});
