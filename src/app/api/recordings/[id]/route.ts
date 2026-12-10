import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase-server";
import { createAdminClient, hasAdminCredentials } from "@/lib/supabase-admin";
import { readHlsEnv } from "@/lib/recordingEgress";
import { isRoomUuid } from "@/lib/roomLifecycle";
import { canDeleteRecording, deleteRecordingNow, type DeletableRoom } from "@/lib/recordingDelete";

/* DELETE /api/recordings/<room id>: the host deletes their recording
   now, not at its thirty days (lib/recordingDelete). The video, its
   transcript, fact checks and clips go; the discussion and its comments
   stay. It cannot be undone.

   → 200 { deleted: true }   gone
   → 202 { deleted: false }  on its way: the daily job finishes it
   → 401 / 403 / 404 / 409 { error }

   A long recording is thousands of small files, deleted a thousand at
   a time. */
export const maxDuration = 60;

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isRoomUuid(id)) return NextResponse.json({ error: "That discussion wasn't found." }, { status: 404 });
  const supabase = await createClient(request);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to delete a recording." }, { status: 401 });

  const hls = readHlsEnv();
  if (!hls || !hasAdminCredentials()) {
    return NextResponse.json({ error: "Recordings can't be deleted from here right now." }, { status: 503 });
  }
  const admin = createAdminClient();
  const { data: room, error } = await admin
    .from("debate_rooms")
    .select("host_id, status, ended_at, recording_url, recording_ended_at, recording_deleted_at")
    .eq("id", id)
    .maybeSingle();
  if (error) return NextResponse.json({ error: "Couldn't read that discussion. Try again." }, { status: 500 });

  const check = canDeleteRecording(room as DeletableRoom | null, user.id);
  if (!check.ok) {
    if (check.gone) return NextResponse.json({ deleted: true });
    return NextResponse.json({ error: check.error }, { status: check.status });
  }
  try {
    const outcome = await deleteRecordingNow(admin, hls, id);
    return NextResponse.json({ deleted: outcome === "deleted" }, { status: outcome === "deleted" ? 200 : 202 });
  } catch (e) {
    console.error("[recording] delete failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Couldn't delete the recording. Try again." }, { status: 500 });
  }
}
