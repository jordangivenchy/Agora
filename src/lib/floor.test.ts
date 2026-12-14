import { describe, expect, it } from "vitest";
import { floorAt, floorChanges, isBackchannel, speakingAt, type Turn } from "./floor";

const turn = (id: string | null, from: number, to: number, text?: string): Turn => ({ id, from, to, text });

describe("what does not take the floor", () => {
  it("a word or two of agreement, or a laugh", () => {
    for (const text of ["Yeah.", "yeah, yeah", "Right.", "mm-hm", "Oh wow", "haha", "Okay", "Uh-huh.", "I see"]) {
      expect(isBackchannel(turn("a", 0, 0.6, text)), text).toBe(true);
    }
  });

  it("but a short sentence does", () => {
    for (const text of ["No, that is wrong.", "Yeah but who pays for it?", "Source?", "Germany does."]) {
      expect(isBackchannel(turn("a", 0, 1.2, text)), text).toBe(false);
    }
  });

  it("a sound under a second with nothing said in it", () => {
    expect(isBackchannel(turn("a", 3, 3.6))).toBe(true);
    expect(isBackchannel(turn("a", 3, 5))).toBe(false);
  });
});

describe("when the floor changes hands", () => {
  it("at the start of a turn, and not for the same person twice", () => {
    const turns = [turn("a", 0, 4, "College should be free for everyone."), turn("a", 4.2, 7, "It pays for itself."), turn("b", 7.5, 12, "That depends what you count.")];
    expect(floorChanges(turns)).toEqual([
      { at: 0, id: "a" },
      { at: 7.5, id: "b" },
    ]);
  });

  it("stays put through a yeah and a laugh", () => {
    const turns = [turn("a", 0, 6, "Most countries have free college."), turn("b", 2, 2.5, "Yeah."), turn("c", 3, 3.4, "haha"), turn("a", 6.2, 9, "And their graduates are doing fine.")];
    expect(floorChanges(turns)).toEqual([{ at: 0, id: "a" }]);
  });

  it("never moves twice within a second", () => {
    const turns = [turn("a", 0, 5, "So the question is who pays."), turn("b", 5, 5.4, "Not the students."), turn("c", 5.3, 9, "Well it has to be someone, and that is the taxpayer.")];
    const changes = floorChanges(turns);
    for (let i = 1; i < changes.length; i++) expect(changes[i].at - changes[i - 1].at).toBeGreaterThanOrEqual(1);
    /* b spoke for under half a second, straight after a: c comes too
       soon after b, and takes the floor a second after b did. */
    expect(changes).toEqual([
      { at: 0, id: "a" },
      { at: 5, id: "b" },
      { at: 6, id: "c" },
    ]);
  });

  it("skips a turn that is over before the floor could move", () => {
    const turns = [turn("a", 0, 2, "One thing first."), turn("b", 2, 4, "Go on then, say it."), turn("c", 2.2, 2.8, "No wait a second.")];
    expect(floorChanges(turns).map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("takes a wider gap when asked for one", () => {
    const turns = [turn("a", 0, 3, "First point of the night."), turn("b", 3, 9, "Second point, a longer one."), turn("a", 4, 4.8, "Hold on a moment there.")];
    expect(floorChanges(turns, { minGap: 2.5 }).map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("leaves out a turn nobody could be named for", () => {
    expect(floorChanges([turn(null, 0, 5, "Someone said a whole sentence here.")])).toEqual([]);
  });
});

describe("who holds it", () => {
  const changes = [
    { at: 1, id: "a" },
    { at: 6, id: "b" },
  ];
  it("nobody before the first turn, then the last to take it", () => {
    expect(floorAt(changes, 0.5)).toBeNull();
    expect(floorAt(changes, 1)).toBe("a");
    expect(floorAt(changes, 5.99)).toBe("a");
    expect(floorAt(changes, 6)).toBe("b");
    expect(floorAt(changes, 600)).toBe("b");
  });

  it("someone is speaking during their own turns only, with a moment either side", () => {
    const turns = [turn("a", 1, 4, "A sentence."), turn("b", 6, 9, "Another one.")];
    expect(speakingAt(turns, "a", 0.95)).toBe(true);
    expect(speakingAt(turns, "a", 2)).toBe(true);
    expect(speakingAt(turns, "a", 4.2)).toBe(true);
    expect(speakingAt(turns, "a", 5)).toBe(false);
    expect(speakingAt(turns, "b", 2)).toBe(false);
    expect(speakingAt(turns, "b", 7)).toBe(true);
  });
});
