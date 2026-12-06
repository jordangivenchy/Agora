/* Sample posts for looking at the home feed on a dev server, as it will
   read once people post the way Twitter has them do (Jordan, 2026-12-06):
   posts on their own profile, posts that @mention you, posts in a
   community. Opened with ?sample=feed (FeedPage, development builds
   only); never stored. The handles are made up, so no real person is
   quoted; opening one finds no post, and a vote on one doesn't stick. */

import type { PostRow } from "@/components/community/PostCard";

export interface SampleFeedPost {
  kind: "post";
  item_id: string;
  score: number;
  created_at: string;
  reason: string;
  payload: PostRow;
}

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

function post(n: number, p: { handle: string; name: string; board: string; title: string; body: string; minutes: number; score: number; comments: number }): PostRow {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    community_id: `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`,
    community_name: p.board,
    author_id: null,
    author_username: p.handle,
    author_display_name: p.name,
    title: p.title,
    body: p.body,
    created_at: minutesAgo(p.minutes),
    score: p.score,
    my_vote: 0,
    comment_count: p.comments,
    image_url: null,
    tag_id: null,
    tag_name: null,
    tag_color: null,
    author_role: null,
    is_repost: false,
    repost_of: null,
    orig_title: null,
    orig_body: null,
    orig_image_url: null,
    orig_community_name: null,
    orig_author_username: null,
    orig_author_display_name: null,
    pinned_at: null,
    featured_at: null,
    edited_at: null,
  };
}

/** Five sample posts, newest first; `viewer` is the signed-in username they @mention. */
export function sampleFeedPosts(viewer: string | null): SampleFeedPost[] {
  const you = `@${viewer || "you"}`;
  const rows: Array<{ reason: string; row: PostRow }> = [
    {
      reason: "@maya_r posted",
      row: post(1, {
        handle: "maya_r", name: "Maya R", board: "@maya_r", minutes: 12, score: 14, comments: 6,
        title: "Ranked-choice voting would fix more than people think",
        body: "Ran the numbers after last night's room and I'm more sure, not less. Happy to argue it live. @devon_k you in?",
      }),
    },
    {
      reason: "@devon_k mentioned you",
      row: post(2, {
        handle: "devon_k", name: "Devon K", board: "Discussion Club", minutes: 41, score: 9, comments: 3,
        title: `${you} that last point on term limits`,
        body: `Rewatched the end of your discussion, ${you}. I still think twelve years is too long. Want to run it back this week?`,
      }),
    },
    {
      reason: "Because you follow @priya_s",
      row: post(3, {
        handle: "priya_s", name: "Priya S", board: "Agora", minutes: 130, score: 22, comments: 11,
        title: "Is a four-day work week a productivity win or a myth?",
        body: "Collecting sources before Friday's room. Drop the best studies you've seen, for or against.",
      }),
    },
    {
      reason: "@sam_lee posted",
      row: post(4, {
        handle: "sam_lee", name: "Sam Lee", board: "@sam_lee", minutes: 300, score: 5, comments: 2,
        title: "Booked a room for Sunday 8pm: should college be free?",
        body: "Looking for one more speaker on the against side. @maya_r @priya_s",
      }),
    },
    {
      reason: "@priya_s mentioned you",
      row: post(5, {
        handle: "priya_s", name: "Priya S", board: "@priya_s", minutes: 540, score: 17, comments: 4,
        title: "Good moderating today",
        body: `Great job running the queue today ${you}: it moved fast and nobody got talked over.`,
      }),
    },
  ];
  return rows.map(({ reason, row }) => ({ kind: "post", item_id: row.id, score: 0, created_at: row.created_at, reason, payload: row }));
}
