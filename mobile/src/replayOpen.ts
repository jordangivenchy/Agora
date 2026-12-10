/* Opening a recording from a card. The card has already been given most
   of what the page shows first: the title, the picture, the host, and
   the recording's address when the list it sits in was given one. It
   hands them over with the tap, so the page (app/replay/[id].tsx) shows
   the title and the picture at once and the player starts loading the
   video while the rest is still being read. Before, the page opened
   with only the id, and the video wasn't asked for until the database
   had answered.

   Kept here in memory, not in the link: an address in a link could be
   anyone's, and a recording opened from outside the app (a notification,
   a shared link) has nothing to hand over anyway; its page reads it all,
   as it always did. A hand-over is for the open that follows the tap:
   it is ignored a few seconds on. */
import { router } from "expo-router";

export interface ReplayHint {
  /** The room. */
  id: string;
  /** The recording's address, when the card was given it. */
  url?: string | null;
  title?: string | null;
  /** The card's own picture. */
  picture?: string | null;
  /** The host's name, as the page writes it. */
  host?: string | null;
}

const FRESH_MS = 10_000;
const KEEP = 12;
const hints = new Map<string, { hint: ReplayHint; at: number }>();

/** Open a recording's page with what the card has. `replace` swaps the page in place (one recording to the next). */
export function openReplay(hint: ReplayHint, how: "push" | "replace" = "push") {
  hints.delete(hint.id);
  hints.set(hint.id, { hint, at: Date.now() });
  for (const key of hints.keys()) {
    if (hints.size <= KEEP) break;
    hints.delete(key);
  }
  const to = { pathname: "/replay/[id]" as const, params: { id: hint.id } };
  if (how === "replace") router.replace(to);
  else router.push(to);
}

/** What the card that opened this recording handed over, if one just did. */
export function replayHint(id: string): ReplayHint | null {
  const kept = hints.get(id);
  return kept && Date.now() - kept.at < FRESH_MS ? kept.hint : null;
}

type Host = { display_name?: string | null; username?: string | null; avatar_url?: string | null };
/** A room as the lists read it. */
export interface ListedRecording {
  id: string;
  motion?: string | null;
  thumbnail_url?: string | null;
  recording_url?: string | null;
  host?: Host | Host[] | null;
}

/** The same, from a list's row: the picture is the one its card draws (the thumbnail, else the host). */
export function openListedReplay(room: ListedRecording, how: "push" | "replace" = "push") {
  const host = Array.isArray(room.host) ? room.host[0] ?? null : room.host ?? null;
  openReplay({
    id: room.id,
    url: room.recording_url ?? null,
    title: room.motion ?? null,
    picture: room.thumbnail_url || host?.avatar_url || null,
    host: host ? host.display_name?.trim() || host.username || null : null,
  }, how);
}
