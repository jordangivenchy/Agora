/* Reading an upright clip's script (lib/clipVertical/script) from what is
   saved about its recording. Runs on the server, as whoever asked: a
   clip of a recording they cannot open (not posted, private, gone) has
   no script. The playlist is read here too, because a browser cannot
   read it where it is kept (the bucket allows no other site to), and
   it is what turns the transcript's clock into the video's. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { parseTimeline, recordingOffset, videoTime, type TimelineSpan } from "@/components/agora/hlsTimeline";
import { readRoomCam } from "@/lib/roomCamData";
import { FACT_CHECK_SELECT, readFactChecks } from "@/lib/factCheck/verdicts";
import type { Turn } from "@/lib/floor";
import { factCard } from "./factLine";
import { sampleReactions, turnInClip, type ClipScript, type ClipSpeaker } from "./script";

/** The longest clip that is filmed: the recorder runs for as long as the clip does. */
export const MOST_SECONDS = 180;

/** The most chat lines a script carries. */
const MOST_NOTES = 400;

type SavedLine = { offset_seconds: number; end_seconds?: number | null; text?: string | null; content?: string | null; user_id: string | null };

interface ReplayRow {
  id: string;
  motion: string | null;
  host: { id: string } | null;
  speakers: Array<{ id: string; username: string | null; display_name: string | null; avatar_url: string | null; side: string | null }> | null;
  recording_url: string | null;
  recording_started_at: string | null;
  recording_cam?: boolean | null;
}

/** A speaker's side as saved ("PRO", "CON", or none in a discussion without sides). */
export function sideOf(saved: unknown): "pro" | "con" | null {
  const side = typeof saved === "string" ? saved.trim().toLowerCase() : "";
  return side === "pro" || side === "con" ? side : null;
}

/** The clip's script, or null when there is nothing this visitor may film. */
export async function readClipScript(supabase: SupabaseClient, clipId: string, fetcher: typeof fetch = fetch): Promise<ClipScript | null> {
  const { data: clip } = await supabase.from("clips").select("id, start_seconds, end_seconds, room_id").eq("id", clipId).maybeSingle();
  const start = Number(clip?.start_seconds);
  const end = Number(clip?.end_seconds);
  if (!clip?.room_id) return null;
  return readWindowScript(supabase, { clipId, roomId: clip.room_id as string, start, end }, fetcher);
}

/** The script of a window of a recording (a clip is one): `start` and
    `end` in the video's seconds. Null when this visitor may not see the
    recording, or there is nothing in the window to film. */
export async function readWindowScript(
  supabase: SupabaseClient,
  { clipId, roomId, start, end }: { clipId: string; roomId: string; start: number; end: number },
  fetcher: typeof fetch = fetch
): Promise<ClipScript | null> {
  if (!Number.isFinite(start) || !(end > start)) return null;
  const length = Math.min(MOST_SECONDS, end - start);

  /* The recording as this visitor may see it: its address comes back
     only for a posted recording, or to its host (get_debate_replay). */
  const { data: replay } = await supabase.rpc("get_debate_replay", { p_room: roomId });
  const room = replay as ReplayRow | null;
  if (!room?.recording_url || !room.recording_started_at) return null;
  const startedAtMs = Date.parse(room.recording_started_at);
  if (!Number.isFinite(startedAtMs)) return null;

  const [playlist, { data: polished }, { data: live }, { data: checkRows }] = await Promise.all([
    fetcher(room.recording_url, { cache: "no-store" }).then((r) => (r.ok ? r.text() : null)).catch(() => null),
    supabase.from("replay_transcripts").select("status, lines").eq("room_id", roomId).maybeSingle(),
    supabase.rpc("get_debate_transcript", { p_room: roomId, p_limit: 2000 }),
    supabase.from("recording_fact_checks").select(FACT_CHECK_SELECT).eq("room_id", roomId).order("offset_seconds", { ascending: true }).limit(200),
  ]);
  const spans: TimelineSpan[] = playlist ? parseTimeline(playlist) : [];
  /* The transcript's seconds, and the wall clock, on the clip's own. */
  const toClip = (seconds: number) => videoTime(spans, startedAtMs, seconds) - start;
  const wallToClipMs = (wall: number) => Math.round(toClip((wall - startedAtMs) / 1000) * 1000);
  const wallAt = (videoSeconds: number) => startedAtMs + recordingOffset(spans, startedAtMs, videoSeconds) * 1000;

  /* The full transcript when it is done; the live captions until then. */
  const done = polished as { status?: string; lines?: SavedLine[] | null } | null;
  const saved: SavedLine[] =
    done?.status === "done" && Array.isArray(done.lines) && done.lines.length
      ? done.lines
      : ((live as SavedLine[] | null) ?? []).filter((l) => typeof l.offset_seconds === "number");
  const lines = saved
    .map((l) => ({ offset_seconds: Number(l.offset_seconds), end_seconds: l.end_seconds ?? null, text: (l.text ?? l.content ?? "").trim(), user_id: l.user_id ?? null }))
    .filter((l) => l.text && Number.isFinite(l.offset_seconds))
    .sort((a, b) => a.offset_seconds - b.offset_seconds);
  const turns: Turn[] = [];
  lines.forEach((line, i) => {
    const turn = turnInClip(line, lines[i + 1], toClip, length);
    if (turn) turns.push(turn);
  });

  const speakers: ClipSpeaker[] = (room.speakers ?? []).map((p) => ({
    id: p.id,
    name: (p.display_name ?? "").trim() || p.username || "Speaker",
    avatar: p.avatar_url ?? null,
    side: sideOf(p.side),
  }));
  if (!speakers.length) return null;

  const cards = readFactChecks(checkRows)
    .map((check) => ({ check, at: toClip(check.offset_seconds) }))
    .filter(({ at }) => at >= -1 && at < length)
    .map(({ check, at }) => factCard(check, Math.max(0, at)));

  /* The audience, unless the host left it off this recording. */
  const showAudience = room.recording_cam !== false;
  const cam = showAudience ? await readRoomCam(supabase, roomId, room.host?.id ?? null, wallAt(start), wallAt(start + length)).catch(() => null) : null;

  return {
    clipId,
    roomId,
    topic: (room.motion ?? "").trim(),
    video: { src: room.recording_url, start, end: start + length },
    length,
    speakers,
    turns,
    cards,
    showAudience,
    audience: (cam?.audience ?? []).map((p) => ({ id: p.id, from: wallToClipMs(p.from), to: p.to === null ? null : wallToClipMs(p.to) })),
    /* Every line written during the clip (the frame picks which it has
       room for, and samples those: ClipBowl). */
    notes: (cam?.notes ?? []).map((n) => ({ ...n, at: wallToClipMs(n.at) })).filter((n) => n.at >= 0 && n.at <= length * 1000).slice(0, MOST_NOTES),
    names: [...(cam?.names ?? new Map<string, string>())],
    reactions: sampleReactions((cam?.reactions ?? []).map((r) => ({ ...r, at: wallToClipMs(r.at) })).filter((r) => r.at >= 0 && r.at <= length * 1000)),
  };
}
