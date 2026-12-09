import { describe, expect, it } from "vitest";
import { matchedWord, mentionedHandles, mergePicks, postKeywords } from "./postSuggestions";

describe("mentionedHandles", () => {
  it("finds each @handle once, lower-cased, in order", () => {
    expect(mentionedHandles("@jabdala and @Red, also @jabdala again")).toEqual(["jabdala", "red"]);
  });
  it("leaves out e-mail addresses and links", () => {
    expect(mentionedHandles("mail me at jo@example.com or see https://x.com/@someone")).toEqual([]);
  });
  it("needs at least two characters", () => {
    expect(mentionedHandles("@a @ab")).toEqual(["ab"]);
  });
});

describe("postKeywords", () => {
  it("puts repeated words first, then title words, then longer ones", () => {
    expect(postKeywords("Climate policy", "Climate change is real. The policy debate about climate matters.", 4))
      .toEqual(["climate", "policy", "matters", "change"]);
  });
  it("skips links, mentions, pictures, numbers and common words", () => {
    expect(postKeywords("blud clot", "@jabdala ![gif](https://media.giphy.com/x.gif) see https://example.com 2026 because"))
      .toEqual(["blud", "clot"]);
  });
  it("keeps the words of a link's text", () => {
    expect(postKeywords("", "[Basketball highlights](https://example.com)")).toEqual(["basketball", "highlights"]);
  });
});

describe("matchedWord", () => {
  it("names the first keyword found at the start of a word", () => {
    expect(matchedWord(["chess", "debate"], "Debate Club", "We argue about things")).toBe("debate");
  });
  it("doesn't match inside another word", () => {
    expect(matchedWord(["art"], "Smart people", "Partying")).toBeNull();
  });
});

describe("mergePicks", () => {
  const p = (id: string, reason: string) => ({ item: { id }, reason });
  it("keeps each candidate at its first source, skipping excluded ones, up to the limit", () => {
    const out = mergePicks([[p("a", "mentioned"), p("me", "mentioned")], [p("a", "replied"), p("b", "replied")], [p("c", "popular"), p("d", "popular")]], new Set(["me"]), 3);
    expect(out.map((x) => `${x.item.id}:${x.reason}`)).toEqual(["a:mentioned", "b:replied", "c:popular"]);
  });
});
