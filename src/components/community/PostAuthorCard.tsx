"use client";

/* Beside a personal post (one on its author's own profile board, not a
   community): who wrote it, as X shows "Relevant people" beside a post.
   Their picture, name, handle and bio, Follow (follow_user /
   unfollow_user, as everywhere) and their profile. Yourself: the
   profile link only. */

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase-browser";
import UserAvatar from "@/components/UserAvatar";
import VerifiedMark from "@/components/VerifiedMark";
import { displayName } from "@/lib/names";
import { userPath } from "@/lib/urls";
import { progressOnClick } from "@/lib/progress";

type Author = { id: string; username: string; display_name: string | null; avatar_url: string | null; bio: string | null };

export default function PostAuthorCard({ authorId, userId, fallback }: {
  authorId: string;
  /** The viewer, for Follow; null when signed out. */
  userId: string | null;
  /** What the post row already knows, shown until the profile is in. */
  fallback: { username: string; display_name: string | null };
}) {
  const [supabase] = useState(() => createClient());
  const [author, setAuthor] = useState<Author | null>(null);
  const [following, setFollowing] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    supabase.from("users").select("id, username, display_name, avatar_url, bio").eq("id", authorId).maybeSingle()
      .then(({ data }) => { if (live && data) setAuthor(data as Author); });
    if (userId && userId !== authorId) {
      supabase.from("user_follows").select("following_id").eq("follower_id", userId).eq("following_id", authorId).maybeSingle()
        .then(({ data }) => { if (live) setFollowing(!!data); });
    }
    return () => { live = false; };
  }, [supabase, authorId, userId]);

  const toggleFollow = async () => {
    if (!userId) { window.location.href = "/login"; return; }
    if (busy || following === null) return;
    const next = !following;
    setBusy(true);
    setFollowing(next);
    const { error } = await supabase.rpc(next ? "follow_user" : "unfollow_user", { p_target: authorId });
    if (error) setFollowing(!next);
    setBusy(false);
  };

  const username = author?.username ?? fallback.username;
  const name = displayName(author ?? fallback);
  const mine = userId === authorId;

  return (
    <section className="tw-author" aria-label="About the author">
      <p className="tw-author-label">About the author</p>
      <div className="tw-author-row">
        <Link href={userPath(username)} onClick={progressOnClick} className="tw-author-pic" aria-label={`${name}'s profile`}>
          <UserAvatar size={48} username={username} avatarUrl={author?.avatar_url ?? null} seed={authorId} />
        </Link>
        <span className="tw-author-who">
          <Link href={userPath(username)} onClick={progressOnClick} className="tw-author-name">
            {name}<VerifiedMark id={authorId} username={username} />
          </Link>
          <span className="tw-author-handle">@{username}</span>
        </span>
        {!mine && userId && following !== null && (
          <button
            type="button"
            onClick={() => { void toggleFollow(); }}
            disabled={busy}
            className={`tw-follow${following ? " is-following" : ""}`}
          >
            {following ? "Following" : "Follow"}
          </button>
        )}
      </div>
      {author?.bio?.trim() && <p className="tw-author-bio">{author.bio.trim()}</p>}
      <Link href={userPath(username)} onClick={progressOnClick} className="tw-author-link">
        {mine ? "Your profile" : "View profile"}
      </Link>
    </section>
  );
}
