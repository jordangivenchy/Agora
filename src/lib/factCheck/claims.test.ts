import { describe, expect, it } from "vitest";
import { claimBudget, lastJson, placeClaims, readChecks, readTranscript, sameUrl, transcriptForModel, SURE_ENOUGH } from "./claims";
import { currentCheck, readFactChecks } from "./verdicts";

const raw = [
  { offset_seconds: 12.4, end_seconds: 18, text: "Thanks for coming.", user_id: "u1", username: "ada", display_name: "Ada" },
  { offset_seconds: 20, end_seconds: 31.5, text: "Unemployment  fell to 3.4 percent in January 2023, the lowest since 1969.", user_id: "u1", username: "ada", display_name: "Ada" },
  { offset_seconds: 33, end_seconds: 40, text: "That's not what the data says.", user_id: "u2", username: "bo", display_name: null },
  { offset_seconds: 41, end_seconds: 52, text: "The Eiffel Tower is in Berlin and was finished in 1889.", user_id: null, username: null, display_name: null },
  { offset_seconds: 600, end_seconds: 610, text: "Anyway.", user_id: "u2", username: "bo", display_name: null },
];

describe("readTranscript", () => {
  it("reads the stored lines in order, with a name for each", () => {
    const lines = readTranscript([...raw].reverse().concat([{ text: "" } as never, null as never]));
    expect(lines.map((l) => l.offset_seconds)).toEqual([12.4, 20, 33, 41, 600]);
    expect(lines[1].text).toBe("Unemployment fell to 3.4 percent in January 2023, the lowest since 1969.");
    expect(lines.map((l) => l.name)).toEqual(["Ada", "Ada", "bo", "Unknown speaker", "bo"]);
  });

  it("numbers each line with its time and speaker for the model", () => {
    const text = transcriptForModel(readTranscript(raw));
    expect(text.split("\n")[1]).toBe("[1] 0:20 Ada: Unemployment fell to 3.4 percent in January 2023, the lowest since 1969.");
    expect(text.split("\n")[4]).toBe("[4] 10:00 bo: Anyway.");
  });
});

describe("claimBudget", () => {
  it("gives one claim for every two minutes, between 3 and 20", () => {
    const lines = readTranscript(raw);
    expect(claimBudget(lines)).toBe(5); // 12.4 s to 610 s
    expect(claimBudget(lines.slice(0, 4))).toBe(3);
    expect(claimBudget(lines.slice(0, 3))).toBe(0);
    const long = Array.from({ length: 50 }, (_, i) => ({ offset_seconds: i * 200, end_seconds: i * 200 + 5, text: "x", user_id: null, name: "n" }));
    expect(claimBudget(long)).toBe(20);
  });
});

describe("placeClaims", () => {
  const lines = readTranscript(raw);

  it("times a claim from its line, gives it to that line's speaker, and keeps a quote that is really there", () => {
    const placed = placeClaims(
      { claims: [{ line: 1, last_line: 1, quote: "fell to 3.4 percent in January 2023", claim: "US unemployment fell to 3.4% in January 2023, the lowest since 1969.", search: ["Unemployment in the United States", " ", "x", "too many"] }] },
      lines,
      5
    );
    expect(placed).toEqual([
      {
        offset_seconds: 20,
        end_seconds: 31.5,
        speaker_id: "u1",
        quote: "fell to 3.4 percent in January 2023",
        claim: "US unemployment fell to 3.4% in January 2023, the lowest since 1969.",
        search_terms: ["Unemployment in the United States", "x"],
      },
    ]);
    expect(placeClaims({ claims: [{ line: 1, last_line: 1, quote: "", claim: "A claim with one search.", search: "Eiffel Tower" }] }, lines, 5)[0].search_terms).toEqual(["Eiffel Tower"]);
  });

  it("shows the transcript's own words when the quote isn't in the lines", () => {
    const [c] = placeClaims({ claims: [{ line: 3, last_line: 3, quote: "the Eiffel Tower stands in Munich", claim: "The Eiffel Tower is in Berlin." }] }, lines, 5);
    expect(c.quote).toBe("The Eiffel Tower is in Berlin and was finished in 1889.");
    expect(c.speaker_id).toBeNull();
  });

  it("drops picks that point nowhere, repeats, and anything past the budget", () => {
    const placed = placeClaims(
      {
        claims: [
          { line: 9, last_line: 9, quote: "x", claim: "A claim on a line that isn't there." },
          { line: 1, last_line: 0, quote: "", claim: "Unemployment fell to 3.4 percent." },
          { line: 2, last_line: 2, quote: "", claim: "unemployment fell to 3.4 percent" },
          { line: 3, last_line: 99, quote: "", claim: "The Eiffel Tower was finished in 1889." },
          { line: 0, last_line: 0, quote: "", claim: "short" },
        ],
      },
      lines,
      2
    );
    expect(placed.map((p) => p.claim)).toEqual(["Unemployment fell to 3.4 percent.", "The Eiffel Tower was finished in 1889."]);
    // last_line before line is read as line; past the end it stops at the last line within three
    expect(placed[0].end_seconds).toBe(31.5);
    expect(placed[1].end_seconds).toBe(610);
    expect(placeClaims({ nope: true }, lines, 5)).toEqual([]);
    expect(placeClaims({ claims: [{ line: 1, last_line: 1, quote: "", claim: "Unemployment fell to 3.4 percent." }] }, lines, 0)).toEqual([]);
  });
});

describe("lastJson", () => {
  it("finds the JSON at the end of a reply with words around it", () => {
    expect(lastJson('Here you go.\n```json\n{"checks":[{"id":"a"}]}\n```')).toEqual({ checks: [{ id: "a" }] });
    expect(lastJson('{"checks":[]}')).toEqual({ checks: [] });
    expect(lastJson('I checked them. {"checks": [1]} Done.')).toEqual({ checks: [1] });
    expect(lastJson("no json here")).toBeNull();
  });
});

describe("readChecks", () => {
  const unemployment = { title: "Unemployment in the United States", url: "https://en.wikipedia.org/wiki/Unemployment_in_the_United_States" };
  const eiffel = { title: "Eiffel Tower", url: "https://en.wikipedia.org/wiki/Eiffel_Tower" };
  const passages = new Map([
    ["S1", unemployment],
    ["S2", eiffel],
  ]);

  it("keeps known verdicts, with only the passages it was given as sources", () => {
    const checks = readChecks(
      {
        checks: [
          { id: "c1", verdict: "true", confidence: 0.92, explanation: "  The rate was 3.4% in January 2023.  ", sources: ["S1", "S9", "s1"] },
          { id: "c2", verdict: "false", confidence: 0.95, explanation: "It is in Paris.", sources: [{ url: "https://en.wikipedia.org/wiki/Eiffel_Tower#History" }] },
          { id: "stranger", verdict: "false", confidence: 1, explanation: "Not asked for.", sources: ["S2"] },
        ],
      },
      ["c1", "c2", "c3"],
      passages
    );
    expect(checks).toEqual([
      { id: "c1", verdict: "true", confidence: 0.92, explanation: "The rate was 3.4% in January 2023.", sources: [unemployment] },
      { id: "c2", verdict: "false", confidence: 0.95, explanation: "It is in Paris.", sources: [eiffel] },
    ]);
  });

  it("says unclear when the model isn't sure enough, names no verdict it knows, or has no source", () => {
    const [low, odd, bare] = readChecks(
      {
        checks: [
          { id: "a", verdict: "false", confidence: SURE_ENOUGH - 0.01, explanation: "", sources: ["S1"] },
          { id: "b", verdict: "pants on fire", confidence: 0.99, sources: ["S1"] },
          { id: "c", verdict: "false", confidence: 0.99, explanation: "From memory: it was 1887.", sources: [] },
        ],
      },
      ["a", "b", "c"],
      passages
    );
    expect(low.verdict).toBe("unclear");
    expect(low.explanation).toBe("The sources found don't settle this either way.");
    expect(odd.verdict).toBe("unclear");
    // nothing under it: neither the verdict nor what the model remembered is shown
    expect(bare).toEqual({ id: "c", verdict: "unclear", confidence: 0.99, explanation: "The sources found don't settle this either way.", sources: [] });
    expect(readChecks(null, ["a"], passages)).toEqual([]);
  });

  it("compares addresses without fragments or trailing slashes", () => {
    expect(sameUrl("https://EN.wikipedia.org/wiki/X/#top")).toBe("https://en.wikipedia.org/wiki/X");
  });
});

describe("readFactChecks and currentCheck", () => {
  const rows = readFactChecks([
    { id: "b", offset_seconds: 100, end_seconds: 104, speaker_id: null, quote: "q", claim: "c", verdict: "false", explanation: " ", sources: [{ url: "https://www.nature.com/x" }, { url: "javascript:alert(1)" }] },
    { id: "a", offset_seconds: 20, end_seconds: 0, speaker_id: "u1", quote: "q", claim: "c", verdict: "true", explanation: "Right.", sources: null },
    { id: "hidden", offset_seconds: 30, end_seconds: 40, verdict: null },
  ]);

  it("reads only checked rows, in time order, with safe sources", () => {
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(rows[0].end_seconds).toBe(26);
    expect(rows[1].explanation).toBeNull();
    expect(rows[1].sources).toEqual([{ url: "https://www.nature.com/x", title: "nature.com" }]);
  });

  it("shows a check from its moment until a little after", () => {
    expect(currentCheck(rows, 10)).toBeNull();
    expect(currentCheck(rows, 20)?.id).toBe("a");
    expect(currentCheck(rows, 39)?.id).toBe("a");
    expect(currentCheck(rows, 41)).toBeNull();
    expect(currentCheck(rows, 103)?.id).toBe("b");
    // the video starts 5 s after the stored frame
    expect(currentCheck(rows, 24, (x) => x + 5)).toBeNull();
    expect(currentCheck(rows, 25, (x) => x + 5)?.id).toBe("a");
  });
});
