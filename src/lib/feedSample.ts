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

/** Twenty sample posts, newest first; `viewer` is the signed-in username they @mention. */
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
    /* More, for a long column (Jordan, 2026-12-08: trying columns that
       scroll on their own). */
    ...([
      ["Because you follow @devon_k", "devon_k", "Devon K", "@devon_k", 610, 31, 12, "Nuclear is the only serious climate plan", "Wind and solar are great until the grid has to hold up in February. Change my mind tonight at 9."],
      ["Popular in Agora", "leah_m", "Leah M", "Agora", 700, 48, 27, "Should voting be mandatory?", "Australia does it and turnout is over 90%. Is that a better democracy or just a fuller one?"],
      ["@omar_b posted", "omar_b", "Omar B", "@omar_b", 760, 3, 0, "First room tomorrow, nervous", ""],
      ["Popular in Discussion Club", "tess_w", "Tess W", "Discussion Club", 820, 19, 8, "Social media age limits: who should enforce them?", "Parents, platforms or the government. Pick one and defend it. Everyone picks parents until they have to do it."],
      ["Because you follow @maya_r", "maya_r", "Maya R", "@maya_r", 900, 11, 5, "Recording of last night's room is up", "Forty minutes on rent control. The second half is where it gets good."],
      ["@jules_k mentioned you", "jules_k", "Jules K", "Agora", 980, 7, 2, `${you} rematch on remote work?`, "You won the room but I think the poll was rigged by your friends. Same motion, Thursday?"],
      ["Popular in Agora", "nina_p", "Nina P", "Agora", 1100, 64, 40, "Is a hot dog a sandwich", "Settling this once and for all. Formal rules, timed turns, a judge from each side."],
      ["@sam_lee posted", "sam_lee", "Sam Lee", "@sam_lee", 1200, 9, 1, "Looking for a debate partner to practise with", "Weeknights, any topic. I want to get better at rebuttals."],
      ["Because you follow @priya_s", "priya_s", "Priya S", "Agora", 1380, 26, 9, "Universal basic income: what would it actually cost?", "Every estimate I find differs by a trillion dollars. Bring sources, not vibes."],
      ["@devon_k posted", "devon_k", "Devon K", "@devon_k", 1500, 4, 0, "Hot take: the moderator should be able to mute anyone", ""],
      ["Popular in Discussion Club", "ari_g", "Ari G", "Discussion Club", 1700, 15, 6, "Should cities ban cars from downtown?", "Three cities tried it this year. Two kept it."],
      ["Because you follow @leah_m", "leah_m", "Leah M", "@leah_m", 1900, 8, 3, "Thanks for the votes everyone", "Didn't expect to win that one. Will post the sources I used."],
      ["Popular in Agora", "kai_r", "Kai R", "Agora", 2100, 37, 18, "Is college still worth it?", "Cost is up, wage premium is flat. Show me where I'm wrong."],
      ["@tess_w posted", "tess_w", "Tess W", "@tess_w", 2400, 2, 1, "Rooms at 7 or 9?", "Trying to pick a regular slot for the weekly one."],
      ["Popular in Discussion Club", "omar_b", "Omar B", "Discussion Club", 2800, 21, 14, "AI art should be allowed in competitions", "As its own category at least. Thoughts before Saturday's room?"],
    ] as const).map(([reason, handle, name, board, minutes, score, comments, title, body], i) => ({
      reason,
      row: post(6 + i, { handle, name, board, minutes, score, comments, title, body }),
    })),
  ];
  return rows.map(({ reason, row }) => ({ kind: "post", item_id: row.id, score: 0, created_at: row.created_at, reason, payload: row }));
}

/* Sample posts on one person's own profile (their u/ page), for the
   profile's Posts and Reposts tabs: ?sample=posts on /users/<handle>
   (ProfileView, development builds only; never stored). The reposts
   quote made-up handles, like the feed sample. */
export function sampleProfilePosts(handle: string, name: string | null): PostRow[] {
  const own = (n: number, p: { board?: string; title: string; body: string; minutes: number; score: number; comments: number; tag?: [string, string] }) => ({
    ...post(n, { ...p, handle, name: name || handle, board: p.board ?? `@${handle}` }),
    tag_name: p.tag?.[0] ?? null,
    tag_color: p.tag?.[1] ?? null,
  });
  const repost = (n: number, p: { from: string; by: string; title: string; body: string; minutes: number; score: number; comments: number }) => ({
    ...own(n, { title: p.title, body: "", minutes: p.minutes, score: p.score, comments: p.comments }),
    is_repost: true,
    repost_of: `00000000-0000-4000-8000-${String(n + 50).padStart(12, "0")}`,
    orig_title: p.title,
    orig_body: p.body,
    orig_community_name: p.from,
    orig_author_username: p.by,
    orig_author_display_name: null,
  });
  return [
    own(101, {
      minutes: 25, score: 12, comments: 4,
      title: "Hosting a room tonight at 9: is remote work killing cities?",
      body: "Looking for two people on each side. Bring numbers, not vibes. Queue opens an hour before.",
    }),
    own(102, {
      minutes: 190, score: 31, comments: 9, tag: ["Question", "#4a9eff"],
      title: "What topic should we run back this weekend?",
      body: "Last week's free college room ran out of time with half the queue still waiting. Do it again, or something new?",
    }),
    own(103, {
      board: "Discussion Club", minutes: 600, score: 8, comments: 2,
      title: "A rule I'd like every host to try",
      body: "Two minutes per speaker, and the next person has to sum up the last point before making theirs. It slows things down in a good way.",
    }),
    own(104, {
      minutes: 1500, score: 19, comments: 6,
      title: "Thanks to everyone who came to the term limits room",
      body: "Over a hundred people stayed to the end. The recording's up for the next few weeks if you missed it.",
    }),
    repost(105, {
      from: "Agora", by: "priya_s", minutes: 300, score: 6, comments: 1,
      title: "Is a four-day work week a productivity win or a myth?",
      body: "Collecting sources before Friday's room. Drop the best studies you've seen, for or against.",
    }),
    repost(106, {
      from: "Discussion Club", by: "maya_r", minutes: 2200, score: 3, comments: 0,
      title: "Ranked-choice voting would fix more than people think",
      body: "Ran the numbers after last night's room and I'm more sure, not less.",
    }),
  ];
}
