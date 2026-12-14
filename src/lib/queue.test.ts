import { beforeEach, describe, expect, it } from "vitest";
import { collapseQueue, openQueue, pickMotion, queueSnapshot, unpickMotion } from "./queue";

const story = { headline: "EU moves to fine carriers that overbook", summary: null, category: "business" };

describe("a question picked from a story", () => {
  beforeEach(() => collapseQueue());

  it("opens ready to take a side, with its line", () => {
    openQueue({ id: null, question: "Should the EU fine carriers that overbook?", topicKey: "economics", queueCount: 2, proCount: 1, conCount: 1, sourceUrl: "https://example.org/a", story, framed: true });
    const p = queueSnapshot().preview!;
    expect([p.question, p.framed, p.queueCount, p.proCount, p.conCount]).toEqual(["Should the EU fine carriers that overbook?", true, 2, 1, 1]);
    expect(queueSnapshot().open).toBe(true);
  });

  it("does not hand its line to the next question picked", () => {
    openQueue({ id: "topic-1", question: "Should the EU fine carriers that overbook?", topicKey: "economics", queueCount: 2, proCount: 1, conCount: 1, sourceUrl: "https://example.org/a", story, framed: true });
    unpickMotion();
    let p = queueSnapshot().preview!;
    expect([p.id, p.question, p.framed, p.queueCount, p.proCount, p.conCount]).toEqual([null, story.headline, false, 0, undefined, undefined]);
    pickMotion("Is overbooking fair to passengers?");
    p = queueSnapshot().preview!;
    expect([p.id, p.question, p.framed, p.queueCount]).toEqual([null, "Is overbooking fair to passengers?", true, 0]);
    expect(p.sourceUrl).toBe("https://example.org/a");
  });

  it("leaves a standing topic, which has no story to go back to, as it is", () => {
    openQueue({ id: "topic-2", question: "Should college be tuition-free?", topicKey: "economics", queueCount: 3 });
    unpickMotion();
    expect(queueSnapshot().preview).toMatchObject({ id: "topic-2", queueCount: 3 });
  });
});
