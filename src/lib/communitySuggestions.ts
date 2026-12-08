/* Ranking for "Communities to join" (components/community/
   CommunitySuggestions): drop the ones the viewer is in or has blocked,
   biggest first, ties by name so the row doesn't reshuffle between loads. */

export type CommunityRow = {
  id: string;
  name: string;
  color: string | null;
  avatar_url: string | null;
  description: string | null;
  is_private: boolean | null;
  /** PostgREST's embedded count: `community_members(count)`. */
  community_members: { count: number }[] | null;
};

export type CommunitySuggestion = {
  id: string;
  name: string;
  color: string | null;
  avatarUrl: string | null;
  description: string;
  isPrivate: boolean;
  members: number;
};

export function rankCommunities(rows: CommunityRow[], exclude: ReadonlySet<string>, limit: number): CommunitySuggestion[] {
  return rows
    .filter((r) => !exclude.has(r.id))
    .map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      avatarUrl: r.avatar_url,
      description: (r.description ?? "").trim(),
      isPrivate: !!r.is_private,
      members: r.community_members?.[0]?.count ?? 0,
    }))
    .sort((a, b) => b.members - a.members || a.name.localeCompare(b.name))
    .slice(0, limit);
}
