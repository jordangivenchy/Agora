"use client";

/* Under the author's card beside a personal post (Jordan, 2026-12-08):
   accounts and communities drawn from the post itself, each with the
   reason it's there.

   Accounts, closest first: the people the post @mentions, the people
   who replied to it, then the people its author follows; the site's
   usual suggestions (get_people_suggestions) fill any gap.
   Communities: ones whose name or description shares the post's words
   (search_all), then ones its author is in; the biggest fill any gap.

   Never yourself, the author (the card above), anyone you follow or
   have blocked, a community you're in or have hidden, or a profile
   board. Follow and Join work in place, as in the feed's rail. */

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase-browser";
import { sessionUser } from "@/lib/session";
import UserAvatar from "@/components/UserAvatar";
import VerifiedMark from "@/components/VerifiedMark";
import { Icon } from "@/components/icons";
import { CommunityTile } from "@/components/community/PostCard";
import { displayName } from "@/lib/names";
import { userPath } from "@/lib/urls";
import { pathFor } from "@/lib/routes";
import { progressOnClick } from "@/lib/progress";
import { rankCommunities, type CommunityRow } from "@/lib/communitySuggestions";
import { matchedWord, mentionedHandles, mergePicks, postKeywords, type Pick } from "@/lib/postSuggestions";

type Person = { id: string; username: string; display_name: string | null; avatar_url: string | null };
type Community = { id: string; name: string; color: string | null; avatarUrl: string | null; isPrivate: boolean };

const LIMIT = 3;
/* Only the public columns: the rest of users (suspension and so on)
   isn't readable from the browser, and asking for it fails the query. */
const USER_COLS = "id, username, display_name, avatar_url";
const COMMUNITY_COLS = "id, name, color, avatar_url, description, is_private, kind, community_members(count)";

type UserRow = Person;
const usable = (u: UserRow) => !!u.username;
const person = (u: Person): Person => ({ id: u.id, username: u.username, display_name: u.display_name, avatar_url: u.avatar_url });

export default function PostSuggestions({ post }: {
  post: { id: string; author_id: string | null; author_username: string; title: string; body: string | null };
}) {
  const [supabase] = useState(() => createClient());
  const [me, setMe] = useState<string | null>(null);
  const [people, setPeople] = useState<Pick<Person>[] | null>(null);
  const [communities, setCommunities] = useState<Pick<Community>[] | null>(null);
  const [following, setFollowing] = useState<Record<string, boolean>>({});
  const [joined, setJoined] = useState<Record<string, true>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const uid = (await sessionUser(supabase)).data.user?.id ?? null;
      const authorId = post.author_id;
      const author = `@${post.author_username}`;
      const handles = mentionedHandles(`${post.title}\n${post.body ?? ""}`);
      const keywords = postKeywords(post.title, post.body);
      const none = Promise.resolve({ data: null as unknown });

      const [mentioned, replies, authorFollows, general, authorIn, wordMatches, mine, hidden, blocked] = await Promise.all([
        handles.length ? supabase.from("users").select(USER_COLS).in("username", handles) : none,
        supabase.from("community_comments").select("author_id").eq("post_id", post.id).limit(100),
        authorId ? supabase.from("user_follows").select("following_id").eq("follower_id", authorId).order("created_at", { ascending: false }).limit(12) : none,
        supabase.rpc("get_people_suggestions", { p_limit: 8 }),
        authorId ? supabase.from("community_members").select("community_id").eq("user_id", authorId).limit(40) : none,
        /* Any of the post's words: websearch syntax, "a or b". */
        keywords.length ? supabase.rpc("search_all", { p_q: keywords.join(" or "), p_kind: "community", p_limit: 8 }) : none,
        uid ? supabase.from("community_members").select("community_id").eq("user_id", uid) : none,
        uid ? supabase.from("community_blocks").select("community_id").eq("user_id", uid) : none,
        uid ? supabase.from("user_blocks").select("blocked_id").eq("blocker_id", uid) : none,
      ]);
      if (!live) return;

      /* Who replied most, first. */
      const replyCount = new Map<string, number>();
      for (const r of ((replies.data ?? []) as { author_id: string | null }[])) {
        if (r.author_id) replyCount.set(r.author_id, (replyCount.get(r.author_id) ?? 0) + 1);
      }
      const replierIds = [...replyCount.keys()].sort((a, b) => replyCount.get(b)! - replyCount.get(a)!);
      const followIds = ((authorFollows.data ?? []) as { following_id: string }[]).map((f) => f.following_id);
      const generalRows = ((general.data ?? []) as Array<Person & { reason: string | null }>);
      const mentionedRows = ((mentioned.data ?? []) as UserRow[]).filter(usable)
        .sort((a, b) => handles.indexOf(a.username.toLowerCase()) - handles.indexOf(b.username.toLowerCase()));

      type Found = { id: string; name: string; color: string | null; avatar_url: string | null; description: string | null; is_private: boolean | null; joined?: boolean };
      const matches = ((wordMatches.data ?? []) as Array<{ payload: Found | null }>)
        .map((r) => r.payload).filter((c): c is Found => !!c && !c.name.startsWith("@") && !c.joined);
      const authorCommIds = ((authorIn.data ?? []) as { community_id: string }[]).map((m) => m.community_id);
      const needPopular = matches.length + authorCommIds.length < LIMIT * 2;

      const lookupIds = [...new Set([...replierIds, ...followIds])].slice(0, 60);
      const candidateIds = [...new Set([...mentionedRows.map((u) => u.id), ...lookupIds, ...generalRows.map((u) => u.id)])];
      const [looked, myFollows, authorComms, popular] = await Promise.all([
        lookupIds.length ? supabase.from("users").select(USER_COLS).in("id", lookupIds) : none,
        uid && candidateIds.length ? supabase.from("user_follows").select("following_id").eq("follower_id", uid).in("following_id", candidateIds) : none,
        authorCommIds.length ? supabase.from("communities").select(COMMUNITY_COLS).in("id", authorCommIds).neq("kind", "profile") : none,
        needPopular ? supabase.from("communities").select(COMMUNITY_COLS).neq("kind", "profile").limit(100) : none,
      ]);
      if (!live) return;

      const byId = new Map(((looked.data ?? []) as UserRow[]).filter(usable).map((u) => [u.id, u]));
      const skipPeople = new Set<string>([
        ...(uid ? [uid] : []),
        ...(authorId ? [authorId] : []),
        ...((myFollows.data ?? []) as { following_id: string }[]).map((f) => f.following_id),
        ...((blocked.data ?? []) as { blocked_id: string }[]).map((b) => b.blocked_id),
      ]);
      const peoplePicks = mergePicks<Person>([
        mentionedRows.map((u) => ({ item: person(u), reason: "Mentioned in this post" })),
        replierIds.flatMap((id) => byId.has(id) ? [{ item: person(byId.get(id)!), reason: "Replied to this post" }] : []),
        followIds.flatMap((id) => byId.has(id) ? [{ item: person(byId.get(id)!), reason: `Followed by ${author}` }] : []),
        generalRows.map((u) => ({ item: person(u), reason: u.reason?.trim() || "Suggested for you" })),
      ], skipPeople, LIMIT);

      const skipComms = new Set<string>([
        ...((mine.data ?? []) as { community_id: string }[]).map((m) => m.community_id),
        ...((hidden.data ?? []) as { community_id: string }[]).map((m) => m.community_id),
      ]);
      const asCommunity = (c: { id: string; name: string; color: string | null; avatar_url?: string | null; avatarUrl?: string | null; is_private?: boolean | null; isPrivate?: boolean }): Community =>
        ({ id: c.id, name: c.name, color: c.color, avatarUrl: c.avatarUrl ?? c.avatar_url ?? null, isPrivate: !!(c.isPrivate ?? c.is_private) });
      const authorRows = rankCommunities((authorComms.data ?? []) as unknown as CommunityRow[], skipComms, 20);
      const popularRows = rankCommunities((popular.data ?? []) as unknown as CommunityRow[], skipComms, 20);
      const communityPicks = mergePicks<Community>([
        matches.map((c) => {
          const word = matchedWord(keywords, c.name, c.description);
          return { item: asCommunity(c), reason: word ? `Talks about ${word}` : "Related to this post" };
        }),
        authorRows.map((c) => ({ item: asCommunity(c), reason: `${author} is a member` })),
        /* A private community's members are hidden from outsiders, so
           its count would read 0. */
        popularRows.map((c) => ({ item: asCommunity(c), reason: c.isPrivate ? "Private community" : `Popular · ${c.members} member${c.members === 1 ? "" : "s"}` })),
      ], skipComms, LIMIT);

      setMe(uid);
      setPeople(peoplePicks);
      setCommunities(communityPicks);
    })();
    return () => { live = false; };
  }, [supabase, post.id, post.author_id, post.author_username, post.title, post.body]);

  const toggleFollow = async (p: Person) => {
    if (!me) { window.location.assign("/login"); return; }
    if (busy) return;
    const next = !following[p.id];
    setBusy(p.id);
    setFollowing((f) => ({ ...f, [p.id]: next }));
    const { error } = await supabase.rpc(next ? "follow_user" : "unfollow_user", { p_target: p.id });
    /* The database can refuse (follow rate limit, unverified email). */
    if (error) setFollowing((f) => ({ ...f, [p.id]: !next }));
    setBusy(null);
  };

  const join = async (c: Community) => {
    if (!me || busy || joined[c.id]) return;
    setBusy(c.id);
    const { error } = await supabase.from("community_members").insert({ community_id: c.id, user_id: me });
    if (!error) setJoined((j) => ({ ...j, [c.id]: true }));
    setBusy(null);
  };

  return (
    <>
      {people && people.length > 0 && (
        <section className="tw-author tw-suggest" aria-label="Suggested accounts">
          <p className="tw-author-label">Suggested accounts</p>
          <ul className="tw-suggest-list">
            {people.map(({ item: p, reason }) => {
              const name = displayName(p);
              const on = !!following[p.id];
              return (
                <li key={p.id} className="tw-suggest-row">
                  <Link href={userPath(p.username)} onClick={progressOnClick} className="tw-author-pic" tabIndex={-1} aria-hidden="true">
                    <UserAvatar size={36} username={p.username} avatarUrl={p.avatar_url} seed={p.id} />
                  </Link>
                  <span className="tw-author-who">
                    <Link href={userPath(p.username)} onClick={progressOnClick} className="tw-author-name">
                      {name}<VerifiedMark id={p.id} username={p.username} />
                    </Link>
                    <span className="tw-suggest-why">{reason}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => { void toggleFollow(p); }}
                    disabled={busy === p.id}
                    aria-label={`${on ? "Unfollow" : "Follow"} ${name}`}
                    className={`tw-follow tw-follow-sm${on ? " is-following" : ""}`}
                  >
                    {on ? "Following" : "Follow"}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {communities && communities.length > 0 && (
        <section className="tw-author tw-suggest" aria-label="Suggested communities">
          <p className="tw-author-label">Suggested communities</p>
          <ul className="tw-suggest-list">
            {communities.map(({ item: c, reason }) => {
              const href = pathFor.community(c.id);
              const isIn = !!joined[c.id];
              return (
                <li key={c.id} className="tw-suggest-row">
                  <Link href={href} onClick={progressOnClick} className="tw-suggest-tile" tabIndex={-1} aria-hidden="true">
                    <CommunityTile name={c.name} color={c.color} avatarUrl={c.avatarUrl} size={36} />
                  </Link>
                  <span className="tw-author-who">
                    <Link href={href} onClick={progressOnClick} className="tw-author-name">{c.name}</Link>
                    <span className="tw-suggest-why">
                      {c.isPrivate && <Icon name="lock" size={10} />}{reason}
                    </span>
                  </span>
                  {c.isPrivate || !me ? (
                    /* Private: the application is on its page. Signed
                       out: its page is where joining starts. */
                    <Link href={href} onClick={progressOnClick} className="tw-follow tw-follow-sm is-following tw-suggest-link"
                      aria-label={`${c.isPrivate ? "Apply to" : "Open"} ${c.name}`}>
                      {c.isPrivate ? "Apply" : "View"}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={() => { void join(c); }}
                      disabled={isIn || busy === c.id}
                      aria-label={isIn ? `Joined ${c.name}` : `Join ${c.name}`}
                      className={`tw-follow tw-follow-sm${isIn ? " is-following" : ""}`}
                    >
                      {isIn ? "Joined" : "Join"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
