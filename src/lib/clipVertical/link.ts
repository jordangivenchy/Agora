/* A clip in a post, wide or upright. A post carries a clip as its link,
   at the end of the text (community/ClipEmbed); an upright one's link
   says so (`?vertical=1`), and the site plays the upright video in its
   place. Nothing is uploaded or kept for it: the video is the one made
   on the clip's page (lib/clipVertical/export), beside the recording in
   the bucket, and it goes when the recording does.

   Anything that doesn't know the mark (the phone app, a search) reads
   the same link as the clip it always was. No server code in here: the
   post's page loads this. */

import { stripVideoLink } from "@/lib/videos/link";

const CLIP = "/clips/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";
const UPRIGHT = new RegExp(`${CLIP}\\?(?:[^\\s#]*&)?vertical=1(?![^\\s&#])`, "i");
const ANY = new RegExp(CLIP, "i");

/** The clip a post shows: the first clip link in its text. */
export function clipIdInBody(body: string | null | undefined): string | null {
  const m = body ? ANY.exec(body) : null;
  return m ? m[1].toLowerCase() : null;
}

const LINK = /\S*\/clips\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\S*/gi;

/** The body without its clip link, or an uploaded video's: each is shown
    as a player or a chip wherever the post renders, so the bare URL would
    only repeat it as a line of text. Empty string when the link was all there was. */
export function stripClipLink(body: string | null | undefined): string {
  if (!body) return "";
  if (!clipIdInBody(body)) return stripVideoLink(body);
  return stripVideoLink(body)
    .replace(LINK, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The link a post carries a clip by. */
export function clipLink(origin: string, clipId: string, vertical = false): string {
  return `${origin}/clips/${clipId}${vertical ? "?vertical=1" : ""}`;
}

/** Whether the clip a post shows (the first link in it) is the upright one. */
export function verticalInBody(body: string | null | undefined): boolean {
  if (!body) return false;
  const first = ANY.exec(body);
  const upright = UPRIGHT.exec(body);
  return !!first && !!upright && first.index === upright.index;
}

/** Where a clip's upright video is, from where its recording is
    (<bucket>/<room>/index.m3u8 → <bucket>/<room>/clips/<clip>.mp4: the
    same place as export.ts clipFileKey). Null for an address that isn't
    laid out like that. */
export function verticalFileFor(recordingUrl: string | null | undefined, roomId: string | null | undefined, clipId: string): string | null {
  if (!recordingUrl || !roomId) return null;
  const at = recordingUrl.indexOf(`/${roomId}/`);
  return at > 0 ? `${recordingUrl.slice(0, at)}/${roomId}/clips/${clipId}.mp4` : null;
}
