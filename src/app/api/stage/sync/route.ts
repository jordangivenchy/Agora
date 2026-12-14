import { NextRequest, NextResponse } from "next/server";
import { RoomServiceClient } from "livekit-server-sdk";
import { createClient } from "@/lib/supabase-server";
import { permissionChanges, type StageSeat } from "@/lib/stagePermissions";

/* Make the call match the seats.

   Whether someone may send sound and pictures is decided by their seat
   (debate_participants, guarded by the database). A token carries the
   answer from the moment they connected; when a host brings them up, or
   sends them back, this changes the call's own permission for them in
   place, so nobody has to leave the call and join again to speak.

   It never takes anyone's word: it reads the seats, reads the call, and
   changes only the connections that disagree. So anyone in the room may
   ask (the person whose seat just changed, or the host who changed it),
   and asking twice does nothing the second time. */
export async function POST(request: NextRequest) {
  try {
    const { roomId } = await request.json();
    if (typeof roomId !== "string" || !roomId) {
      return NextResponse.json({ error: "Missing roomId" }, { status: 400 });
    }

    const lkUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    if (!lkUrl || !apiKey || !apiSecret) {
      return NextResponse.json({ error: "LiveKit not configured" }, { status: 500 });
    }

    const supabase = await createClient(request);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

    /* Row security is the gate: a room this person may not enter reads
       as no room at all. */
    const { data: room } = await supabase
      .from("debate_rooms")
      .select("host_id, status")
      .eq("id", roomId)
      .maybeSingle();
    if (!room) return NextResponse.json({ error: "Room not found" }, { status: 404 });
    if (room.status === "ended") return NextResponse.json({ ok: true, changed: 0 });

    /* Everyone seated on the stage, and whether the asker is in the room
       at all (their own seat, any role). */
    const [{ data: stage }, { data: mine }] = await Promise.all([
      supabase
        .from("debate_participants")
        .select("user_id, role, stage_role")
        .eq("room_id", roomId)
        .is("left_at", null)
        .or("role.eq.debater,stage_role.in.(host,cohost,speaker)"),
      supabase
        .from("debate_participants")
        .select("id")
        .eq("room_id", roomId)
        .eq("user_id", user.id)
        .is("left_at", null)
        .maybeSingle(),
    ]);
    if (user.id !== room.host_id && !mine) {
      return NextResponse.json({ error: "Not in this room" }, { status: 403 });
    }

    const svc = new RoomServiceClient(lkUrl.replace(/^wss?:\/\//, "https://"), apiKey, apiSecret);
    let people;
    try {
      people = await svc.listParticipants(roomId);
    } catch {
      /* No call yet (nobody has connected), or LiveKit is unreachable:
         nothing to change. The next token is minted from the seats. */
      return NextResponse.json({ ok: true, changed: 0 });
    }

    const changes = permissionChanges(
      people.map((p) => ({
        identity: p.identity,
        canPublish: !!p.permission?.canPublish,
        hidden: !!p.permission?.hidden,
        recorder: !!p.permission?.recorder,
      })),
      room.host_id,
      (stage ?? []) as StageSeat[]
    );
    /* A permission is written whole: what a token grants everyone
       (hearing the room, sending reactions) is restated beside the one
       thing that changes. */
    const results = await Promise.allSettled(
      changes.map((c) =>
        svc.updateParticipant(roomId, c.identity, {
          permission: { canPublish: c.canPublish, canSubscribe: true, canPublishData: true },
        })
      )
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed) console.warn("stage sync: some permissions did not change", { roomId, failed });

    return NextResponse.json({ ok: true, changed: changes.length - failed });
  } catch (e) {
    console.error("stage sync failed", e);
    return NextResponse.json({ error: "Failed to sync the stage" }, { status: 500 });
  }
}

/* Preflight for the app's web preview (CORS headers come from next.config). */
export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
