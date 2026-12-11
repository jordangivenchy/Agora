/* The room cam: the amphitheater with the audience in it, in a small
   window beside a recording, kept in step with the video (RoomCam.tsx
   draws it). Jordan, 2026-12-10: "a small audience cam in our
   recordings"; "a 3d space like the ampitheater"; "if we can add real
   messages in"; "can we center it right middle"; "if we wanna make it
   larger in certain stances".

   It is drawn by the player, not filmed: LiveKit's recorder has no
   graphics card (the 3D room cut recordings off in September), and a
   picture drawn by the page can be turned off and costs the recorder
   nothing. Everything in it is worked out from what is already saved:
   who was in the room and when (debate_participants) and what was
   written in chat and when (room_messages). Nothing is read from the
   video.

   WHERE IT SITS. The bowl wants a window about a fifth of the frame
   wide, and a frame filmed with its windows centred (`.ag-cast` in
   agora.css) has no room for one beside them. So recordings begun from
   CAM_LAYOUT_SINCE are filmed with the windows moved left, which leaves
   a column down the right of the frame, and the cam sits in the middle
   of that column: clear of one window and of nine, of a shared screen,
   of the fact check (top left) and of the mark in the bottom corner. A
   recording filmed before that has no cam.

   The player cannot see which way a recording was filmed (nothing is
   read from the video, and nothing saves it), so both sides go by the
   clock: the filmed page moves its windows when the recording began at
   or after CAM_LAYOUT_SINCE (AgoraRoomPage), and the player offers the
   cam by the same rule.

   The numbers in `filmedStage` are the same rule as `.ag-cast` and
   `.ag-root--camside .ag-cast`: change one and change the other.

   One piece of logic for the website and, when it gets one, the phone
   app (Metro watches this folder). */

import { STAGE_SPOT } from "./crowdTalk";

export interface Box { x: number; y: number; w: number; h: number }

/** Windows in the middle of the frame (every recording before the cam),
    or moved left to leave the cam its column. */
export type StageLayout = "centred" | "left";

/** Recordings that begin from this moment are filmed with their windows
    moved left. Set to a moment shortly after the change went live: a
    recording begun earlier was filmed by the old page. (The evening of
    2026-12-10 in California, about twenty minutes after the deploy.)
    Do not move it earlier: a recording from before it has its windows
    centred, and the cam would be drawn over them. */
export const CAM_LAYOUT_SINCE = Date.parse("2026-12-11T00:40:00Z");

/** How a recording that began at `startedAtMs` was (or is being) filmed. */
export function layoutSince(startedAtMs: number | null | undefined, now: number = Date.now()): StageLayout {
  const began = typeof startedAtMs === "number" && Number.isFinite(startedAtMs) ? startedAtMs : now;
  return began >= CAM_LAYOUT_SINCE ? "left" : "centred";
}

/* `.ag-cast`: top 88px; bottom var(--ag-controls-h) 70 + var(--ag-controls-lift) 18 + 74; width min(88%, 1440px), centred. */
const CAST_TOP = 88;
const CAST_BOTTOM = 70 + 18 + 74;
const CAST_SHARE = 0.88;
const CAST_MAX = 1440;
/* `.ag-root--camside .ag-cast`: left 40px; width 100% - 520px; in frames
   1600px wide or more. A narrower frame keeps its windows centred: the
   column would take too much of it. */
const SIDE_LEFT = 40;
const SIDE_COLUMN = 480;
const SIDE_MIN_FRAME = 1600;

/** The frame has a column for the cam: filmed that way, and wide enough. */
function hasColumn(frameW: number, frameH: number, layout: StageLayout): boolean {
  return layout === "left" && frameW >= SIDE_MIN_FRAME && frameW > frameH;
}

/** The box every window is drawn in, in a filmed frame of this size (its own pixels). */
export function filmedStage(frameW: number, frameH: number, layout: StageLayout = "centred"): Box {
  const h = Math.max(0, frameH - CAST_TOP - CAST_BOTTOM);
  if (hasColumn(frameW, frameH, layout)) return { x: SIDE_LEFT, y: CAST_TOP, w: frameW - SIDE_LEFT - SIDE_COLUMN, h };
  const w = Math.min(frameW * CAST_SHARE, CAST_MAX);
  return { x: (frameW - w) / 2, y: CAST_TOP, w, h };
}

/** The cam's own size, in the frame's pixels: the bowl is drawn for this
    many, and scaled with the picture. */
export const CAM_W = 400;
export const CAM_H = 250;
/** Kept clear between the cam and the frame's edge. */
const CLEAR = 24;
/** How much larger the cam is drawn when the viewer enlarges it. */
export const CAM_LARGE = 1.75;

/** The cam in a frame of this size, in the frame's own pixels: in the
    middle of the column down the right. Null when the frame has no
    column (filmed with its windows centred, too narrow, or upright). */
export function planCam(frameW: number, frameH: number, layout: StageLayout): Box | null {
  if (!(frameW > 0) || !(frameH > 0) || !hasColumn(frameW, frameH, layout)) return null;
  const stage = filmedStage(frameW, frameH, layout);
  return { x: frameW - CLEAR - CAM_W, y: stage.y + stage.h / 2 - CAM_H / 2, w: CAM_W, h: CAM_H };
}

/** The cam enlarged by the viewer: about the same middle, grown leftwards
    over the windows, and kept inside the frame. */
export function enlargeCam(frameW: number, frameH: number, cam: Box): Box {
  const w = Math.min(cam.w * CAM_LARGE, frameW - CLEAR * 2);
  const h = (w / cam.w) * cam.h;
  const y = Math.max(CLEAR, Math.min(frameH - CLEAR - h, cam.y + cam.h / 2 - h / 2));
  return { x: cam.x + cam.w - w, y, w, h };
}

/* ── Who was in the seats ── */

/** Someone's time in the audience, on the wall clock (epoch ms). `to`
    null: until the end. */
export interface CamPerson { id: string; from: number; to: number | null }

/** A participant's row as it was left when the room ended. */
export interface ParticipantRow {
  user_id: string;
  role?: string | null;
  stage_role?: string | null;
  joined_at?: string | null;
  left_at?: string | null;
  last_seen_at?: string | null;
}

/** A seat goes quiet this long before it is swept (touch_seat's sweep). */
const STALE_MS = 120_000;

/** The audience from the room's rows: the same people the live room
    seats in its bowl (a spectator nobody brought on stage; AgoraRoomPage
    `audience`, stage.ts). A row holds one stay, the last, so somebody
    who came and went twice is drawn for their last visit only, and a
    speaker who started in the audience is never drawn in it. */
export function audienceOf(rows: readonly ParticipantRow[], hostId: string | null | undefined): CamPerson[] {
  const out: CamPerson[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r.user_id || r.user_id === hostId || seen.has(r.user_id)) continue;
    if (r.role !== "spectator") continue;
    if (r.stage_role === "host" || r.stage_role === "cohost" || r.stage_role === "speaker") continue;
    const from = r.joined_at ? Date.parse(r.joined_at) : NaN;
    if (!Number.isFinite(from)) continue;
    const left = r.left_at ? Date.parse(r.left_at) : NaN;
    const last = r.last_seen_at ? Date.parse(r.last_seen_at) : NaN;
    /* Left when the row says so. A row that never says (the tab was
       closed, the sweep never ran) left a little after it was last seen. */
    let to: number | null = Number.isFinite(left) && left > from ? left : null;
    if (to === null && Number.isFinite(last) && last >= from) to = last + STALE_MS;
    seen.add(r.user_id);
    out.push({ id: r.user_id, from, to });
  }
  return out.sort(byArrival);
}

function byArrival(a: CamPerson, b: CamPerson): number {
  return a.from - b.from || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Who is in the seats at `t`, in the order they sat down. `audience`
    is sorted by arrival (as `audienceOf` leaves it). */
export function presentAt(audience: readonly CamPerson[], t: number): CamPerson[] {
  const out: CamPerson[] = [];
  for (const p of audience) {
    if (p.from > t) break;
    if (p.to === null || p.to > t) out.push(p);
  }
  return out;
}

/* ── What they wrote ── */

/** A chat message: who wrote it, when (epoch ms) and the words. */
export interface CamNote { id: string; at: number; text: string }

/** Sorted by time, for `notesBetween`. */
export function sortNotes(notes: readonly CamNote[]): CamNote[] {
  return [...notes].sort((a, b) => a.at - b.at);
}

/** The video moved this far between two looks: it was moved, not played.
    What was written in between is not shown all at once. */
export const SKIP_MS = 3000;

/** The messages written after `from` and up to `to`, for a video that
    played from one to the other. Nothing when it went backwards or
    jumped: a viewer who skips ten minutes does not get ten minutes of
    chat in one burst. `sorted`: by time. */
export function playedBetween<T extends { at: number }>(sorted: readonly T[], from: number | null, to: number): T[] {
  if (from === null || to <= from || to - from > SKIP_MS) return [];
  /* The first one after `from`. */
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid].at <= from) lo = mid + 1;
    else hi = mid;
  }
  const out: T[] = [];
  for (let i = lo; i < sorted.length && sorted[i].at <= to; i++) out.push(sorted[i]);
  return out;
}
export const notesBetween: (sorted: readonly CamNote[], from: number | null, to: number) => CamNote[] = playedBetween;

/* ── What they sent ── */

/** Emoji someone sent during the recording: who (their id in the call),
    when (epoch ms), which, and how many taps it stands for. Noted by the
    page that was filmed (useRecorderReactions) and kept in
    recording_reactions, because a reaction is otherwise gone the moment
    it is drawn. Played with `playedBetween`, like the chat. */
export interface CamReaction { id: string; at: number; e: string; n: number }

/** Whose place in the cam an emoji rises from. Someone who sat in the
    audience: their own (their seat while they are in it). Someone
    listening without an account has no figure in the cam: their own id,
    which finds no place, and the emoji comes up along the bottom. Anyone
    else was on the stage (the host, a speaker): the stage. */
export function reactionFrom(id: string, inAudience: ReadonlySet<string>): string {
  return inAudience.has(id) || id.startsWith("guest-") ? id : STAGE_SPOT;
}
