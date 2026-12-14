/* Who in a call may send sound and pictures.

   The seats decide (debate_participants, and the room's owner); the call
   follows. A token is minted with the answer at the moment someone
   connects (api/livekit), and when a seat changes afterwards the call's
   own permission is changed in place to match (api/stage/sync). So
   coming up on stage no longer means leaving the call and joining it
   again, which is what made it slow and, on a bad connection, fail.

   Pure: the routes do the reading and the writing, this decides. */

export interface StageSeat {
  user_id: string;
  role: string | null;
  stage_role: string | null;
}

/* One connection to the call, as the call's own list has it. */
export interface CallPerson {
  identity: string;
  canPublish: boolean;
  /* The recorder: in the call, never part of the room. */
  hidden?: boolean;
  recorder?: boolean;
}

const ON_STAGE = new Set(["host", "cohost", "speaker"]);

/* A seat that puts its holder on the stage: a debater, or anyone the
   host made a speaker, co-host or host. The seat must be one they have
   not left; whoever reads the seats leaves the others out. */
export function seatMayPublish(seat: Pick<StageSeat, "role" | "stage_role"> | null | undefined): boolean {
  if (!seat) return false;
  return seat.role === "debater" || ON_STAGE.has(seat.stage_role ?? "");
}

/* The people in the call whose permission is not what their seat says,
   with what it should be. Someone listening without an account never
   publishes, and the recorder is left alone. */
export function permissionChanges(
  people: CallPerson[],
  hostId: string,
  seats: StageSeat[]
): { identity: string; canPublish: boolean }[] {
  const onStage = new Set(seats.filter(seatMayPublish).map((s) => s.user_id));
  const changes: { identity: string; canPublish: boolean }[] = [];
  for (const p of people) {
    if (p.hidden || p.recorder) continue;
    const want = p.identity === hostId || onStage.has(p.identity);
    if (want !== p.canPublish) changes.push({ identity: p.identity, canPublish: want });
  }
  return changes;
}

/* Ask the server to make the call match the seats (the room page, after
   a seat changed). Nothing to wait for and nothing to show: the call
   tells this connection itself when its permission changes. */
export function syncStagePermissions(roomId: string): Promise<void> {
  return fetch("/api/stage/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ roomId }),
    keepalive: true,
  }).then(
    () => undefined,
    () => undefined
  );
}
