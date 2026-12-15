import { describe, expect, it } from "vitest";
import { filmShare, filmWords, readFilmProgress, type FilmProgress, type FilmStage } from "./progress";

const p = (stage: FilmStage, seconds: number, length = 23): FilmProgress => ({ stage, seconds, length });

describe("how much of a vertical video is done", () => {
  it("only ever goes up, through the stages in their order, and never says done", () => {
    const steps = [
      ...[0, 5, 15, 60, 600].map((s) => p("starting", s)),
      ...[0, 5, 12, 23, 40].map((s) => p("filming", s)),
      ...[0, 2, 10, 600].map((s) => p("saving", s)),
    ].map(filmShare);
    for (let i = 1; i < steps.length; i++) expect(steps[i], `step ${i}`).toBeGreaterThanOrEqual(steps[i - 1]);
    expect(steps[0]).toBe(0);
    expect(steps[steps.length - 1]).toBeLessThan(1);
  });

  it("follows the clip while it is filmed", () => {
    expect(filmShare(p("filming", 15, 30))).toBeCloseTo(0.55, 5);
    expect(filmShare(p("filming", 45, 90))).toBeCloseTo(0.55, 5);
  });

  it("is said in words", () => {
    expect(filmWords(p("starting", 4))).toBe("Getting the recorder ready");
    expect(filmWords(p("filming", 12.7))).toBe("Filming, 12 of 23 s");
    expect(filmWords(p("filming", 90))).toBe("Filming, 23 of 23 s");
    expect(filmWords(p("saving", 1))).toBe("Saving the video");
  });

  it("is read defensively", () => {
    expect(readFilmProgress({ stage: "filming", seconds: 3, length: 23 })).toEqual(p("filming", 3));
    expect(readFilmProgress({ stage: "filming", seconds: -3, length: 23 })).toEqual(p("filming", 0));
    for (const bad of [null, undefined, "filming", {}, { stage: "done", seconds: 1, length: 2 }, { stage: "filming", length: 2 }, { stage: "filming", seconds: 1, length: 0 }]) {
      expect(readFilmProgress(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});
