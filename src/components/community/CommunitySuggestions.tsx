"use client";

/* "Communities to join" — the community counterpart of "People to
   follow" (PeopleSuggestions), built the same way: a row of cards, each
   with the community's tile, member count, a two-line description and a
   Join button. The biggest communities you aren't in (and haven't
   blocked) come first; u/ profile boards are left out. Public ones join
   in place; private ones open their page, where the application lives. */

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase-browser";
import { sessionUser } from "@/lib/session";
import { Icon } from "@/components/icons";
import { CommunityTile } from "@/components/community/PostCard";
import { pathFor } from "@/lib/routes";
import { progressOnClick } from "@/lib/progress";
import { rankCommunities, type CommunityRow, type CommunitySuggestion } from "@/lib/communitySuggestions";

interface Props {
  limit?: number;
  /** Called once loaded, with how many communities came back. */
  onLoaded?: (count: number) => void;
  /** Fires after joining one (the feed reloads My communities). */
  onJoin?: (communityId: string) => void;
}

/** The fetching and joining behind "Communities to join", shared by the
    row of cards here and the feed's right rail (FeedRail). */
export function useCommunitySuggestions({ limit = 8, onLoaded, onJoin }: Props) {
  const [supabase] = useState(() => createClient());
  const [list, setList] = useState<CommunitySuggestion[] | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [joined, setJoined] = useState<Record<string, true>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const uid = (await sessionUser(supabase)).data.user?.id ?? null;
      const none = Promise.resolve({ data: [] as { community_id: string }[] });
      const [comms, mine, blocks] = await Promise.all([
        supabase
          .from("communities")
          .select("id, name, color, avatar_url, description, is_private, community_members(count)")
          .neq("kind", "profile")
          .limit(100),
        uid ? supabase.from("community_members").select("community_id").eq("user_id", uid) : none,
        uid ? supabase.from("community_blocks").select("community_id").eq("user_id", uid) : none,
      ]);
      if (cancelled) return;
      const exclude = new Set(
        [...((mine.data ?? []) as { community_id: string }[]), ...((blocks.data ?? []) as { community_id: string }[])]
          .map((m) => m.community_id),
      );
      const rows = comms.error ? [] : rankCommunities((comms.data ?? []) as unknown as CommunityRow[], exclude, limit);
      setUserId(uid);
      setList(rows);
      onLoaded?.(rows.length);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, limit]);

  const join = async (c: CommunitySuggestion) => {
    if (!userId || busy) return;
    setBusy(c.id);
    const { error } = await supabase.from("community_members").insert({ community_id: c.id, user_id: userId });
    setBusy(null);
    if (!error) {
      setJoined((j) => ({ ...j, [c.id]: true }));
      onJoin?.(c.id);
    }
  };

  return { list, signedIn: !!userId, joined, busy, join };
}

export default function CommunitySuggestions(props: Props) {
  const { list, joined, busy, join } = useCommunitySuggestions(props);

  if (!list || list.length === 0) return null;

  return (
    <section>
      <p className="m-0 mb-2 text-[12px] font-semibold inline-flex items-center gap-1.5" style={{ color: "rgba(238,238,245,0.7)" }}>
        <Icon name="users" size={13} /> Communities to join
      </p>
      <div className="flex gap-3 overflow-x-auto pb-1" style={{ scrollbarWidth: "thin" }}>
        {list.map((c) => {
          const isIn = !!joined[c.id];
          return (
            <Link
              key={c.id}
              onClick={progressOnClick}
              href={pathFor.community(c.id)}
              className="no-underline flex flex-col items-center text-center shrink-0"
              style={{
                width: 140,
                padding: "12px 10px",
                borderRadius: 14,
                background: "#000",
                border: "var(--edge)",
                color: "inherit",
              }}
            >
              <CommunityTile name={c.name} color={c.color} avatarUrl={c.avatarUrl} size={48} />
              <p className="m-0 mt-2 text-[13px] font-semibold truncate max-w-full" style={{ color: "#eeeef5" }}>
                {c.name}
              </p>
              <p className="m-0 mt-0.5 text-[11px] inline-flex items-center gap-1" style={{ color: "rgba(238,238,245,0.5)" }}>
                {/* A private community's members are hidden from
                    outsiders, so its count would read 0. */}
                {c.isPrivate ? <><Icon name="lock" size={10} /> Private</> : `${c.members} member${c.members === 1 ? "" : "s"}`}
              </p>
              <p className="m-0 text-[10.5px] leading-snug" style={{
                color: "rgba(238,238,245,0.5)", minHeight: 26,
                display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
              }}>
                {c.description}
              </p>
              <div className="mt-auto" style={{ paddingTop: 12 }}>
                {c.isPrivate ? (
                  /* The application form lives on the community's page;
                     the card's own link takes them there. */
                  <span style={{ ...pill, background: "#000", border: "var(--edge-strong)", color: "rgba(238,238,245,0.8)" }}>Apply</span>
                ) : (
                  <button
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (!isIn) join(c); }}
                    disabled={busy === c.id}
                    className="cursor-pointer"
                    style={isIn
                      ? { ...pill, background: "#000", border: "var(--edge-strong)", color: "rgba(238,238,245,0.8)" }
                      : { ...pill, background: "#2f7fe0", border: "0.5px solid transparent", color: "#fff", opacity: busy === c.id ? 0.6 : 1 }}
                  >
                    {isIn ? "Joined" : "Join"}
                  </button>
                )}
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

const pill: React.CSSProperties = {
  display: "inline-block",
  fontFamily: "inherit",
  fontSize: 11,
  fontWeight: 600,
  padding: "4px 10px",
  borderRadius: 99,
};
