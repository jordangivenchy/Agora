import { describe, expect, it } from "vitest";
import { sampleFactChecks } from "./sample";
import { VERDICTS } from "./verdicts";

describe("sampleFactChecks", () => {
  it("puts one of each verdict on real moments, with whoever was speaking", () => {
    const lines = Array.from({ length: 20 }, (_, i) => ({ offset_seconds: 10 + i * 30, user_id: i % 2 ? "bo" : "ada" }));
    const checks = sampleFactChecks([{ offset_seconds: null, user_id: "x" }, ...lines]);
    expect(new Set(checks.map((c) => c.verdict))).toEqual(new Set(VERDICTS));
    expect(checks.map((c) => c.offset_seconds)).toEqual([70, 190, 310, 430, 550]);
    expect(checks.map((c) => c.speaker_id)).toEqual(["ada", "ada", "ada", "ada", "ada"]);
    expect(new Set(checks.map((c) => c.id)).size).toBe(5);
  });

  it("spaces them out on a short transcript, or none at all", () => {
    expect(sampleFactChecks([{ offset_seconds: 5, user_id: "ada" }]).map((c) => [c.offset_seconds, c.speaker_id])).toEqual([
      [5, "ada"], [29, "ada"], [53, "ada"], [77, "ada"], [101, "ada"],
    ]);
    expect(sampleFactChecks([]).map((c) => c.offset_seconds)).toEqual([8, 32, 56, 80, 104]);
  });

  it("leaves out lines said after the recorder stopped", () => {
    const lines = Array.from({ length: 20 }, (_, i) => ({ offset_seconds: i * 15, user_id: "ada" }));
    const recording = { recording_started_at: "2026-11-15T10:00:00Z", recording_ended_at: "2026-11-15T10:02:30Z" };
    const checks = sampleFactChecks(lines, recording);
    expect(Math.max(...checks.map((c) => c.offset_seconds))).toBeLessThanOrEqual(144);
    expect(sampleFactChecks(lines, { recording_started_at: null, recording_ended_at: null }).at(-1)!.offset_seconds).toBe(270);
  });
});
