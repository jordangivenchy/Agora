import { describe, expect, it } from "vitest";
import { mergeMessages } from "./AgoraSidebar";

/* The chat's list: read whole on joining, then added to line by line.
   A line can arrive while the whole list is still on its way. */
const m = (id: string, at: number) => ({ id, created_at: new Date(Date.UTC(2026, 11, 10, 18, 0, at)).toISOString() });

describe("the chat's list", () => {
  it("keeps a line that arrived while the list was being read", () => {
    const fetched = [m("a", 1), m("b", 2)];
    const have = [m("c", 3)];
    expect(mergeMessages(fetched, have).map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
  it("does not repeat a line the list already has", () => {
    const fetched = [m("a", 1), m("b", 2), m("c", 3)];
    expect(mergeMessages(fetched, [m("c", 3)]).map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
  it("lets go of old lines the server no longer returns", () => {
    const fetched = [m("y", 50), m("z", 51)];
    expect(mergeMessages(fetched, [m("a", 1), m("z", 51)]).map((x) => x.id)).toEqual(["y", "z"]);
  });
  it("holds the newest two hundred", () => {
    const fetched = Array.from({ length: 100 }, (_, i) => m(`f${i}`, i % 60));
    const late = Array.from({ length: 150 }, (_, i) => ({ id: `l${i}`, created_at: "2027-01-01T00:00:00.000Z" }));
    const merged = mergeMessages(fetched, late);
    expect(merged).toHaveLength(200);
    expect(merged[merged.length - 1].id).toBe("l149");
    expect(merged[0].id).toBe("f50");
  });
  it("is the list itself when nothing else has arrived", () => {
    expect(mergeMessages([m("a", 1)], [])).toEqual([m("a", 1)]);
    expect(mergeMessages([], [m("a", 1)]).map((x) => x.id)).toEqual(["a"]);
  });
});
