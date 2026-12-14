/* An upright clip's script: everything the frame draws, already on the
   clip's own clock (seconds from its first frame), so the page that is
   filmed has nothing to work out and nothing to ask for but the video.

   Made on the server from what is saved about the recording (the clip's
   window, the transcript, the fact checks, who sat in the audience and
   what they wrote and sent): lib/clipVertical/read. The pure parts are
   here. */

import type { Turn } from "@/lib/floor";
import type { CamNote, CamPerson, CamReaction } from "@/components/agora/roomCamPlan";
import type { FactCard } from "./factLine";

export interface ClipSpeaker {
  id: string;
  name: string;
  avatar: string | null;
  side: "pro" | "con" | null;
}

export interface ClipScript {
  clipId: string;
  roomId: string;
  /** The discussion's question, drawn over the amphitheater's floor. */
  topic: string;
  /** The recording and the window of it to play, in video seconds. Null
      for a made-up script (the test page): the clock runs by itself. */
  video: { src: string; start: number; end: number } | null;
  /** Seconds. */
  length: number;
  speakers: ClipSpeaker[];
  turns: Turn[];
  cards: FactCard[];
  /** The host left the audience on this recording (recording_cam). Off:
      the seats are drawn empty and no count is shown. */
  showAudience: boolean;
  /** The audience and what they wrote and sent, in the clip's
      milliseconds (the room cam's clock, with the clip's start at 0). */
  audience: CamPerson[];
  notes: CamNote[];
  names: [string, string][];
  reactions: CamReaction[];
}

/** Chat over the amphitheater is a sample, not a feed: a line every so
    often, short ones, so two or three are up at a time at most. */
const NOTE_EVERY_MS = 2200;
const NOTE_MOST_CHARS = 70;
/** Emoji: a few, not a storm. */
const REACTION_EVERY_MS = 600;
const REACTION_MOST = 2;

/** The chat lines an upright clip shows, from all that were written:
    sorted by time in, the same out. A long line is passed over for the
    next short one. */
export function sampleNotes(notes: readonly CamNote[]): CamNote[] {
  const out: CamNote[] = [];
  let last = -Infinity;
  for (const n of notes) {
    if (n.at - last < NOTE_EVERY_MS) continue;
    const text = n.text.trim().replace(/\s+/g, " ");
    if (!text || text.length > NOTE_MOST_CHARS) continue;
    out.push({ ...n, text });
    last = n.at;
  }
  return out;
}

/** The emoji it shows: spaced out, and no burst counted as more than a couple. */
export function sampleReactions(reactions: readonly CamReaction[]): CamReaction[] {
  const out: CamReaction[] = [];
  let last = -Infinity;
  for (const r of reactions) {
    if (r.at - last < REACTION_EVERY_MS) continue;
    out.push({ ...r, n: Math.min(REACTION_MOST, r.n) });
    last = r.at;
  }
  return out;
}

/** A line of the transcript as a turn on the clip's clock, cut to the
    clip. Null when it falls outside it. `toClip` maps the transcript's
    seconds to the clip's. */
export function turnInClip(
  line: { offset_seconds: number; end_seconds?: number | null; text: string; user_id: string | null },
  next: { offset_seconds: number } | undefined,
  toClip: (seconds: number) => number,
  length: number
): Turn | null {
  const text = (line.text ?? "").trim();
  if (!text || !Number.isFinite(line.offset_seconds)) return null;
  const from = toClip(line.offset_seconds);
  /* A line's end: as saved; or where the next begins; or as long as its
     words would take at an ordinary pace. */
  const paced = line.offset_seconds + Math.max(1, text.split(/\s+/).length / 2.6);
  let end = typeof line.end_seconds === "number" && line.end_seconds > line.offset_seconds ? line.end_seconds : paced;
  if (next && next.offset_seconds > line.offset_seconds) end = Math.min(end, next.offset_seconds);
  const to = toClip(end);
  if (!(to > 0) || !(from < length)) return null;
  /* Begun before the clip: its words are spread over its whole length,
     so the ones said before the first frame are simply past. */
  return { id: line.user_id, from, to: Math.min(to, length + 2), text };
}

/** Who is on stage, with whoever speaks first in the clip in the first
    tiles: the frame opens on the people it is about. */
export function openingOrder(speakers: readonly ClipSpeaker[], turns: readonly Turn[]): string[] {
  const first = new Map<string, number>();
  for (const t of turns) if (t.id && !first.has(t.id)) first.set(t.id, t.from);
  return speakers
    .map((s, i) => ({ id: s.id, at: first.get(s.id) ?? Infinity, i }))
    .sort((a, b) => a.at - b.at || a.i - b.i)
    .map((s) => s.id);
}
