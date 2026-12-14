/* The overflow broadcast: a stream for a big room that has none.

   Above a ceiling, new listeners watch a room's HLS stream instead of
   taking a seat in the call (lib/audienceMode). The stream used to be the
   recording's and nothing else, so a room whose host records nothing had
   no overflow at all. This is the stream such a room gets: the same
   picture LiveKit films for a recording (lib/recordingEgress), written to
   a folder of its own (lib/recordingParts overflowFiles), with none of a
   recording's bookkeeping. No part is claimed, no recording address is
   written, nothing counts toward the host's allowance, there is no
   transcript, and its files are deleted when it ends.

   Who starts it: the token route, after it has answered. Each audience
   member who joins a room with no stream has the room's audience counted,
   and at four fifths of the ceiling the stream begins (decideOverflowBroadcast).
   Who stops it: whatever ends the room (the database's own trigger,
   /api/internal/room-ended, stops everything filming it), or a recording
   starting, which takes the room's stream over (startRecordingPart).
   If it stops by itself, the room is told (overflowEnded from LiveKit's
   webhook, or tendOverflow when the webhook never comes) and the next
   arrival starts another.

   Only one can start. Starting writes the stream's address into the
   room's hls_url, and only where it is still empty: of two requests that
   arrive together, one finds it taken and stops there. */

import { RoomServiceClient, type EgressClient, type EgressInfo } from "livekit-server-sdk";
import { createAdminClient, hasAdminCredentials } from "@/lib/supabase-admin";
import { askAgain } from "@/lib/askAgain";
import { audienceThresholdFromEnv, countAudience, decideOverflowBroadcast } from "@/lib/audienceMode";
import { recorderCanSee } from "@/lib/filming";
import { egressClient, readHlsEnv, segmentPrefixOf, startSegmentsEgress, writesSegments, type HlsEnv } from "@/lib/recordingEgress";
import { OVERFLOW_ROOT, isOverflowPath, overflowFiles, overflowFolder, readOverflowPath } from "@/lib/recordingParts";
import { deleteFolder, listFolder } from "@/lib/recordingRetention";

type Admin = ReturnType<typeof createAdminClient>;

/** One line in a room's diagnostics (room_call_events) from the server,
    beside what people's pages log there (lib/roomDiag logRoomEvent).
    Best effort: it never changes what the caller does. */
export async function noteRoomEvent(admin: Admin, roomId: string, event: string, reason: string | null, meta: Record<string, unknown> = {}) {
  try {
    await admin
      .from("room_call_events")
      .insert({ user_id: null, room_id: roomId, event: event.slice(0, 40), reason: reason ? reason.slice(0, 300) : null, meta: { ...meta, from: "server" } });
  } catch {
    /* diagnostics never throw */
  }
}

export type OverflowStart =
  /** A stream was started and the room's hls_url is its address. */
  | "started"
  /** Something is already filming the room: nothing to start. */
  | "reused"
  /** Another request holds the start (or the room has since ended). */
  | "claimed"
  /** A recording began while this was starting and took the stream. */
  | "superseded";

/** Start a room's overflow broadcast, once. */
export async function startOverflowBroadcast(opts: {
  admin: Admin;
  egress: EgressClient;
  hls: HlsEnv;
  roomId: string;
  origin: string;
  /** For tests: what tells two starts of one room apart. */
  stamp?: string;
}): Promise<{ outcome: OverflowStart; egressId?: string; hlsUrl?: string }> {
  const { admin, egress, hls, roomId, origin } = opts;
  /* Idempotent, the way the recording's start is: an egress already
     writing this room's segments is the stream. */
  const active = await askAgain(() => egress.listEgress({ roomName: roomId, active: true }));
  if (active.some(writesSegments)) return { outcome: "reused" };

  const files = overflowFiles(roomId, opts.stamp ?? Date.now().toString(36));
  const hlsUrl = `${hls.publicBase.replace(/\/$/, "")}/${files.livePlaylistName}`;
  /* The claim. Only a live room with no stream takes it, so of two
     starts one writes nothing and stops here. */
  const { data: claimed, error } = await admin
    .from("debate_rooms")
    .update({ hls_url: hlsUrl })
    .eq("id", roomId)
    .eq("status", "live")
    .is("hls_url", null)
    .select("id");
  if (error) throw new Error(`claiming the stream: ${error.message}`);
  if (!claimed?.length) return { outcome: "claimed" };

  let info: EgressInfo;
  try {
    /* The room page as a signed-out visitor sees it, with no pass to
       send speech in: nothing of a recording is kept. */
    info = await startSegmentsEgress({ egress, hls, roomId, files, pageUrl: `${origin}/agora/${roomId}`, origin });
  } catch (e) {
    await admin.from("debate_rooms").update({ hls_url: null }).eq("id", roomId).eq("hls_url", hlsUrl);
    throw e;
  }

  /* A recording that started in the same second has written its own
     address over ours: the room's stream is the recording's, and this
     one would film for nobody. */
  const { data: now } = await admin.from("debate_rooms").select("hls_url, status").eq("id", roomId).maybeSingle();
  if (!now || now.status !== "live" || now.hls_url !== hlsUrl) {
    await egress.stopEgress(info.egressId).catch(() => {});
    return { outcome: "superseded", egressId: info.egressId };
  }
  return { outcome: "started", egressId: info.egressId, hlsUrl };
}

/* How lately this server looked at a room, and failed to start one: a
   burst of people arriving together asks LiveKit once, not once each,
   and a start that keeps failing is tried (and written down) every half
   minute, not on every arrival. Per server instance, which is enough to
   take the edge off; the claim above is what keeps it to one stream. */
const looked = new Map<string, number>();
const failed = new Map<string, number>();
const LOOK_EVERY_MS = 4_000;
const RETRY_AFTER_MS = 30_000;

function tooSoon(seen: Map<string, number>, roomId: string, gapMs: number, now: number): boolean {
  const last = seen.get(roomId);
  if (last !== undefined && now - last < gapMs) return true;
  if (seen.size > 500) seen.clear();
  seen.set(roomId, now);
  return false;
}

export interface OverflowRoom {
  status: string | null;
  hls_url: string | null;
  is_private?: boolean | null;
  access_mode?: string | null;
  allow_spectators?: boolean | null;
}

/** Someone from the audience has just joined a live room that has no
    stream: count the audience and, if the room is near its ceiling,
    start the overflow broadcast. Called after the token route has
    answered, so nobody's join waits on it; it never throws. */
export async function considerOverflow(roomId: string, room: OverflowRoom, origin: string, now = Date.now()): Promise<string> {
  try {
    if (room.status !== "live") return "not_live";
    if (room.hls_url) return "streaming";
    const filmable = recorderCanSee(room);
    const hls = readHlsEnv();
    const storage = !!hls && hasAdminCredentials();
    /* A room that could not be broadcast anyway is not counted. */
    if (!filmable) return "private";
    if (!storage || !hls) return "no_storage";
    const last = failed.get(roomId);
    if (last !== undefined && now - last < RETRY_AFTER_MS) return "waiting";
    if (tooSoon(looked, roomId, LOOK_EVERY_MS, now)) return "looked";

    const lkUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const egress = egressClient();
    if (!lkUrl || !apiKey || !apiSecret || !egress) return "no_livekit";
    const svc = new RoomServiceClient(lkUrl.replace(/^wss?:\/\//, "https://"), apiKey, apiSecret);
    const audienceCount = countAudience(await svc.listParticipants(roomId));
    const threshold = audienceThresholdFromEnv(process.env.HLS_AUDIENCE_THRESHOLD);
    const decision = decideOverflowBroadcast({ live: true, hlsUrl: room.hls_url, audienceCount, threshold, filmable, storage });
    if (!decision.start) return decision.why;

    const admin = createAdminClient();
    const facts = { audience: audienceCount, threshold, startAt: decision.startAt };
    try {
      const started = await startOverflowBroadcast({ admin, egress, hls, roomId, origin });
      if (started.outcome === "started" || started.outcome === "superseded") {
        await noteRoomEvent(admin, roomId, `overflow_broadcast_${started.outcome}`, `audience ${audienceCount} of ${threshold}`, { ...facts, egress: started.egressId ?? null });
      }
      return started.outcome;
    } catch (e) {
      failed.set(roomId, now);
      await noteRoomEvent(admin, roomId, "overflow_broadcast_failed", e instanceof Error ? e.message : String(e), facts);
      console.error(`[overflow] ${roomId}: start failed`, e);
      return "failed";
    }
  } catch (e) {
    /* LiveKit unreachable, or the room not yet created there: the next
       person to join asks again. */
    console.warn(`[overflow] ${roomId}:`, e instanceof Error ? e.message : e);
    return "error";
  }
}

/** When an overflow stream was started, read back from its folder's name
    (startOverflowBroadcast stamps it with the time). */
export function overflowStartedAt(hlsUrl: string): number | null {
  const folder = readOverflowPath(hlsUrl)?.folder;
  const stamp = folder ? folder.split("/")[2] : null;
  const at = stamp ? parseInt(stamp, 36) : NaN;
  return Number.isFinite(at) && at > 0 ? at : null;
}

/** A stream this young may not have its egress listed yet. */
const YOUNG_MS = 60_000;
const TEND_EVERY_MS = 20_000;
const tended = new Map<string, number>();

/** Is the room's overflow stream still being filmed? LiveKit can let an
    egress go without the webhook ever saying so (it has, for recorders),
    and the room would then go on sending new listeners to a stream that
    has stopped. If nothing is filming it, the room stops pointing at it:
    people on it fall back to the call, and the next arrival starts
    another if the room is still that big. */
export async function tendOverflowWith(
  deps: { admin: Admin; egress: EgressClient; hls: HlsEnv; fetcher?: typeof fetch },
  roomId: string,
  hlsUrl: string,
  now = Date.now()
): Promise<"not_overflow" | "young" | "running" | "cleared"> {
  const at = readOverflowPath(hlsUrl);
  if (!at?.folder || at.roomId !== roomId) return "not_overflow";
  const began = overflowStartedAt(hlsUrl);
  if (began !== null && now - began < YOUNG_MS) return "young";
  const active = await askAgain(() => deps.egress.listEgress({ roomName: roomId, active: true }));
  if (active.some(writesSegments)) return "running";
  await deps.admin.from("debate_rooms").update({ hls_url: null }).eq("id", roomId).eq("hls_url", hlsUrl);
  await noteRoomEvent(deps.admin, roomId, "overflow_broadcast_lost", "nothing is filming it any more");
  await deleteFolder(deps.hls, at.folder, deps.fetcher).catch((e) => console.error(`[overflow] ${roomId}: files left for the daily sweep`, e instanceof Error ? e.message : e));
  return "cleared";
}

/** The same, from the token route after it has answered: someone from
    the audience has joined a room whose stream is an overflow broadcast.
    At most once every 20 s per room on this server; it never throws. */
export async function tendOverflow(roomId: string, hlsUrl: string, now = Date.now()): Promise<string> {
  try {
    if (!isOverflowPath(hlsUrl)) return "not_overflow";
    const hls = readHlsEnv();
    const egress = egressClient();
    if (!hls || !egress || !hasAdminCredentials()) return "not_configured";
    if (tooSoon(tended, roomId, TEND_EVERY_MS, now)) return "looked";
    return await tendOverflowWith({ admin: createAdminClient(), egress, hls }, roomId, hlsUrl, now);
  } catch (e) {
    console.warn(`[overflow] ${roomId}: check failed`, e instanceof Error ? e.message : e);
    return "error";
  }
}

/** LiveKit's egress_ended for an overflow broadcast: the room stops
    pointing at it (viewers fall back to the call, and the next arrival
    starts another if the room is still that big), and its files go. */
export async function overflowEnded(admin: Admin, hls: HlsEnv, info: EgressInfo, fetcher: typeof fetch = fetch): Promise<"cleaned" | "left_for_sweep" | "not_overflow"> {
  const at = readOverflowPath(segmentPrefixOf(info));
  if (!at?.folder) return "not_overflow";
  const hlsUrl = `${hls.publicBase.replace(/\/$/, "")}/${at.folder}live.m3u8`;
  await admin.from("debate_rooms").update({ hls_url: null }).eq("id", at.roomId).eq("hls_url", hlsUrl);
  await noteRoomEvent(admin, at.roomId, "overflow_broadcast_ended", info.details || info.error || "stopped", { egress: info.egressId });
  try {
    await deleteFolder(hls, at.folder, fetcher);
    return "cleaned";
  } catch (e) {
    console.error(`[overflow] ${at.roomId}: files left for the daily sweep`, e instanceof Error ? e.message : e);
    return "left_for_sweep";
  }
}

/** The daily sweep: whatever overflow broadcasts left in the bucket for
    rooms that are no longer live (an end the webhook never brought, a
    delete that failed). A live room's folder is left alone. */
export async function sweepOverflowFiles(admin: Admin, hls: HlsEnv, opts: { budgetMs?: number; fetcher?: typeof fetch } = {}): Promise<{ rooms: number; files: number; failed: number }> {
  const began = Date.now();
  const summary = { rooms: 0, files: 0, failed: 0 };
  const keys = await listFolder(hls, OVERFLOW_ROOT, opts.fetcher);
  const ids = [...new Set(keys.filter((k) => isOverflowPath(k)).map((k) => readOverflowPath(k)!.roomId))];
  if (ids.length === 0) return summary;
  const { data, error } = await admin.from("debate_rooms").select("id, status").in("id", ids);
  if (error) throw new Error(`rooms with overflow files: ${error.message}`);
  const live = new Set((data ?? []).filter((r) => r.status === "live").map((r) => r.id as string));
  for (const id of ids) {
    if (live.has(id)) continue;
    if (Date.now() - began > (opts.budgetMs ?? 20_000)) break;
    try {
      summary.files += await deleteFolder(hls, overflowFolder(id), opts.fetcher);
      summary.rooms += 1;
    } catch (e) {
      summary.failed += 1;
      console.error(`[overflow] files of ${id} were not deleted:`, e instanceof Error ? e.message : e);
    }
  }
  return summary;
}
