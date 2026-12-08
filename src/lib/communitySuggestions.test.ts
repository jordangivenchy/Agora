import { describe, expect, it } from "vitest";
import { rankCommunities, type CommunityRow } from "./communitySuggestions";

const row = (id: string, name: string, members: number | null, extra: Partial<CommunityRow> = {}): CommunityRow => ({
  id, name, color: null, avatar_url: null, description: null, is_private: false,
  community_members: members === null ? null : [{ count: members }],
  ...extra,
});

describe("rankCommunities", () => {
  it("puts the biggest first and breaks ties by name", () => {
    const out = rankCommunities([row("a", "Zeta", 2), row("b", "Alpha", 2), row("c", "Big", 9)], new Set(), 8);
    expect(out.map((c) => c.name)).toEqual(["Big", "Alpha", "Zeta"]);
  });

  it("leaves out joined or blocked communities", () => {
    const out = rankCommunities([row("a", "In", 5), row("b", "Out", 1)], new Set(["a"]), 8);
    expect(out.map((c) => c.id)).toEqual(["b"]);
  });

  it("caps the list and reads a missing count as zero", () => {
    const out = rankCommunities([row("a", "A", null), row("b", "B", 3), row("c", "C", 1)], new Set(), 2);
    expect(out.map((c) => [c.name, c.members])).toEqual([["B", 3], ["C", 1]]);
  });

  it("trims descriptions and flags private ones", () => {
    const [c] = rankCommunities([row("a", "A", 1, { description: "  hi  ", is_private: true })], new Set(), 1);
    expect(c.description).toBe("hi");
    expect(c.isPrivate).toBe(true);
  });
});
