/* Notification rendering — one place that knows every type's icon, copy,
   and destination. Shared by the bell dropdown and /notifications, and
   pure so the copy is unit-tested. Rows come from get_notifications()
   (20260852_notifications_v2.sql). */

import type { IconName } from "@/components/icons";
import { pathFor } from "@/lib/routes";
import { roomPath } from "@/lib/urls";
import { displayName } from "@/lib/names";
import { slugify } from "@/lib/communityUrls";

export type NotifRow = {
  id: string;
  type: string;
  actor_id: string | null;
  actor_username: string | null;
  actor_display_name: string | null;
  actor_avatar_url: string | null;
  room_id: string | null;
  room_motion: string | null;
  room_status: string | null;
  room_scheduled_start: string | null;
  post_id: string | null;
  post_title: string | null;
  community_name: string | null;
  comment_id: string | null;
  comment_excerpt: string | null;
  meta: Record<string, unknown> | null;
  read_at: string | null;
  created_at: string;
};

export type NotifFilter = "all" | "mentions" | "debates" | "posts";

export const DEBATE_TYPES = new Set([
  "room_live", "room_starting_soon", "room_invite", "followed_live", "followed_scheduled",
  "debate_replay_ready", "discussion_opened", "community_debate",
]);
export const POST_TYPES = new Set([
  "community_post", "post_comment", "post_reply", "post_upvotes", "comment_upvotes", "repost",
  "join_request", "join_approved",
]);
export const MENTION_TYPES = new Set(["mention", "new_follower", "friend_accepted"]);

export function matchesFilter(type: string, filter: NotifFilter): boolean {
  if (filter === "all") return true;
  if (filter === "mentions") return MENTION_TYPES.has(type);
  if (filter === "debates") return DEBATE_TYPES.has(type);
  return POST_TYPES.has(type);
}

export function notifIcon(type: string): IconName {
  switch (type) {
    case "post_reply":
    case "post_comment": return "message-circle";
    case "post_upvotes":
    case "comment_upvotes": return "arrow-up";
    case "repost": return "repeat";
    case "followed_scheduled": return "calendar";
    case "followed_live":
    case "room_live": return "zap";
    case "debate_replay_ready": return "play";
    case "discussion_opened": return "message-square";
    case "new_follower": return "user";
    case "friend_accepted": return "handshake";
    case "room_invite": return "send";
    case "room_starting_soon": return "bell";
    case "community_post": return "pencil";
    case "community_debate": return "landmark";
    case "mention": return "at-sign";
    case "join_request": return "user-plus";
    case "join_approved": return "check";
    default: return "bell";
  }
}

/* Actor label: "@handle" when that's all we have, the display name
   otherwise — the bell's existing convention. */
export function actorLabel(n: Pick<NotifRow, "actor_display_name" | "actor_username">, fallback = "Someone"): string {
  return displayName({ display_name: n.actor_display_name, username: n.actor_username }) || fallback;
}

function metaCount(n: NotifRow): number {
  const c = n.meta?.count;
  return typeof c === "number" && c > 1 ? c : 1;
}

function metaMilestone(n: NotifRow): number | null {
  const m = n.meta?.milestone;
  return typeof m === "number" ? m : typeof m === "string" && /^\d+$/.test(m) ? Number(m) : null;
}

/* "@x", "@x and 1 other", "@x and 4 others" — from the coalesced count. */
export function actorPhrase(n: NotifRow, fallback = "Someone"): string {
  const who = actorLabel(n, fallback);
  const others = metaCount(n) - 1;
  if (others <= 0) return who;
  return `${who} and ${others} ${others === 1 ? "other" : "others"}`;
}

export function formatScheduledStart(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(":00", "");
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return `today ${time}`;
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  if (d.toDateString() === tomorrow.toDateString()) return `tomorrow ${time}`;
  const days = (d.getTime() - now.getTime()) / 86_400_000;
  if (days > 0 && days < 7) return `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
}

const q = (s: string | null | undefined, fallback: string) => `“${s ?? fallback}”`;

/** Plain-text sentence for a notification (also used for OS/push bodies). */
export function notifText(n: NotifRow, now: Date = new Date()): string {
  const motion = q(n.room_motion, "a discussion");
  const post = q(n.post_title, "your post");
  switch (n.type) {
    case "new_follower":
      return `${actorLabel(n)} wants to be your friend`;
    case "friend_accepted":
      return `${actorLabel(n)} accepted your friend request — you're now friends`;
    case "room_live":
      return `${actorLabel(n, "A speaker")} is live: ${motion}`;
    case "followed_live":
      return `${actorLabel(n, "Someone you follow")} went live: ${motion}`;
    case "followed_scheduled": {
      const when = formatScheduledStart(
        (n.meta?.scheduled_start as string | undefined) ?? n.room_scheduled_start, now);
      return `${actorLabel(n, "Someone you follow")} scheduled ${motion}${when ? ` for ${when}` : ""}`;
    }
    case "room_starting_soon":
      return `Starting soon: ${motion}`;
    case "room_invite":
      return `${actorLabel(n, "A friend")} invited you to ${q(n.room_motion, "their room")}`;
    case "debate_replay_ready":
      return `Recorded and ready to watch: ${motion}`;
    case "discussion_opened":
      return `${actorLabel(n)} started the discussion on ${motion}`;
    case "community_post":
      return `${actorLabel(n)} posted in ${n.community_name ?? "a community you joined"}: ${q(n.post_title, "a new thread")}`;
    case "community_debate":
      return `New discussion in ${n.community_name ?? "your community"}: ${motion}`;
    case "mention":
      return `${actorLabel(n)} mentioned you in ${q(n.post_title, "a thread")}`;
    case "post_comment":
      return `${actorPhrase(n)} commented on ${post}`;
    case "post_reply":
      return `${actorPhrase(n)} replied to your comment on ${post}`;
    case "repost":
      return `${actorPhrase(n)} reposted ${post}`;
    case "post_upvotes": {
      const m = metaMilestone(n);
      return `Your post ${post} hit ${m ?? "a new"} upvotes`;
    }
    case "comment_upvotes": {
      const m = metaMilestone(n);
      return `Your comment on ${post} hit ${m ?? "a new"} upvotes`;
    }
    case "join_request":
      return `${actorPhrase(n)} applied to join ${(n.meta?.community_name as string | undefined) ?? "your community"}`;
    case "join_approved":
      return `You're in — your application to ${(n.meta?.community_name as string | undefined) ?? "the community"} was approved`;
    default:
      return "New activity";
  }
}

/** A system notification (Chrome's own, outside the page): what
    happened in a few words as the title, the thing it is about — the
    discussion, the thread, the words of the comment — as the body. The
    sentence the bell shows, split in two, so neither line repeats the
    other. */
export function notifAlert(n: NotifRow, now: Date = new Date()): { title: string; body: string } {
  const who = actorLabel(n);
  const motion = q(n.room_motion, "a discussion");
  const post = q(n.post_title, "your post");
  const community = n.community_name ?? (n.meta?.community_name as string | undefined);
  const excerpt = notifDetail(n);
  switch (n.type) {
    case "new_follower":
      return { title: `${who} wants to be your friend`, body: n.actor_display_name && n.actor_username ? `@${n.actor_username}` : "" };
    case "friend_accepted":
      return { title: `${who} accepted your friend request`, body: "You're now friends" };
    case "room_live":
      return { title: n.actor_id ? `${who} is live` : "Live now", body: `${motion} — join the amphitheater.` };
    case "followed_live":
      return { title: `${actorLabel(n, "Someone you follow")} is live`, body: `${motion} — join the amphitheater.` };
    case "followed_scheduled": {
      const when = formatScheduledStart(
        (n.meta?.scheduled_start as string | undefined) ?? n.room_scheduled_start, now);
      return { title: `${actorLabel(n, "Someone you follow")} scheduled a discussion`, body: `${motion}${when ? ` · ${when}` : ""}` };
    }
    case "room_starting_soon":
      return { title: "Starting in 30 minutes", body: `${motion} — doors are open, take your seat.` };
    case "room_invite":
      return { title: `${actorLabel(n, "A friend")} invited you to a room`, body: q(n.room_motion, "Their room") };
    case "debate_replay_ready":
      return { title: "Your recorded discussion is ready", body: `${motion} — watch it back.` };
    case "discussion_opened":
      return { title: `${who} started the discussion`, body: `On ${motion}` };
    case "community_post":
      return { title: `${who} posted in ${community ?? "a community you joined"}`, body: q(n.post_title, "A new thread") };
    case "community_debate":
      return { title: `New discussion in ${community ?? "your community"}`, body: motion };
    case "mention":
      return { title: `${who} mentioned you`, body: `In ${q(n.post_title, "a thread")}` };
    case "post_comment":
      return { title: `${actorPhrase(n)} commented on your post`, body: excerpt ? `“${excerpt}”` : post };
    case "post_reply":
      return { title: `${actorPhrase(n)} replied to your comment`, body: excerpt ? `“${excerpt}”` : `On ${post}` };
    case "post_upvotes": {
      const m = metaMilestone(n);
      return { title: `Your post hit ${m ?? "a new"} upvotes`, body: post };
    }
    case "comment_upvotes": {
      const m = metaMilestone(n);
      return { title: `Your comment hit ${m ?? "a new"} upvotes`, body: `On ${post}` };
    }
    case "repost":
      return { title: `${actorPhrase(n)} reposted your post`, body: post };
    case "join_request":
      return { title: `${actorPhrase(n)} applied to join ${community ?? "your community"}`, body: "Waiting for your answer" };
    case "join_approved":
      return { title: "You're in", body: `Your application to ${community ?? "the community"} was approved` };
    default:
      return { title: "AgoraSphere", body: "New activity" };
  }
}

/** One system notification per thing: the room kinds share a key per
    room — two reasons to hear one room went live make one alert, and the
    web push for it replaces the one the open page already raised — and
    everything else is its own row (a grouped row that grows replaces
    itself). */
export function notifTag(n: Pick<NotifRow, "id" | "type" | "room_id">): string {
  if (n.room_id) {
    if (n.type === "room_live" || n.type === "followed_live") return `live:${n.room_id}`;
    if (n.type === "followed_scheduled") return `scheduled:${n.room_id}`;
    if (n.type === "room_starting_soon") return `soon:${n.room_id}`;
    if (n.type === "debate_replay_ready") return `replay:${n.room_id}`;
  }
  return `n:${n.id}`;
}

/** Secondary line under the sentence, when there's something worth quoting. */
export function notifDetail(n: NotifRow): string | null {
  if ((n.type === "post_comment" || n.type === "post_reply") && n.comment_excerpt && metaCount(n) === 1) {
    return n.comment_excerpt;
  }
  return null;
}

/** Where a click goes. Rooms use the same pretty URL live or ended
    (amphitheater vs replay is decided by the room page). */
export function notifHref(n: NotifRow): string | null {
  switch (n.type) {
    case "post_comment":
    case "post_reply": {
      const replyId = typeof n.meta?.reply_id === "string" ? (n.meta.reply_id as string) : n.comment_id;
      return n.post_id ? pathFor.post(n.post_id, metaCount(n) === 1 ? replyId : null) : null;
    }
    case "comment_upvotes":
      return n.post_id ? pathFor.post(n.post_id, n.comment_id) : null;
    case "post_upvotes":
    case "repost":
    case "community_post":
    case "mention":
      return n.post_id ? pathFor.post(n.post_id) : null;
    case "discussion_opened":
      if (n.post_id) return pathFor.post(n.post_id);
      return n.room_id ? roomPath({ id: n.room_id, motion: n.room_motion }) : null;
    case "room_live":
    case "followed_live":
    case "followed_scheduled":
    case "room_starting_soon":
    case "room_invite":
    case "community_debate":
    case "debate_replay_ready":
      return n.room_id ? roomPath({ id: n.room_id, motion: n.room_motion }) : null;
    case "new_follower":
    case "friend_accepted":
      /* The standalone profile page (v2). The ?profile= fallback (rows
         with no username joined) redirects there via the homepage. */
      if (n.actor_username) return `/users/${encodeURIComponent(n.actor_username)}`;
      return n.actor_id ? `/?profile=${n.actor_id}` : null;
    case "join_request":
    case "join_approved": {
      const name = n.meta?.community_name as string | undefined;
      return name ? pathFor.community(slugify(name)) : null;
    }
    default:
      return null;
  }
}

export function timeAgo(iso: string, now: number = Date.now()): string {
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/* Preferences UI catalogue — mirrors notification_types() in SQL. */
export type PrefGroup = { title: string; items: { type: string; label: string; sub: string }[] };

export const PREF_GROUPS: PrefGroup[] = [
  {
    title: "Discussions",
    items: [
      { type: "followed_live", label: "Someone you follow goes live", sub: "The moment their amphitheater opens" },
      { type: "followed_scheduled", label: "Someone you follow schedules a discussion", sub: "So you can set a reminder early" },
      { type: "room_live", label: "Reminders you set", sub: "When a discussion you asked about goes live" },
      { type: "room_starting_soon", label: "Starting soon", sub: "30 minutes before a discussion you set a reminder for" },
      { type: "room_invite", label: "Room invites", sub: "When a friend invites you to a room" },
      { type: "debate_replay_ready", label: "Recording ready", sub: "When a discussion you hosted or spoke in is recorded" },
      { type: "discussion_opened", label: "Discussion opened", sub: "When someone starts the thread on your conversation" },
      { type: "community_debate", label: "Community discussions", sub: "When a discussion starts in a community you joined" },
    ],
  },
  {
    title: "Community",
    items: [
      { type: "community_post", label: "Community posts", sub: "When someone posts in a community you've joined" },
      { type: "post_comment", label: "Comments on your posts", sub: "Grouped when several land at once" },
      { type: "post_reply", label: "Replies to your comments", sub: "When someone answers you in a thread" },
      { type: "post_upvotes", label: "Post milestones", sub: "When a post hits 5, 25 or 100 upvotes" },
      { type: "comment_upvotes", label: "Comment milestones", sub: "When a comment hits 5 or 25 upvotes" },
      { type: "repost", label: "Reposts", sub: "When someone shares your post to another community" },
      { type: "join_request", label: "Applications", sub: "When someone applies to a community you moderate" },
      { type: "join_approved", label: "Application approved", sub: "When a community you applied to lets you in" },
    ],
  },
  {
    title: "Social",
    items: [
      { type: "new_follower", label: "Friend requests", sub: "When someone wants to be your friend" },
      { type: "friend_accepted", label: "Accepted requests", sub: "When a request you sent is accepted" },
      { type: "mention", label: "Mentions", sub: "When someone @mentions you in a post or comment" },
    ],
  },
];
