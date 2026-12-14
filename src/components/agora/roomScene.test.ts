import { describe, expect, it } from "vitest";
import { SCENES, sceneOf, tableUp } from "./roomScene";

describe("what a room is drawn as", () => {
  it("is an amphitheater unless its format is a roundtable", () => {
    expect(sceneOf(null)).toBe("amphitheater");
    expect(sceneOf({})).toBe("amphitheater");
    expect(sceneOf({ format: null })).toBe("amphitheater");
    /* Every format there was before. */
    for (const format of ["open", "oxford", "1v1", "panel"]) expect(sceneOf({ format })).toBe("amphitheater");
    expect(sceneOf({ format: "something new" })).toBe("amphitheater");
    expect(sceneOf({ format: "roundtable" })).toBe("roundtable");
  });

  it("offers the amphitheater first, and saves it as the format every room has", () => {
    expect(SCENES.map((s) => s.id)).toEqual(["amphitheater", "roundtable"]);
    expect(SCENES[0].format).toBe("open");
    /* Each choice reads back as itself. */
    for (const s of SCENES) expect(sceneOf({ format: s.format })).toBe(s.id);
  });
});

describe("when the table is drawn", () => {
  const table = { on: true, scene: "roundtable" as const, duel: false, onStage: 4 };

  it("for a roundtable room with one to eight people on stage", () => {
    expect(tableUp(table)).toBe(true);
    expect(tableUp({ ...table, onStage: 1 })).toBe(true);
    expect(tableUp({ ...table, onStage: 8 })).toBe(true);
  });

  it("never with the switch off, whatever the room says", () => {
    expect(tableUp({ ...table, on: false })).toBe(false);
  });

  it("never for an amphitheater room", () => {
    expect(tableUp({ ...table, scene: "amphitheater" })).toBe(false);
  });

  it("never for a 1v1: that stays two voices and no room", () => {
    expect(tableUp({ ...table, duel: true })).toBe(false);
  });

  it("not with nobody on stage, nor with more than the table seats", () => {
    expect(tableUp({ ...table, onStage: 0 })).toBe(false);
    expect(tableUp({ ...table, onStage: 9 })).toBe(false);
  });
});
