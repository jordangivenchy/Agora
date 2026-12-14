/* Seats: the debate_participants rows for a room, read and written the
   way the website does it (app/agora/[id]/page.tsx, HostControls), under
   the same row security. Everyone in the room sees changes as they land
   through Supabase realtime. */
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { missingFunction, type Seat, type StageMode } from "./stageModel";
import { apiFetch, type ApiAuth } from "./api";
import { callSid } from "./callPresence";

const SEAT_COLUMNS = "id, room_id, user_id, role, stance, joined_at, left_at, hand_raised_at, mic_muted, stage_role, user:users(username, display_name, avatar_url)";

export async function fetchSeats(supabase: SupabaseClient, roomId: string): Promise<Seat[]> {
  const { data, error } = await supabase.from("debate_participants").select(SEAT_COLUMNS).eq("room_id", roomId).is("left_at", null);
  if (error) throw error;
  return (data ?? []) as unknown as Seat[];
}

/** Sit down: a spectator row, or the old row brought back. Cosmetic if it fails. */
export async function takeSeat(supabase: SupabaseClient, roomId: string, userId: string): Promise<void> {
  const { data: existing } = await supabase.from("debate_participants").select("id, left_at").eq("room_id", roomId).eq("user_id", userId).maybeSingle();
  if (!existing) {
    await supabase.from("debate_participants").insert({ room_id: roomId, user_id: userId, role: "spectator", stance: null });
  } else if (existing.left_at) {
    await supabase.from("debate_participants").update({ left_at: null, joined_at: new Date().toISOString() }).eq("id", existing.id);
  }
}

/** Stand up. Through the website, which asks the call first: someone still
    in the room on another device keeps their seat (the site's
    api/rooms/leave). If the site can't be asked, the row is stamped from
    here as it used to be. */
export async function vacateSeat(supabase: SupabaseClient, auth: ApiAuth, roomId: string, seatId: string): Promise<void> {
  const res = await apiFetch("/api/rooms/leave", auth, { method: "POST", body: JSON.stringify({ roomId, sid: callSid(), seatOnly: true }) }).catch(() => null);
  const answer = res?.ok ? ((await res.json().catch(() => null)) as { signedIn?: boolean } | null) : null;
  if (answer && answer.signedIn !== false) return;
  await supabase.from("debate_participants").update({ left_at: new Date().toISOString(), hand_raised_at: null }).eq("id", seatId);
}

/** Server-stamped, so the queue order is the same on every phone. */
export async function raiseHand(supabase: SupabaseClient, roomId: string, raised: boolean): Promise<string | null> {
  const { error } = await supabase.rpc("raise_hand", { p_room: roomId, p_raised: raised });
  return error ? error.message : null;
}

export function heartbeat(supabase: SupabaseClient, roomId: string): void {
  void supabase.rpc("touch_seat", { p_room: roomId }).then(undefined, () => {});
}

/* Host and co-host. Moving someone on or off the stage, locking
   requests and choosing the room's way up are the database's own
   functions (the site's HostControls, 2026-12-13): each checks who is
   asking. The direct writes stay only for a database without them. */
type Asked = { error: { message: string; code?: string } | null };
type SeatRef = Pick<Seat, "id" | "user_id">;

/** host_set_stage_role: a host or co-host moves people between the
    audience and the stage; only the room's owner makes or unmakes a
    co-host, or moves one. */
async function setStageRole(supabase: SupabaseClient, roomId: string, seat: SeatRef, role: "cohost" | "speaker" | "audience"): Promise<Asked> {
  const asked = await supabase.rpc("host_set_stage_role", { p_room: roomId, p_user: seat.user_id, p_stage_role: role });
  if (!missingFunction(asked.error)) return asked;
  return await supabase.from("debate_participants").update({ stage_role: role, hand_raised_at: null }).eq("id", seat.id);
}

export const host = {
  bringUp: (supabase: SupabaseClient, roomId: string, seat: SeatRef) => setStageRole(supabase, roomId, seat, "speaker"),
  dismiss: (supabase: SupabaseClient, seatId: string) =>
    supabase.from("debate_participants").update({ hand_raised_at: null }).eq("id", seatId),
  /** Whoever is at the mic steps down from it (which frees the mic for
      the line too); anyone else just goes back to their seat. */
  toAudience: async (supabase: SupabaseClient, room: { id: string; mic_user_id?: string | null }, seat: SeatRef): Promise<Asked> =>
    seat.user_id === room.mic_user_id ? await supabase.rpc("step_down_from_mic", { p_room: room.id }) : setStageRole(supabase, room.id, seat, "audience"),
  setCohost: (supabase: SupabaseClient, roomId: string, seat: SeatRef, make: boolean) => setStageRole(supabase, roomId, seat, make ? "cohost" : "speaker"),
  /** Through the database's function, so a co-host can do it too: the
      room's own row is only its owner's to write. */
  lockRequests: async (supabase: SupabaseClient, roomId: string, locked: boolean): Promise<Asked> => {
    const asked = await supabase.rpc("host_lock_speaker_requests", { p_room: roomId, p_locked: locked });
    if (!missingFunction(asked.error)) return asked;
    return await supabase.from("debate_rooms").update({ speaker_requests_locked: locked }).eq("id", roomId);
  },
  /** The line, or a panel. Switching to a panel frees the mic spot
      (whoever held it stays on the stage as a speaker) and stops the
      line advancing by itself. */
  setMode: (supabase: SupabaseClient, roomId: string, mode: StageMode) => supabase.rpc("host_set_stage_mode", { p_room: roomId, p_mode: mode }),
};

/** Any change to the room's seats or the room itself calls back; returns the unsubscribe. */
export function subscribeRoom(supabase: SupabaseClient, roomId: string, onChange: () => void): () => void {
  const channel: RealtimeChannel = supabase
    .channel(`app-room-${roomId}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "debate_participants", filter: `room_id=eq.${roomId}` }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "debate_rooms", filter: `id=eq.${roomId}` }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}
