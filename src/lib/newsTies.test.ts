import { describe, expect, it } from "vitest";
import { questionsFor, roomsFor, sameWords, type AskedTopic, type RoomRow, type TopicLine } from "./newsTies";

const story = {
  headline: "EU moves to fine carriers that overbook",
  url: "https://example.org/eu-overbooking",
  motions: [
    { shape: "policy" as const, text: "Should the EU fine carriers that overbook?" },
    { shape: "judgment" as const, text: "Is overbooking fair to passengers?" },
  ],
};
const line = (question: string, n: number, extra: Partial<TopicLine> = {}): TopicLine =>
  ({ id: `t-${question.length}`, question, queue_count: n, pro_count: n, con_count: 0, ...extra });
const room = (motion: string, extra: Partial<RoomRow> = {}): RoomRow => ({ id: `r-${motion.length}-${extra.status ?? "live"}`, motion, status: "live", viewer_count: 0, ...extra });

describe("the questions on a story", () => {
  it("are the drafted ones, each with whoever is waiting on it", () => {
    const got = questionsFor(story, [line("should the EU fine carriers  that overbook?", 2, { pro_count: 1, con_count: 1 })], []);
    expect(got).toEqual([
      { text: "Should the EU fine carriers that overbook?", shape: "policy", topicId: "t-43", waiting: 2, pro: 1, con: 1, mine: false },
      { text: "Is overbooking fair to passengers?", shape: "judgment", topicId: null, waiting: 0, pro: 0, con: 0, mine: false },
    ]);
  });
  it("know the standing topic of a question nobody is waiting on any more", () => {
    const asked: AskedTopic[] = [{ id: "t-old", question: "Is overbooking fair to passengers?", source_url: story.url }];
    expect(questionsFor(story, [], asked)[1].topicId).toBe("t-old");
  });
  it("include a reader's own question from the same article while someone waits on it", () => {
    const asked: AskedTopic[] = [
      { id: "t-own", question: "Should airlines pay cash when they bump a passenger?", source_url: story.url },
      { id: "t-idle", question: "Should overbooking be banned outright?", source_url: story.url },
      { id: "t-else", question: "Should rail fares be capped?", source_url: "https://example.org/other" },
    ];
    const lines = [
      { id: "t-own", question: "Should airlines pay cash when they bump a passenger?", queue_count: 1, pro_count: 1, con_count: 0 },
      { id: "t-else", question: "Should rail fares be capped?", queue_count: 3, pro_count: 2, con_count: 1 },
    ];
    expect(questionsFor(story, lines, asked).map((q) => [q.text, q.shape, q.waiting])).toEqual([
      ["Should the EU fine carriers that overbook?", "policy", 0],
      ["Is overbooking fair to passengers?", "judgment", 0],
      ["Should airlines pay cash when they bump a passenger?", null, 1],
    ]);
  });
  it("say when the reader is one of the people waiting", () => {
    const got = questionsFor(story, [line("Is overbooking fair to passengers?", 1, { am_queued: true })], []);
    expect(got.map((q) => q.mine)).toEqual([false, true]);
  });
  it("are none for a story with nothing drafted", () => {
    expect(questionsFor({ headline: "Storm closes ports", url: null }, [line("Should the EU fine carriers that overbook?", 4)], [])).toEqual([]);
  });
});

describe("the rooms about a story", () => {
  it("are the ones whose motion is its headline, one of its questions, or a question asked from it", () => {
    const asked: AskedTopic[] = [{ id: "t-own", question: "Should airlines pay cash when they bump a passenger?", source_url: story.url }];
    const rooms = [
      room("EU moves to fine carriers that overbook", { viewer_count: 3 }),
      room("is overbooking fair to passengers?", { viewer_count: 9 }),
      room("Should airlines pay cash when they bump a passenger?", { viewer_count: 1 }),
      room("Should rail fares be capped?", { viewer_count: 50 }),
    ];
    expect(roomsFor(story, rooms, asked).map((r) => [r.motion, r.watching])).toEqual([
      ["is overbooking fair to passengers?", 9],
      ["EU moves to fine carriers that overbook", 3],
      ["Should airlines pay cash when they bump a passenger?", 1],
    ]);
  });
  it("put live rooms before recordings, and newer recordings first", () => {
    const rec = (ended: string, extra: Partial<RoomRow> = {}) =>
      room(story.headline, { id: `rec-${ended}`, status: "ended", recording_url: "https://r/x.m3u8", recording_started_at: "2026-12-13T10:00:00Z", recording_ended_at: ended, ...extra });
    const got = roomsFor(story, [rec("2026-12-13T10:34:20Z"), rec("2026-12-13T11:05:00Z"), room(story.headline, { viewer_count: 2 })], []);
    expect(got.map((r) => [r.live, r.minutes])).toEqual([[true, null], [false, 65], [false, 34]]);
  });
  it("leave out a recording nobody can watch", () => {
    const base = { status: "ended", recording_ended_at: "2026-12-13T11:00:00Z" };
    const rooms = [
      room(story.headline, { ...base, id: "none", recording_url: null }),
      room(story.headline, { ...base, id: "pending", recording_url: "u", recording_visibility: "pending" }),
      room(story.headline, { ...base, id: "private", recording_url: "u", recording_visibility: "private" }),
      room(story.headline, { ...base, id: "deleted", recording_url: "u", recording_deleted_at: "2026-12-13T12:00:00Z" }),
      room(story.headline, { ...base, id: "posted", recording_url: "u", recording_visibility: "posted" }),
      room(story.headline, { ...base, id: "older", recording_url: "u", recording_visibility: null, recording_ended_at: "2026-12-12T11:00:00Z" }),
      room(story.headline, { id: "scheduled", status: "scheduled" }),
    ];
    expect(roomsFor(story, rooms, []).map((r) => r.id)).toEqual(["posted", "older"]);
  });
  it("match nothing on an empty motion", () => {
    expect(roomsFor({ headline: "", url: null }, [room(""), { id: "x", motion: null, status: "live" }], [])).toEqual([]);
  });
});

describe("sameWords", () => {
  it("ignores case and spacing, nothing else", () => {
    expect(sameWords("  Should  the EU\nfine carriers? ")).toBe("should the eu fine carriers?");
    expect(sameWords("Should the EU fine carriers")).not.toBe(sameWords("Should the EU fine carriers?"));
    expect(sameWords(null)).toBe("");
  });
});
