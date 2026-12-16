/* What has been added to AgoraSphere, and what is on the way: the list
   behind the home carousel's "What's new" slide (UpdatesSlide) and the
   /updates page.

   It lives in the code so an update is written in the same change that
   ships it: add an entry at the top of UPDATES (newest first), dated the
   day it goes live, in the words a visitor would use. An entry that is
   `next` has no date; give it one and make it `shipped` when it lands.

   `milestone` marks the big ones: they are the stops on the carousel's
   path. Everything, big or small, is on the page.

   The site never says "replay" or "vod": a recording is a recording or
   a past discussion (updates.test.ts holds this list to that). */

export type ShippedUpdate = {
  id: string;
  state: "shipped";
  /** The day it went live, YYYY-MM-DD. */
  date: string;
  title: string;
  text: string;
  milestone?: boolean;
};

export type NextUpdate = {
  id: string;
  state: "next";
  title: string;
  text: string;
  milestone?: boolean;
};

export type Update = ShippedUpdate | NextUpdate;

export const UPDATES: Update[] = [
  {
    id: "news-questions",
    state: "next",
    title: "Questions on every news story",
    text: "Each story on the News page comes with questions to take a side on, drawn from the story. Tap one to join its line and be matched with someone on the other side. A story shows how many people are waiting on each question, and any room or recording already talking about it.",
  },
  {
    id: "vertical-clips",
    state: "next",
    title: "Clips as vertical videos",
    text: "Any clip of a posted recording can be made into a tall video for TikTok, Reels and Shorts: the amphitheater and the people who watched on top, the speakers below as they look in a call (profile picture in a circle, a gold line round whoever is talking), and captions with the word being said lit up. One button on the clip's page makes it; after that the button is its download.",
  },
  {
    id: "clips-in-the-feed",
    state: "next",
    title: "Clips play as you scroll",
    text: "A vertical clip in a post plays by itself, without sound, when you reach it. Tap it to fill the screen, and swipe up for the next one. Its comments, its votes and the whole discussion it came from are right under it.",
  },
  {
    id: "videos-in-posts",
    state: "shipped",
    date: "2026-12-15",
    title: "Videos in your posts",
    text: "The post window has a Video button. Add one from your phone or computer, up to 2 minutes; if yours is longer, you choose which 2 minutes to keep. It plays by itself, without sound, as people scroll to it, and a tap fills the screen. Every video is checked before it goes up, like photos are.",
    milestone: true,
  },
  {
    id: "photo-button",
    state: "shipped",
    date: "2026-12-15",
    title: "Photos are easier to add to a post",
    text: "The post window has a Photo button at the bottom, and a GIF button beside it. You can also paste a picture in or drop one on the window. Full-size phone photos are fine: they are made smaller before they go up.",
  },
  {
    id: "clip-beside-share",
    state: "shipped",
    date: "2026-12-15",
    title: "Clip is under the video",
    text: "On a recording's page, the Clip button now sits beside Share, where it used to be a small pair of scissors in the player.",
  },
  {
    id: "brighter-amphitheater",
    state: "shipped",
    date: "2026-12-14",
    title: "A brighter, livelier amphitheater",
    text: "Lanterns along the top wall light the upper rows, one worn path leads from the tunnel to the mic, and the ring at the mic glows while someone is talking. The audience view now faces the crowd, with the whole amphitheater in the picture.",
    milestone: true,
  },
  {
    id: "line-or-panel",
    state: "shipped",
    date: "2026-12-14",
    title: "A line to the mic, or a panel",
    text: "Hosts choose how people come up to speak in their room: a line that reaches the mic one at a time, or a panel the host brings people onto. A room starts with the line; the switch is in the host controls, under Room. The room shows only the controls for the one in use.",
  },
  {
    id: "room-comes-alive",
    state: "shipped",
    date: "2026-12-14",
    title: "The mic spot lights up when someone talks",
    text: "While the person at the mic is talking, the ring they stand in glows and the light over it warms, so the room shows who has the floor. People in line now walk up a place when the line moves, and a new listener rises into their seat out of the dark, where both used to jump.",
  },
  {
    id: "lanterns-on-the-top-wall",
    state: "shipped",
    date: "2026-12-14",
    title: "Lanterns light the upper rows",
    text: "A row of lanterns now stands along the top wall of the amphitheater, and their light comes down over the upper rows, so the people sitting high up are as easy to see as the ones by the stage. The audience view now faces the crowd from across the floor, where it used to look straight down on it, with the whole amphitheater in the picture, lanterns and all.",
  },
  {
    id: "whole-amphitheater-everywhere",
    state: "shipped",
    date: "2026-12-14",
    title: "The whole amphitheater, wherever it is shown",
    text: "The amphitheater beside a recording now shows the whole bowl however few people are in it, where it used to move in close on a small audience. A chat line over the crowd stands on a thin stem over whoever wrote it, without the white circle round them.",
  },
  {
    id: "big-rooms-broadcast-themselves",
    state: "shipped",
    date: "2026-12-14",
    title: "Big rooms keep letting people in",
    text: "When a public room gets very large, a broadcast now starts by itself so new listeners can keep joining, whether or not the host is recording. It is not a recording and takes nothing from the host's storage. Hosts no longer have a button for it: a line in the host controls says when it is on.",
  },
  {
    id: "path-to-the-mic",
    state: "shipped",
    date: "2026-12-14",
    title: "A path that leads to the mic",
    text: "The way from the tunnel to the mic is now one worn path across the marble, with a mark for each place in line and a bronze ring around the spot where the speaker stands. The stray stone block in the middle of the floor is gone.",
  },
  {
    id: "on-stage-in-a-second",
    state: "shipped",
    date: "2026-12-14",
    title: "On stage in about a second",
    text: "When a host brings you up, or you take an invite, you can speak almost at once. Before, your call was dropped and joined again first, which was slow and sometimes failed. An invite to the stage now stays open for two minutes, and says so if it has lapsed.",
  },
  {
    id: "post-together",
    state: "next",
    title: "Post a recording together",
    text: "Invite the people who spoke with you to post the recording alongside you, so it shows up for their followers too.",
    milestone: true,
  },
  {
    id: "emoji-from-seats-in-recordings",
    state: "shipped",
    date: "2026-12-10",
    title: "Emoji and chat from each seat",
    text: "Beside a recording, emoji now rise from the seat of whoever sent them, and each chat line is ringed to the person who wrote it. With a small audience the view moves in close. In the live amphitheater, chat lines are ringed to their writer too.",
  },
  {
    id: "clearer-mic",
    state: "shipped",
    date: "2026-12-10",
    title: "Less filtering on your microphone",
    text: "A call no longer runs the heavier background filter on your voice, or stops sending while you are quiet, which could clip the start of a sentence. With a good microphone in a quiet room, turn on Original mic sound in the call's settings to send it as it is.",
  },
  {
    id: "audience-beside-recordings",
    state: "shipped",
    date: "2026-12-10",
    title: "The audience beside a recording",
    text: "A recording now shows the amphitheater next to the video: the people who watched, in their seats, with what they wrote in chat. Click it to make it larger. Hosts choose whether to show it before they post.",
    milestone: true,
  },
  {
    id: "voice-rings",
    state: "shipped",
    date: "2026-12-10",
    title: "See who is speaking",
    text: "A ring lights up around whoever is talking. Emoji and chat messages rise from your own seat in the amphitheater, and everyone's face is bigger.",
    milestone: true,
  },
  {
    id: "delete-recording",
    state: "shipped",
    date: "2026-12-10",
    title: "Delete your recording",
    text: "Hosts can delete a recording of their own discussion, for good: right after the discussion ends, or later with the Delete button on the recording's page.",
  },
  {
    id: "recordings-open-at-once",
    state: "shipped",
    date: "2026-12-10",
    title: "Recordings open at once",
    text: "A recording starts playing as soon as you open it, from the moment someone first speaks.",
  },
  {
    id: "host-posts-recording",
    state: "shipped",
    date: "2026-12-08",
    title: "Hosts decide what happens to a recording",
    text: "When a live discussion ends, the host posts the recording, keeps it private, or trims the start and the end first.",
    milestone: true,
  },
  {
    id: "report-posts",
    state: "shipped",
    date: "2026-12-08",
    title: "Report a post or a comment",
    text: "Tell the moderators about a post or a comment that breaks the rules.",
  },
  {
    id: "edit-posts",
    state: "shipped",
    date: "2026-12-08",
    title: "Edit your posts",
    text: "Change a post after it is up. The feed is now in two columns.",
  },
  {
    id: "fact-checks",
    state: "shipped",
    date: "2026-12-06",
    title: "Fact checks on recordings",
    text: "Claims made in a discussion are checked against Wikipedia, and every verdict is shown with the recording. Recordings are deleted after 30 days.",
    milestone: true,
  },
  {
    id: "videos-in-rows",
    state: "shipped",
    date: "2026-12-06",
    title: "Videos in rows of three",
    text: "The feed and past discussions show videos in rows of three, Trending follows what people are watching now, and the player is bigger and starts on its own.",
  },
];

/** What has gone live, newest first. */
export function shippedUpdates(list: Update[] = UPDATES): ShippedUpdate[] {
  return list
    .filter((u): u is ShippedUpdate => u.state === "shipped")
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** What is on the way, in the order written. */
export function upcomingUpdates(list: Update[] = UPDATES): NextUpdate[] {
  return list.filter((u): u is NextUpdate => u.state === "next");
}

/** The carousel's path, left to right: the last few milestones, oldest
    first, then the next thing on the way (if there is one). */
export function pathStops(list: Update[] = UPDATES, behind = 4): Update[] {
  const done = shippedUpdates(list).filter((u) => u.milestone).slice(0, behind).reverse();
  const ahead = upcomingUpdates(list).filter((u) => u.milestone).slice(0, 1);
  return [...done, ...ahead];
}

/** The newest thing that has gone live: where the path stands today. */
export function latestUpdate(list: Update[] = UPDATES): ShippedUpdate | null {
  const stops = pathStops(list).filter((u): u is ShippedUpdate => u.state === "shipped");
  return stops[stops.length - 1] ?? shippedUpdates(list)[0] ?? null;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "Dec 10", or "December 10, 2026" in full. Read from the text itself,
    not through a Date: the day must not move with the reader's time
    zone, nor differ between the server's HTML and the browser's. */
export function dayLabel(date: string, full = false): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  if (!m || !month) return date;
  const day = Number(m[3]);
  return full ? `${month} ${day}, ${m[1]}` : `${month.slice(0, 3)} ${day}`;
}
