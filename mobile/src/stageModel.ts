/* The stage model, the same rules as the website's components/agora/stage.ts:
   host > cohost > speaker > audience. A promotion in stage_role wins;
   otherwise the room's creator is host, a debater is a speaker, and
   everyone else is audience. Raised hands are worked oldest first.

   The site's file is not imported as it is: it takes its seat and room
   shapes from the site's own types, and the app's seat is its own. So
   its rules are written out again here, each one the same as there:
   one way up per room, how long an invite stays open, and what to say
   when the database refuses. A rule changed there is changed here. */

export type StageRole = "host" | "cohost" | "speaker" | "audience";

export interface SeatUser {
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
}

export interface Seat {
  id: string;
  room_id: string;
  user_id: string;
  role: "debater" | "spectator";
  stance: string | null;
  joined_at: string;
  left_at: string | null;
  hand_raised_at: string | null;
  mic_muted: boolean;
  stage_role: StageRole | null;
  user: SeatUser | SeatUser[] | null;
}

export function seatUser(seat: Seat): SeatUser | null {
  return Array.isArray(seat.user) ? seat.user[0] ?? null : seat.user;
}

export function seatName(seat: Seat): string {
  const u = seatUser(seat);
  return u?.display_name?.trim() || (u?.username ? `@${u.username}` : "Someone");
}

export function deriveStageRole(seat: Seat, hostId: string): StageRole {
  if (seat.stage_role && ["host", "cohost", "speaker"].includes(seat.stage_role)) return seat.stage_role;
  if (seat.user_id === hostId) return "host";
  if (seat.role === "debater") return "speaker";
  return "audience";
}

export const isHostRole = (r: StageRole) => r === "host" || r === "cohost";
export const onStage = (r: StageRole) => r !== "audience";

export function sortRequests(list: Seat[]): Seat[] {
  return [...list].sort((a, b) => (a.hand_raised_at ?? "").localeCompare(b.hand_raised_at ?? "") || a.user_id.localeCompare(b.user_id));
}

export const ROLE_LABEL: Record<StageRole, string> = { host: "Host", cohost: "Co-host", speaker: "Speaker", audience: "Audience" };

/* ── One way up, per room (stage.ts, 2026-12-13) ──────────────────────
   Raising a hand always means "I'd like to speak". What happens next is
   the room's choice (debate_rooms.stage_mode), and each screen shows only
   that choice's controls:

     queue  The line. A raised hand walks into the aisle and waits in
            order; the host brings the front of the line to the mic, one
            speaker at a time.
     panel  A raised hand stays in its seat and shows in the host's
            requests; the host brings anyone onto the stage, several at
            once, by bringing up a request or inviting someone.

   null is a room read without the column: both, as it was before. */
export type StageMode = "queue" | "panel";

type ModeRoom = { stage_mode?: string | null } | null | undefined;
type LineRoom = { host_id: string; stage_mode?: string | null; mic_user_id?: string | null };

export function stageMode(room: ModeRoom): StageMode | null {
  const m = room?.stage_mode;
  return m === "queue" || m === "panel" ? m : null;
}

/** Whether this room runs the line (or might: an unknown mode keeps it). */
export function runsLine(room: ModeRoom): boolean {
  return stageMode(room) !== "panel";
}

/** Everyone waiting to speak, first to raise a hand first: in the room,
    hand up, not on the stage and not already at the mic. The line in a
    queue room, the host's requests in a panel room; the same people and
    the same order for every screen and for the database. */
export function handsUp(seats: Seat[], room: LineRoom): Seat[] {
  return sortRequests(seats.filter((s) => !s.left_at && !!s.hand_raised_at && s.user_id !== room.mic_user_id && deriveStageRole(s, room.host_id) === "audience"));
}

/** The people standing in the aisle. In a panel room, nobody. */
export function aisleLine(seats: Seat[], room: LineRoom): Seat[] {
  return runsLine(room) ? handsUp(seats, room) : [];
}

/** Out of their seat: at the mic, or (in a room with a line) waiting in
    the aisle. Everyone else in the audience is drawn sitting. */
export function outOfSeat(seat: Seat, room: LineRoom): boolean {
  if (seat.user_id === room.mic_user_id) return true;
  return runsLine(room) && !!seat.hand_raised_at;
}

/* An invite to the stage stays open for two minutes; after that the
   database refuses it (accept_stage_invite: invite_expired) and the
   screens stop showing it. How long one sent at `createdAt` has left, in
   milliseconds: 0 once it has lapsed. A time in the future (this
   phone's clock is behind) counts as just sent. */
export const INVITE_OPEN_MS = 120_000;

export function inviteTimeLeft(createdAt: string | null | undefined, now: number): number {
  const sent = createdAt ? Date.parse(createdAt) : NaN;
  if (!Number.isFinite(sent)) return INVITE_OPEN_MS;
  const age = Math.max(0, now - sent);
  return Math.max(0, INVITE_OPEN_MS - age);
}

/* ── The database's stage functions ───────────────────────────────────
   Going up on an invite (accept_stage_invite) and a host moving someone
   (host_set_stage_role) are functions on the database, which checks who
   is asking; nobody can write themselves onto the stage. Two helpers for
   whoever calls them. */
type DbError = { code?: string; message: string };

/** The database doesn't have the function: the caller falls back to the
    older direct write. */
export function missingFunction(error: DbError | null | undefined): boolean {
  if (!error) return false;
  return error.code === "PGRST202" || /could not find the function/i.test(error.message);
}

const REFUSALS: [code: string, text: string][] = [
  ["invite_not_found", "That invite is no longer open."],
  ["invite_not_pending", "That invite is no longer open."],
  ["invite_withdrawn", "That invite is no longer open."],
  ["invite_already_answered", "That invite is no longer open."],
  ["invite_expired", "That invite is no longer open."],
  ["room_not_active", "This room has ended."],
  ["requests_locked", "The host has paused requests to speak."],
  ["owner_only", "Only the person who started the room can do that."],
  ["not_host", "Only a host of this room can do that."],
  ["row-level security", "Only a host of this room can do that."],
  ["not_in_room", "They've left the room."],
  ["banned_from_room", "They were removed from this room."],
  ["not_authenticated", "Sign in to do that."],
  ["stage_role_not_allowed", "That isn't something you can do here."],
];

/** The functions, and the guards behind them, refuse with a short code
    ("owner_only") or a code and a sentence ("banned_from_room: You have
    been removed…"). What to tell the person. */
export function stageRefusalText(message: string): string {
  const spelled = /^[a-z_]+:\s*(.+)$/.exec(message);
  if (spelled) return spelled[1];
  return REFUSALS.find(([code]) => message.includes(code))?.[1] ?? message;
}
