/* A host deleting their own recording, before its thirty days are up
   (Jordan, 2026-12-10: "give people the option to delete").

   Nothing new is needed to delete one: the daily job already does it
   for a recording whose time is up (lib/recordingRetention: empty the
   room's folder in the bucket, then forget_recording for the database
   half: transcript, fact checks and clips go, the discussion and its
   comments stay). So a host's delete brings that time forward to now
   and runs the same two steps at once. If the files cannot all be
   deleted this minute, the recording is still due, and the daily job
   finishes it: asked for once, it goes. It cannot be undone. */

import type { createAdminClient } from "@/lib/supabase-admin";
import type { HlsEnv } from "@/lib/recordingEgress";
import { deleteRoomFiles } from "@/lib/recordingRetention";

type Admin = ReturnType<typeof createAdminClient>;

export interface DeletableRoom {
  host_id: string | null;
  status: string | null;
  ended_at: string | null;
  recording_url: string | null;
  recording_ended_at: string | null;
  recording_deleted_at: string | null;
}

/** The recorder lets go of a recording a few seconds after the room
    ends. Until it has (or this long has passed), its files are still
    being written, and deleting them would leave the last ones behind. */
export const STILL_SAVING_MS = 3 * 60_000;

export type DeleteCheck =
  | { ok: true }
  /** Already deleted: nothing to do, and that is not a failure. */
  | { ok: false; gone: true }
  | { ok: false; gone?: false; status: number; error: string };

/** Whether this person may delete this room's recording, now. */
export function canDeleteRecording(room: DeletableRoom | null, userId: string | null, now = Date.now()): DeleteCheck {
  if (!userId) return { ok: false, status: 401, error: "Sign in to delete a recording." };
  if (!room) return { ok: false, status: 404, error: "That discussion wasn't found." };
  if (room.host_id !== userId) return { ok: false, status: 403, error: "Only the host can delete a recording." };
  if (room.recording_deleted_at) return { ok: false, gone: true };
  if (room.status !== "ended") return { ok: false, status: 409, error: "The room is still going. End it first." };
  if (!room.recording_url) return { ok: false, status: 404, error: "This discussion has no recording." };
  const ended = room.ended_at ? Date.parse(room.ended_at) : NaN;
  if (!room.recording_ended_at && Number.isFinite(ended) && now - ended < STILL_SAVING_MS) {
    return { ok: false, status: 409, error: "The recording is still being saved. Try again in a minute." };
  }
  return { ok: true };
}

/** Delete it: "deleted" when it is gone, "pending" when its time was
    brought forward but something is left for the daily job. */
export async function deleteRecordingNow(admin: Admin, hls: HlsEnv, roomId: string, fetcher: typeof fetch = fetch): Promise<"deleted" | "pending"> {
  /* Only this column: the trigger that stamps a recording's thirty days
     (stamp_recording_expiry) watches others, so it leaves this alone. */
  const { error: dueErr } = await admin
    .from("debate_rooms")
    .update({ recording_expires_at: new Date().toISOString() })
    .eq("id", roomId)
    .is("recording_deleted_at", null);
  if (dueErr) throw new Error(`mark due: ${dueErr.message}`);
  try {
    await deleteRoomFiles(hls, roomId, fetcher);
    const { data, error } = await admin.rpc("forget_recording", { p_room: roomId });
    if (error) throw new Error(`forget_recording: ${error.message}`);
    return data === false ? "pending" : "deleted";
  } catch (e) {
    console.error(`[recording] ${roomId} was asked to be deleted and is left for the daily job:`, e instanceof Error ? e.message : e);
    return "pending";
  }
}
