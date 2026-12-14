import { describe, expect, it } from "vitest";
import { TABLE_CUTS, TableDirector, TalkingNow, WIDE, shotsFor, type Shot } from "./tableCam";

/** Run a director over a script: who is talking from when to when (ms). */
function play(script: [id: string, from: number, to: number][], until: number, step = 50) {
  const d = new TableDirector();
  const cuts: { at: number; shot: Shot }[] = [];
  let shot: Shot = WIDE;
  for (let now = 0; now <= until; now += step) {
    const next = d.step(now, script.filter(([, from, to]) => from <= now && now < to).map(([id]) => id));
    if (next !== shot && JSON.stringify(next) !== JSON.stringify(shot)) {
      cuts.push({ at: now, shot: next });
      shot = next;
    }
  }
  return cuts;
}
const close = (id: string): Shot => ({ kind: "close", id });

describe("the roundtable's camera", () => {
  it("opens wide, and goes to someone once they have been talking a moment", () => {
    const cuts = play([["ana", 1000, 9000]], 9000);
    expect(cuts).toHaveLength(1);
    expect(cuts[0].shot).toEqual(close("ana"));
    expect(cuts[0].at).toBeGreaterThanOrEqual(1000 + TABLE_CUTS.takes);
    expect(cuts[0].at).toBeLessThan(1000 + TABLE_CUTS.takes + 200);
  });

  it("holds every shot at least two and a half seconds", () => {
    /* A quick exchange: turns of a second and a half each. */
    const script: [string, number, number][] = [];
    for (let i = 0; i < 12; i++) script.push([i % 2 ? "ben" : "ana", i * 1500, i * 1500 + 1400]);
    const cuts = play(script, 20000);
    expect(cuts.length).toBeGreaterThan(2);
    for (let i = 1; i < cuts.length; i++) expect(cuts[i].at - cuts[i - 1].at).toBeGreaterThanOrEqual(TABLE_CUTS.hold);
  });

  it("does not cut for a 'yeah'", () => {
    const cuts = play(
      [
        ["ana", 0, 10000],
        ["ben", 4000, 4400], // "yeah"
        ["cy", 6000, 6500], // a laugh
      ],
      10000
    );
    expect(cuts.map((c) => c.shot)).toEqual([close("ana")]);
  });

  it("goes wide when two people talk over each other, and back to whoever is left", () => {
    const cuts = play(
      [
        ["ana", 0, 9000],
        ["ben", 4000, 14000],
      ],
      14000
    );
    expect(cuts.map((c) => c.shot)).toEqual([close("ana"), WIDE, close("ben")]);
    /* Wide once Ben has been talking over her for a moment, not at his first sound. */
    expect(cuts[1].at).toBeGreaterThanOrEqual(4000 + TABLE_CUTS.takes);
    expect(cuts[2].at).toBeGreaterThan(9000);
  });

  it("goes wide when nobody has spoken for a while, not at every breath", () => {
    const cuts = play(
      [
        ["ana", 0, 4000],
        ["ana", 4400, 8000], // a breath between sentences
      ],
      14000
    );
    expect(cuts.map((c) => c.shot)).toEqual([close("ana"), WIDE]);
    /* She was last heard one step (50 ms) before 8000. */
    expect(cuts[1].at).toBeGreaterThanOrEqual(8000 - 50 + TABLE_CUTS.quiet);
    expect(cuts[1].at).toBeLessThan(8000 + TABLE_CUTS.quiet + 300);
  });

  it("passes the picture from one speaker to the next without going wide between", () => {
    const cuts = play(
      [
        ["ana", 0, 5000],
        ["ben", 5200, 10000],
      ],
      10000
    );
    expect(cuts.map((c) => c.shot)).toEqual([close("ana"), close("ben")]);
  });

  it("gives the same answer however often it is asked", () => {
    const script: [string, number, number][] = [
      ["ana", 0, 5000],
      ["ben", 3000, 9000],
      ["cy", 12000, 16000],
    ];
    const coarse = play(script, 18000, 100).map((c) => c.shot);
    const fine = play(script, 18000, 20).map((c) => c.shot);
    expect(fine).toEqual(coarse);
  });

  it("still follows the talk on a page drawn once a second", () => {
    const script: [string, number, number][] = [
      ["ana", 0, 9000],
      ["ben", 9300, 16000],
    ];
    const slow = play(script, 22000, 1000);
    expect(slow.map((c) => c.shot)).toEqual([close("ana"), close("ben"), WIDE]);
    /* Late by a frame or two, not by a sentence. */
    expect(slow[0].at).toBeLessThanOrEqual(2000);
    expect(slow[1].at).toBeLessThanOrEqual(12000);
    for (let i = 1; i < slow.length; i++) expect(slow[i].at - slow[i - 1].at).toBeGreaterThanOrEqual(TABLE_CUTS.hold);
  });
});

describe("the cuts of a finished discussion", () => {
  it("are the live rules run over its turns", () => {
    const turns = [
      { id: "ana", from: 0, to: 6, text: "College should be free for everyone, and here is why." },
      { id: "ben", from: 3, to: 3.4, text: "Yeah." },
      { id: "ben", from: 6.2, to: 12, text: "That depends what you count as free." },
    ];
    const cuts = shotsFor(turns, 20);
    expect(cuts[0]).toEqual({ at: 0, shot: WIDE });
    expect(cuts.slice(1).map((c) => c.shot)).toEqual([close("ana"), close("ben"), WIDE]);
    for (let i = 2; i < cuts.length; i++) expect(cuts[i].at - cuts[i - 1].at).toBeGreaterThanOrEqual(TABLE_CUTS.hold / 1000);
  });

  it("stay wide for a discussion nobody could be named in", () => {
    expect(shotsFor([{ id: null, from: 0, to: 10, text: "Someone spoke." }], 10)).toEqual([{ at: 0, shot: WIDE }]);
  });
});

describe("who is talking now", () => {
  it("is whoever was last heard talking", () => {
    const now = new TalkingNow();
    now.hear("ana", true, 0);
    now.hear("ben", true, 10);
    now.hear("ana", false, 20);
    expect(now.at(30)).toEqual(["ben"]);
  });

  it("stops believing someone whose readings stopped: they left the call", () => {
    const now = new TalkingNow();
    now.hear("ana", true, 0);
    expect(now.at(400)).toEqual(["ana"]);
    expect(now.at(600)).toEqual([]);
    /* And the camera, fed this, goes back to the table. */
    const d = new TableDirector();
    const talk = new TalkingNow();
    let shot: Shot = WIDE;
    for (let t = 0; t <= 12000; t += 50) {
      if (t <= 4000) talk.hear("ana", true, t); // then she drops out mid-sentence
      shot = d.step(t, talk.at(t));
    }
    expect(shot).toEqual(WIDE);
  });
});
