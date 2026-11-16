import { describe, expect, it } from "vitest";
import { checksByLine, quoteRange } from "./inline";

describe("quoteRange", () => {
  const line = "So we're in 29 schools, 75,000 members. People stay longer.";
  it("finds the quoted words whatever the case, spacing and punctuation", () => {
    const r = quoteRange(line, "we're in 29  Schools 75,000");
    expect(r && line.slice(r.start, r.end)).toBe("we're in 29 schools, 75,000");
  });
  it("finds nothing for words that aren't there, or a one-word quote", () => {
    expect(quoteRange(line, "in 30 schools")).toBeNull();
    expect(quoteRange(line, "schools")).toBeNull();
    expect(quoteRange(line, "")).toBeNull();
  });
});

describe("checksByLine", () => {
  const lines = [
    { id: "a", offset_seconds: 10, content: "Hello everyone." },
    { id: "b", offset_seconds: 20, content: "The tower was finished in" },
    { id: "c", offset_seconds: 24, content: "1889 for the World's Fair, and the wall is visible from the Moon." },
    { id: "d", offset_seconds: null, content: "untimed" },
    { id: "e", offset_seconds: 60, content: "Bye." },
  ];
  it("puts a check on the line it was said in", () => {
    const m = checksByLine(lines, [{ offset_seconds: 20, quote: "", id: 1 }, { offset_seconds: 61, quote: "", id: 2 }]);
    expect(m.get("b")?.map((c) => c.id)).toEqual([1]);
    expect(m.get("e")?.map((c) => c.id)).toEqual([2]);
  });
  it("moves it to a line just after when that is where the quote is", () => {
    const m = checksByLine(lines, [{ offset_seconds: 20, quote: "visible from the moon", id: 3 }]);
    expect(m.get("c")?.map((c) => c.id)).toEqual([3]);
    expect(m.has("b")).toBe(false);
  });
  it("puts a check from before the first line on it, and keeps order", () => {
    const m = checksByLine(lines, [{ offset_seconds: 2, quote: "", id: 4 }, { offset_seconds: 5, quote: "", id: 5 }]);
    expect(m.get("a")?.map((c) => c.id)).toEqual([4, 5]);
    expect(checksByLine([], [{ offset_seconds: 1, quote: "", id: 6 }]).size).toBe(0);
  });
});
