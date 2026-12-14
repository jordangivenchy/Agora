import { NextRequest, NextResponse } from "next/server";
import { AccessToken, RoomServiceClient } from "livekit-server-sdk";
import { createClient } from "@/lib/supabase-server";
import { createAdminClient, hasAdminCredentials } from "@/lib/supabase-admin";
import { checkRecording, egressClient, isRecording, readHlsEnv, startRecordingPart, writesSegments } from "@/lib/recordingEgress";
import { audienceThresholdFromEnv, countAudience, overflowOn } from "@/lib/audienceMode";
import { OWN_STREAM_HOURS, ownStreamGrant, ownStreamIdentity, ownStreamLink } from "@/lib/ownStream";
import { recorderCanSee } from "@/lib/filming";
import { askAgain } from "@/lib/askAgain";

/* The live playlist dies with the stream; the recording (recording_url)
   stays so the ended room can be replayed. recording_ended_at only lands
   for rooms that were actually recording. Runs BEFORE the recorder is
   stopped: a cleared hls_url is how the LiveKit webhook tells a
   deliberate stop from a recorder that died (lib/recordingParts). */
async function markStreamStopped(
  supabase: Awaited<ReturnType<typeof createClient>>,
  roomId: string
) {
  await supabase.from("debate_rooms").update({ hls_url: null }).eq("id", roomId);
  await supabase
    .from("debate_rooms")
    .update({ recording_ended_at: new Date().toISOString() })
    .eq("id", roomId)
    .not("recording_url", "is", null)
    .is("recording_ended_at", null);
}

/* A recording that didn't start leaves a line in the room's diagnostics
   (room_call_events, beside what the host's page logs there), saying at
   which step and why. On 2026-12-10 three public rooms went unrecorded
   and nothing we could read said what had happened: the request reached
   this route and stopped before LiveKit was asked to film. Best effort;
   it never changes the answer. */
async function noteStartFailure(roomId: string, userId: string, step: string, why: unknown, attempt: unknown) {
  /* The page says how many starts have failed before this one: past a
     dozen, a fault that lasts stops being written down. */
  const n = typeof attempt === "number" && Number.isFinite(attempt) ? attempt : 0;
  if (!hasAdminCredentials() || n >= 12) return;
  const reason = `${step}: ${why instanceof Error ? why.message : String(why)}`.slice(0, 300);
  try {
    await createAdminClient()
      .from("room_call_events")
      .insert({ user_id: userId, room_id: roomId, event: "recording_start_failed", reason, meta: { from: "server", attempt: n } });
  } catch {
    /* diagnostics never throw */
  }
}

/**
 * What films a room, for its host: the recording (HLS, on our storage)
 * and the host's own stream out to TikTok, Twitch or YouTube.
 *
 * POST { roomId, action: "start_hls" }       → { egressId, hlsUrl, part }
 * POST { roomId, action: "check_recording" } → { state }
 * POST { roomId, action: "stop", egressId }  → { ok }
 * POST { roomId, action: "stop_all" }        → { ok, stopped }
 * POST { roomId, action: "status" }          → { egressId | null, hlsConfigured,
 *   overflow: { on, audience, threshold } } — `on` while new listeners are
 *   being sent to the broadcast (the host's one status line)
 * POST { roomId, action: "own_link" }        → { url, hours } — a link for
 *   OBS or Streamlabs on the host's computer (lib/ownStream)
 *
 * Host-only, same authorization pattern as host-mute. We no longer
 * restream ourselves (`start`, retired October 2026 — see below).
 */
export async function POST(request: NextRequest) {
  try {
    const { roomId, action, egressId, attempt } = await request.json();
    if (!roomId || !["start", "start_hls", "stop", "stop_all", "status", "check_recording", "own_link"].includes(action)) {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

    const { data: room } = await supabase
      .from("debate_rooms")
      .select("host_id, status, hls_url, is_private, access_mode, allow_spectators")
      .eq("id", roomId)
      .maybeSingle();
    if (!room || room.host_id !== user.id) {
      return NextResponse.json({ error: "Host only" }, { status: 403 });
    }

    const egress = egressClient();
    if (!egress) {
      return NextResponse.json({ error: "LiveKit not configured" }, { status: 500 });
    }

    /* The host's own restream: nothing starts here. They get a link to
       the room's broadcast view with a watch-only, hidden pass in it, for
       OBS on their own computer to film and send out (lib/ownStream). */
    if (action === "own_link") {
      const lkUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;
      const apiKey = process.env.LIVEKIT_API_KEY;
      const apiSecret = process.env.LIVEKIT_API_SECRET;
      if (!lkUrl || !apiKey || !apiSecret) {
        return NextResponse.json({ error: "LiveKit not configured" }, { status: 500 });
      }
      if (room.status !== "live") {
        return NextResponse.json({ error: "Room isn't live" }, { status: 400 });
      }
      const pass = new AccessToken(apiKey, apiSecret, {
        identity: ownStreamIdentity(crypto.randomUUID().slice(0, 8)),
        name: "Stream",
        ttl: `${OWN_STREAM_HOURS}h`,
      });
      pass.addGrant(ownStreamGrant(roomId));
      return NextResponse.json({
        url: ownStreamLink(request.nextUrl.origin, roomId, lkUrl, await pass.toJwt()),
        hours: OWN_STREAM_HOURS,
      });
    }
    const hlsEnv = readHlsEnv();
    const hlsConfigured = !!hlsEnv && hasAdminCredentials();

    if (action === "status") {
      /* Never the recorder: a recorded room has one running all along,
         and reporting it made the old Restream box read LIVE in every
         recorded room — with a Stop that ended the recording. (Only a
         restream begun before they were retired can turn up here now.) */
      const active = await egress.listEgress({ roomName: roomId, active: true });
      /* Whether the room is big enough that new listeners are being sent
         to its stream: the same count and ceiling the token route uses.
         The stream runs itself (lib/overflowBroadcast); this is only so
         the host can be told. Not known is "no". */
      const threshold = audienceThresholdFromEnv(process.env.HLS_AUDIENCE_THRESHOLD);
      let audience: number | null = null;
      if (room.status === "live" && room.hls_url) {
        try {
          const lkUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;
          const apiKey = process.env.LIVEKIT_API_KEY;
          const apiSecret = process.env.LIVEKIT_API_SECRET;
          if (lkUrl && apiKey && apiSecret) {
            const svc = new RoomServiceClient(lkUrl.replace(/^wss?:\/\//, "https://"), apiKey, apiSecret);
            audience = countAudience(await svc.listParticipants(roomId));
          }
        } catch {
          /* LiveKit unreachable: say nothing */
        }
      }
      return NextResponse.json({
        /* Never anything writing segments (the recorder, or the overflow
           broadcast): see above. */
        egressId: active.find((e) => !writesSegments(e))?.egressId ?? null,
        hlsConfigured,
        overflow: { on: audience !== null && overflowOn(room.status === "live", room.hls_url, audience, threshold), audience, threshold },
      });
    }

    /* The host's page asks every little while during a recorded call: a
       recorder LiveKit has let go of is closed and the next part starts
       (lib/recordingEgress), whether or not the webhook said so. */
    if (action === "check_recording") {
      if (!hlsEnv || !hasAdminCredentials()) return NextResponse.json({ state: "idle" });
      const state = await checkRecording(createAdminClient(), egress, hlsEnv, roomId, request.nextUrl.origin);
      return NextResponse.json({ state });
    }

    if (action === "start_hls") {
      /* Where a start that fails was when it did, for the room's
         diagnostics (noteStartFailure). */
      let step = "asking LiveKit what is filming";
      try {
        /* Idempotent: an HLS egress already filming this room is reused —
           the auto-start on the host's client can fire safely on reconnects.
           Asked twice if need be: this is the first thing said to LiveKit,
           and the one that failed in the rooms that went unrecorded
           (lib/askAgain). */
        {
          const active = await askAgain(() => egress.listEgress({ roomName: roomId, active: true }));
          const existing = active.find(isRecording);
          if (existing) {
            return NextResponse.json({ egressId: existing.egressId, reused: true });
          }
        }
        if (!hlsConfigured || !hlsEnv) {
          return NextResponse.json({ error: "hls_not_configured" }, { status: 400 });
        }
        if (room.status !== "live") {
          await noteStartFailure(roomId, user.id, "room", `status is ${room.status}`, attempt);
          return NextResponse.json({ error: "Room isn't live" }, { status: 400 });
        }
        /* Followers/friends/community rooms must not broadcast: the HLS
           playlist sits on a public bucket at a room-id-derived URL, so any
           link-holder could watch it, bypassing the access gate. These
           rooms are small by nature (no overflow), so skipping HLS costs
           nothing. */
        if (room.is_private && ["followers", "friends", "community"].includes(room.access_mode)) {
          return NextResponse.json({ error: "private_no_broadcast" }, { status: 409 });
        }
        /* Nor any other room the recorder cannot see: it would sit at the
           "Private room" screen for the whole call and record nothing
           (lib/filming recorderCanSee has what happened). */
        if (!recorderCanSee(room)) {
          return NextResponse.json({ error: "private_no_broadcast" }, { status: 409 });
        }
        /* VOD gating: recording is a host choice (Settings → Recordings),
           and stops being offered once the host's storage allowance is
           full — the allowance is the paid-plan lever. Both answers are
           benign choices, not faults; the auto-start client skips quietly.
           A pre-migration DB returns null and fails open. */
        step = "reading the host's allowance";
        const { data: vod } = await supabase.rpc("get_recording_usage");
        if (vod && typeof vod === "object") {
          const v = vod as { used_bytes?: number; limit_mb?: number; record_debates?: boolean };
          if (v.record_debates === false) {
            return NextResponse.json({ error: "recording_disabled" }, { status: 409 });
          }
          if ((v.used_bytes ?? 0) >= (v.limit_mb ?? 5120) * 1024 * 1024) {
            return NextResponse.json({ error: "storage_full" }, { status: 409 });
          }
        }
        /* Nothing is filming (checked above), so a part still marked open
           ended without word from LiveKit; the next part starts after it —
           a host who stops and starts again keeps the earlier part. */
        step = "starting the recorder";
        const started = await startRecordingPart({
          admin: createAdminClient(),
          egress,
          hls: hlsEnv,
          roomId,
          origin: request.nextUrl.origin,
          closeOpen: true,
        });
        if (!started) {
          await noteStartFailure(roomId, user.id, step, "another start holds the claim", attempt);
          return NextResponse.json({ error: "recording_starting" }, { status: 409 });
        }
        return NextResponse.json({ egressId: started.egressId, hlsUrl: started.hlsUrl, part: started.part });
      } catch (e) {
        await noteStartFailure(roomId, user.id, step, e, attempt);
        throw e;
      }
    }

    /* Closing the stage stops everything filming it — an egress left
       running against an ended room films a black page and bills minutes. */
    if (action === "stop_all") {
      await markStreamStopped(supabase, roomId);
      const active = await egress.listEgress({ roomName: roomId, active: true });
      await Promise.allSettled(active.map((e) => egress.stopEgress(e.egressId)));
      return NextResponse.json({ ok: true, stopped: active.length });
    }

    /* Restreaming from our machines is gone: LiveKit filming the room and
       pushing it to a pasted address cost us by the minute and topped out
       at 720p. Hosts send it out themselves now (`own_link`). An app
       build from before still has the button — it is told so in words. */
    if (action === "start") {
      return NextResponse.json(
        { error: "Restreaming from here has been retired. On a computer, open the call's Settings → Restream and use the stream link with OBS or Streamlabs." },
        { status: 410 }
      );
    }

    // stop
    if (typeof egressId !== "string" || !egressId) {
      return NextResponse.json({ error: "Missing egressId" }, { status: 400 });
    }
    /* Stopping something that isn't the recording (a restream begun
       before they were retired) leaves the recording and hls_url be.
       Stopping the recording stops whichever part is filming now — a
       page can hold the id of a part that has since been replaced. */
    const target = (await egress.listEgress({ egressId }).catch(() => [])).find((e) => e.egressId === egressId);
    if (target && !writesSegments(target)) {
      await egress.stopEgress(egressId);
      return NextResponse.json({ ok: true });
    }
    await markStreamStopped(supabase, roomId);
    /* Anything writing the room's stream, an overflow broadcast included:
       hls_url has just been cleared, and a stream nothing points at films
       for nobody. A room still big enough gets a new one by itself. */
    const recorders = (await egress.listEgress({ roomName: roomId, active: true })).filter(writesSegments);
    const ids = new Set([...recorders.map((e) => e.egressId), ...(target ? [] : [egressId])]);
    await Promise.allSettled([...ids].map((id) => egress.stopEgress(id)));
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("egress error", e);
    /* Surface LiveKit's validation reason — "Egress failed" alone sends
       people hunting through server logs for a bad RTMP URL. */
    const msg = e instanceof Error && /invalid|missing|bad request/i.test(e.message)
      ? `Rejected by the streaming service: ${e.message.replace(/^Bad Request:\s*/i, "")}`
      : "Egress failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
