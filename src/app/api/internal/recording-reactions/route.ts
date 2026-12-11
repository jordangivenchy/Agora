import { NextRequest, NextResponse } from "next/server";
import { createAdminClient, hasAdminCredentials } from "@/lib/supabase-admin";
import { isRoomUuid } from "@/lib/roomLifecycle";
import { validSpeechKey } from "@/lib/recordingSpeechKey";
import { MAX_PER_PACKET, isEmoji } from "@/components/agora/crowdTalk";
import { isSender } from "@/components/agora/reactionLog";

/* The recorder telling us which emoji people sent. The page LiveKit
   films for a recording (components/agora/useRecorderReactions) posts a
   handful every few seconds: this sender, this emoji, this many taps, at
   this moment on the recorder's own clock. They are kept in
   recording_reactions for the room cam beside the recording to play back
   from each sender's seat (lib/roomCamData).

   Auth: the pass the recording was started with (lib/recordingSpeechKey),
   signed for this one room. No session, no cookie: the recorder has none. */

const MAX_ROWS = 600;
/** The recorder's clock against ours: reports held back by a bad connection can be old, never from the future. */
const OLDEST_MS = 30 * 60_000;
const AHEAD_MS = 5 * 60_000;

export async function POST(request: NextRequest) {
  try {
    const secret = process.env.LIVEKIT_API_SECRET;
    if (!secret || !hasAdminCredentials()) {
      return NextResponse.json({ error: "not_configured" }, { status: 503 });
    }
    const body = (await request.json().catch(() => null)) as { roomId?: unknown; key?: unknown; reactions?: unknown } | null;
    const roomId = body?.roomId;
    if (!isRoomUuid(roomId) || !validSpeechKey(body?.key, roomId, secret)) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }

    const now = Date.now();
    const rows: Array<{ room_id: string; sender: string; emoji: string; n: number; at: string }> = [];
    for (const raw of Array.isArray(body?.reactions) ? body.reactions.slice(0, MAX_ROWS) : []) {
      const r = raw as { id?: unknown; e?: unknown; n?: unknown; t?: unknown } | null;
      if (!r || !isSender(r.id) || !isEmoji(r.e)) continue;
      const at = Number(r.t);
      if (!Number.isFinite(at) || at < now - OLDEST_MS || at > now + AHEAD_MS) continue;
      rows.push({
        room_id: roomId,
        sender: r.id,
        emoji: r.e,
        n: Math.max(1, Math.min(MAX_PER_PACKET, Math.floor(Number(r.n)) || 1)),
        at: new Date(at).toISOString(),
      });
    }
    if (rows.length) {
      const { error } = await createAdminClient().from("recording_reactions").insert(rows);
      if (error) {
        console.error("[recording-reactions] insert failed:", error.message);
        return NextResponse.json({ error: "store_failed" }, { status: 500 });
      }
    }
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    console.error("[recording-reactions] failed:", e);
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
}
