/* Sharing to people on AgoraSphere (ShareSheet): the message that carries
   what's shared, and how the messages read it back. A share is an
   ordinary message (a DM or a group message) whose text ends with the
   page's link, after an optional note. So it needs no new column, it
   reads as a working link anywhere the card isn't drawn (the phone app,
   an email notice), and the site's message threads draw it as a card
   (messages/SharedCard): a post (or one of its comments), a recording,
   a clip. */

import { pathFor } from "./routes";

export type SharedThing =
  | { kind: "post"; postId: string; commentId: string | null }
  | { kind: "recording"; param: string }
  | { kind: "clip"; clipId: string };

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/* A link to one of our pages at the very end of the message. */
const TRAILING_LINK = /(?:^|\s)https?:\/\/([^\s/]+)(\/[^\s]*)\s*$/i;
const POST = new RegExp(`^/posts/(${UUID})/?(?:#comment-(${UUID}))?$`, "i");
/* A recording's address: /replays/<title>-<8 hex> (or a full id), and
   the room's own /agora/... address, which plays the recording once the
   room has ended. */
const RECORDING = /^\/(?:replays|agora)\/([a-z0-9-]*[0-9a-f]{8})\/?$/i;
const CLIP = new RegExp(`^/clips/(${UUID})/?$`, "i");

/* Our own hosts only: the site, its previews, this machine. A path on
   someone else's site isn't one of our posts. */
function ours(host: string): boolean {
  const h = host.toLowerCase();
  if (/(^|\.)agorasphere\.net$/.test(h) || /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h)) return true;
  return typeof window !== "undefined" && h === window.location.host.toLowerCase();
}

/** The text a share sends: the note (if any), then the page's link. */
export function shareMessage(origin: string, path: string, note?: string | null): string {
  const link = `${origin}${path}`;
  const n = (note ?? "").trim();
  return n ? `${n}\n${link}` : link;
}

/** The path a post (or one of its comments) is shared by. */
export function postSharePath(postId: string, commentId?: string | null): string {
  return pathFor.post(postId, commentId);
}

/** A message that is a share: its note and what it shares; null for any other message. */
export function readShared(content: string | null | undefined): { note: string; thing: SharedThing } | null {
  if (!content) return null;
  const m = TRAILING_LINK.exec(content);
  if (!m || !ours(m[1])) return null;
  const path = m[2];
  const note = content.slice(0, m.index).trim();
  let hit: RegExpExecArray | null;
  if ((hit = POST.exec(path))) {
    return { note, thing: { kind: "post", postId: hit[1].toLowerCase(), commentId: hit[2]?.toLowerCase() ?? null } };
  }
  if ((hit = RECORDING.exec(path))) return { note, thing: { kind: "recording", param: hit[1] } };
  if ((hit = CLIP.exec(path))) return { note, thing: { kind: "clip", clipId: hit[1].toLowerCase() } };
  return null;
}

/** A thread list's one-line preview: a share reads as such, not as its URL. */
export function messagePreview(content: string | null | undefined): string {
  const shared = readShared(content);
  if (!shared) return content ?? "";
  const t = shared.thing;
  const what = t.kind === "post" ? (t.commentId ? "Shared a comment" : "Shared a post")
    : t.kind === "recording" ? "Shared a video" : "Shared a clip";
  return shared.note ? `${shared.note} · ${what}` : what;
}
