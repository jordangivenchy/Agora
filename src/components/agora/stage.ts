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
