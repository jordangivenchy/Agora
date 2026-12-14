/* The Agora stage model: host-curated conversation, not an open mic.
   Role hierarchy (per participant, orthogonal to debater/spectator):
     host > cohost > speaker > audience
   Hosts come from the room's configuration — the creator, plus anyone the
   schema has marked host/cohost (scheduled panelists, pre-event co-hosts).
   The client derives sensible roles even before the stage migration is
   applied: room creator → host, debaters → speaker, everyone else audience. */

import type { DebateParticipant, DebateRoom } from "@/types/database";

export type StageRole = "host" | "cohost" | "speaker" | "audience";

export type StageParticipant = DebateParticipant & {
  stage_role?: StageRole | null;
  user: { username: string; display_name?: string | null; avatar_url: string | null };
};

export function deriveStageRole(
  p: StageParticipant,
  room: Pick<DebateRoom, "host_id">
): StageRole {
  /* Explicit promotions always win. 'audience' is NOT trusted as explicit:
     it's the column default, and the room-creation / seat-taking paths never
     set stage_role — so a debater (or the room creator) whose row reads
     'audience' almost certainly just carries the default. Trusting it locked
     real debaters out of their mic/camera in every newly created room. An
     intentional demotion sets role='spectator' too, so it still lands in the
     audience branch below. */
  if (p.stage_role && ["host", "cohost", "speaker"].includes(p.stage_role)) {
    return p.stage_role;
  }
  if (p.user_id === room.host_id) return "host";
  if (p.role === "debater") return "speaker";
  return "audience";
}

export function isHostRole(role: StageRole): boolean {
  return role === "host" || role === "cohost";
}

export function onStage(role: StageRole): boolean {
  return role !== "audience";
}

/* Raised hands, oldest first — the order the host works the queue.
   user_id tiebreak mirrors advance_speaker_queue's ORDER BY, so every
   client and the server all derive the identical line. */
export function sortRequests(list: StageParticipant[]): StageParticipant[] {
  return [...list].sort(
    (a, b) =>
      (a.hand_raised_at ?? "").localeCompare(b.hand_raised_at ?? "") ||
      a.user_id.localeCompare(b.user_id)
  );
}

/* ── One way up, per room ─────────────────────────────────────────────
   Raising a hand always means "I'd like to speak". What happens next is
   the room's choice (debate_rooms.stage_mode), and each screen shows only
   that choice's controls:

     queue  The line. A raised hand walks into the aisle and waits in
            order; the host brings the front of the line to the mic, one
            speaker at a time.
     panel  A raised hand stays in its seat and shows in the host's
            requests; the host brings anyone onto the stage, several at
            once, by bringing up a request or inviting someone.

   null is a database without the column yet: both, as it was before. */
export type StageMode = "queue" | "panel";

type ModeRoom = { stage_mode?: string | null } | null | undefined;
type LineRoom = Pick<DebateRoom, "host_id"> & { stage_mode?: string | null; mic_user_id?: string | null };

export function stageMode(room: ModeRoom): StageMode | null {
  const m = room?.stage_mode;
  return m === "queue" || m === "panel" ? m : null;
}

/* Whether this room runs the line (or might: an unknown mode keeps it). */
export function runsLine(room: ModeRoom): boolean {
  return stageMode(room) !== "panel";
}

/* Everyone waiting to speak, first to raise a hand first: in the room,
   hand up, not on the stage and not already at the mic. The line in a
   queue room, the host's requests in a panel room; the same people and
   the same order for every screen and for the database. */
export function handsUp(participants: StageParticipant[], room: LineRoom): StageParticipant[] {
  return sortRequests(
    participants.filter(
      (p) =>
        !p.left_at &&
        !!p.hand_raised_at &&
        p.user_id !== room.mic_user_id &&
        deriveStageRole(p, room) === "audience"
    )
  );
}

/* The people standing in the aisle. In a panel room, nobody. */
export function aisleLine(participants: StageParticipant[], room: LineRoom): StageParticipant[] {
  return runsLine(room) ? handsUp(participants, room) : [];
}

/* Out of their seat: at the mic, or (in a room with a line) waiting in
   the aisle. Everyone else in the audience is drawn sitting. */
export function outOfSeat(p: StageParticipant, room: LineRoom): boolean {
  if (p.user_id === room.mic_user_id) return true;
  return runsLine(room) && !!p.hand_raised_at;
}

/* An invite to the stage stays open for two minutes; after that the
   database refuses it (accept_stage_invite: invite_expired) and the
   screens stop showing it. How long one sent at `createdAt` has left, in
   milliseconds: 0 once it has lapsed. A time in the future (this
   device's clock is behind) counts as just sent. */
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

/* The database doesn't have the function yet (its migration isn't
   applied): the caller falls back to the older direct write. */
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

/* The functions, and the guards behind them, refuse with a short code
   ("owner_only") or a code and a sentence ("banned_from_room: You have
   been removed…"). What to tell the person. */
export function stageRefusalText(message: string): string {
  const spelled = /^[a-z_]+:\s*(.+)$/.exec(message);
  if (spelled) return spelled[1];
  return REFUSALS.find(([code]) => message.includes(code))?.[1] ?? message;
}

export const ROLE_LABEL: Record<StageRole, string> = {
  host: "Host",
  cohost: "Co-host",
  speaker: "Speaker",
  audience: "Audience",
};
