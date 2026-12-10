/* Pretty URLs.

   Rooms:    /agora/<motion-slug>-<short8>  (e.g. /agora/voting-should-be-mandatory-6c0ba6be)
             The trailing 8 hex chars are the room id prefix — the slug is
             cosmetic and never parsed. Full-UUID links keep working.
   Accounts: /@username — rewritten by the proxy to /users/username. */

export function roomSlug(motion: string | null | undefined): string {
  return (motion ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // strip diacritics
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
}

export function roomPath(room: { id: string; motion?: string | null }): string {
  const slug = roomSlug(room.motion);
  const short = room.id.slice(0, 8);
  return slug ? `/agora/${slug}-${short}` : `/agora/${short}`;
}

/** Dedicated replay surface — same slug scheme, none of the live-room
    machinery loads. Ended rooms at /agora/<id> still render the replay
    there, so old links keep working. */
export function replayPath(room: KnownRecording): string {
  rememberRecording(room);
  const slug = roomSlug(room.motion);
  const short = room.id.slice(0, 8);
  return slug ? `/replays/${slug}-${short}` : `/replays/${short}`;
}

/* What this tab already knows about a recording it has drawn a link to
   (Jordan, 2026-12-09: opening one should feel like YouTube). A link
   carries only the first 8 characters of the id, so the page it opens
   had to ask the database for the rest before it could ask for anything
   else, with nothing but grey boxes to show meanwhile. Every card builds
   its link with replayPath, so whatever the card had (the whole id, the
   title, the picture) is kept here for that page. In the browser only: a
   server would be keeping it for everyone. */
export interface KnownRecording {
  id: string;
  motion?: string | null;
  thumbnail_url?: string | null;
}
const knownRecordings = new Map<string, KnownRecording>();
const KNOWN_LIMIT = 400;

function rememberRecording(room: KnownRecording): void {
  if (typeof window === "undefined" || !UUID_RE.test(room.id)) return;
  const short = room.id.slice(0, 8).toLowerCase();
  const had = knownRecordings.get(short);
  /* A card with less (a profile's has no picture) keeps what a fuller one gave. */
  const prev = had && had.id === room.id ? had : null;
  knownRecordings.delete(short);
  knownRecordings.set(short, {
    id: room.id,
    motion: room.motion ?? prev?.motion ?? null,
    thumbnail_url: room.thumbnail_url ?? prev?.thumbnail_url ?? null,
  });
  if (knownRecordings.size > KNOWN_LIMIT) {
    const oldest = knownRecordings.keys().next().value;
    if (oldest !== undefined) knownRecordings.delete(oldest);
  }
}

/** The recording a link's short id stands for, if this tab drew that link. */
export function knownRecording(prefix: string | null | undefined): KnownRecording | null {
  return (prefix && knownRecordings.get(prefix.toLowerCase())) || null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Route param → full uuid, or an 8-char id prefix to resolve server-side. */
export function parseRoomParam(param: string): { uuid?: string; prefix?: string } {
  const dec = decodeURIComponent(param);
  if (UUID_RE.test(dec)) return { uuid: dec.toLowerCase() };
  const m = dec.match(/([0-9a-f]{8})$/i);
  return m ? { prefix: m[1].toLowerCase() } : {};
}

export function userPath(username: string): string {
  return `/@${encodeURIComponent(username)}`;
}

/* The AgoraSphere Discord. Beta keys are handed out there and the team
   reads it, so anywhere the site names the server it should be a way in,
   not a place-name the reader has to go looking for. */
export const DISCORD_INVITE = "https://discord.gg/WqA9XyHTGc";
