/* A video somebody uploaded into their own post (Jordan, 2026-12-15:
   "a short in a user post, like how someone does on Twitter"). Two
   minutes at most; recordings of rooms are another thing, and have no
   such limit. The post carries it as a link at the end of its text, as
   it does a clip (lib/clipVertical/link), with the shape of it:

     <site>/videos/<whose>/<which>?s=720x1280

   Both ids are written in letters, a to p for 0 to f: the blocked words
   list (lib/cleanText) reads the numbers of an ordinary id as letters
   ("7175"), and would turn away one post in three hundred for its link.

   Only api/videos/<id>/finish puts anything where that points, after
   looking at it, so a link somebody types by hand shows nothing. No
   server code in here: the post's page loads this. */

const ID = "[a-p]{32}";
const ANY = new RegExp(`/videos/(${ID})/(${ID})(?![a-z])(?:\\?(\\S*))?`, "i");
const LINK = new RegExp(`\\S*/videos/${ID}/${ID}(?![a-z])\\S*`, "gi");

/** The longest a video in a post may be, in seconds. */
export const MAX_VIDEO_SECONDS = 120;
/** It is sent in pieces: more than 4.5 MB at once is refused by the host. */
export const PART_BYTES = 4 * 1024 * 1024;
export const MOST_PARTS = 16;
/** The characters its link may take of a post's text. */
export const LINK_ROOM = 160;

export type UploadedVideo = { id: string; src: string; poster: string; width: number; height: number };

const toLetters = (uuid: string) => uuid.replace(/-/g, "").replace(/./g, (c) => "abcdefghijklmnop"[parseInt(c, 16)]);
/** The id in those letters, or null when that isn't one. */
export function fromLetters(word: string): string | null {
  if (!/^[a-p]{32}$/i.test(word)) return null;
  const hex = word.toLowerCase().replace(/./g, (c) => "abcdefghijklmnop".indexOf(c).toString(16));
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/** Where a video is on the site, by the ids it is kept under (lib/videos/store). */
export const videoPath = (uid: string, id: string) => `/videos/${toLetters(uid)}/${toLetters(id)}`;

const size = (raw: string | undefined) => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 16 && n <= 4096 ? n : null;
};

/** The uploaded video a post shows: the first such link in its text. */
export function videoInBody(body: string | null | undefined): UploadedVideo | null {
  const m = body ? ANY.exec(body) : null;
  if (!m) return null;
  const [w, h] = (new URLSearchParams(m[3] ?? "").get("s") ?? "").split("x");
  const width = size(w);
  const height = size(h);
  const at = `/videos/${m[1].toLowerCase()}/${m[2].toLowerCase()}`;
  return { id: m[2].toLowerCase(), src: `${at}.mp4`, poster: `${at}.jpg`, width: width && height ? width : 16, height: width && height ? height : 9 };
}

/** The text without the link, which is shown as the video itself. */
export function stripVideoLink(body: string | null | undefined): string {
  if (!body) return "";
  if (!ANY.test(body)) return body;
  return body.replace(LINK, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** The link in a post's text as it stands, to put back after an edit. */
export function videoLinkIn(body: string | null | undefined): string | null {
  return body?.match(LINK)?.[0] ?? null;
}

export function videoLink(origin: string, path: string, width: number, height: number): string {
  return `${origin}${path}?s=${width}x${height}`;
}
