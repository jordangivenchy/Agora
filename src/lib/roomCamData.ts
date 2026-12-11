/* What the room cam is drawn from (components/agora/roomCamPlan.ts): who
   was in the audience of a recorded discussion and when, what was
   written in chat and when, and the emoji people sent. Reads of tables
   that anyone who can open the room can already read
   (debate_participants, room_messages, recording_reactions) and of the
   writers' public names (users). */

import type { SupabaseClient } from "@supabase/supabase-js";
import { audienceOf, sortNotes, type CamNote, type CamPerson, type CamReaction, type ParticipantRow } from "@/components/agora/roomCamPlan";
import { MAX_PER_PACKET, isEmoji } from "@/components/agora/crowdTalk";

export interface RoomCamData {
  /** Everyone who sat in the audience while it was recorded, by arrival. */
  audience: CamPerson[];
  /** What was written while it was recorded, by time. */
  notes: CamNote[];
  /** The name a writer's lines are shown under. */
  names: Map<string, string>;
  /** The emoji sent while it was recorded, by time: the audience's and
      the stage's. None for a recording made before they were kept. */
  reactions: CamReaction[];
}

/** Rows asked for at a time (the database hands over no more than a
    thousand a request, whatever is asked), and the most pages of chat
    lines and of people. Past these the cam shows the first so many: a
    room that large wants one summary from the database instead of rows. */
const PAGE = 1000;
const MAX_PAGES = 5;
const MAX_SEAT_PAGES = 10;
/** Writers' names asked for at a time, and the most requests for them. */
const NAMES_AT_ONCE = 200;
const MAX_NAME_PAGES = 8;

/** The emoji sent between two moments. Nothing when they cannot be read:
    a cam without them is still the cam. */
async function readReactions(supabase: SupabaseClient, roomId: string, since: string, until: string | null): Promise<CamReaction[]> {
  const out: CamReaction[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    let q = supabase.from("recording_reactions").select("sender, emoji, n, at").eq("room_id", roomId).gte("at", since);
    if (until) q = q.lte("at", until);
    const { data, error } = await q
      .order("at", { ascending: true })
      .order("id", { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1);
    if (error || !data) break;
    for (const r of data as Array<{ sender: string | null; emoji: string | null; n: number | null; at: string }>) {
      const at = Date.parse(r.at);
      if (!r.sender || !isEmoji(r.emoji) || !Number.isFinite(at)) continue;
      out.push({ id: r.sender, at, e: r.emoji, n: Math.max(1, Math.min(MAX_PER_PACKET, Math.floor(Number(r.n)) || 1)) });
    }
    if (data.length < PAGE) break;
  }
  return out;
}

/** `fromMs`/`toMs`: the recording's own span on the wall clock (the end
    may not be known). Chat written outside it is not read. With nobody
    in the audience the answer is an empty one, and the cam shows the
    amphitheater with its seats empty (Jordan's choice, 2026-12-10: the
    column beside the windows is not left bare). Null only when the room
    could not be read at all. */
export async function readRoomCam(
  supabase: SupabaseClient,
  roomId: string,
  hostId: string | null | undefined,
  fromMs: number,
  toMs: number | null
): Promise<RoomCamData | null> {
  const rows: ParticipantRow[] = [];
  for (let page = 0; page < MAX_SEAT_PAGES; page++) {
    const { data, error } = await supabase
      .from("debate_participants")
      .select("user_id, role, stage_role, joined_at, left_at, last_seen_at")
      .eq("room_id", roomId)
      .order("joined_at", { ascending: true })
      .order("user_id", { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1);
    if (error || !data) break;
    rows.push(...(data as ParticipantRow[]));
    if (data.length < PAGE) break;
  }
  if (!rows.length) return null;
  const end = toMs !== null && Number.isFinite(toMs) ? toMs : null;
  /* Only people who were there while it was being recorded. */
  const audience = audienceOf(rows, hostId).filter((p) => (end === null || p.from < end) && (p.to === null || p.to > fromMs));
  const since = new Date(fromMs - 5000).toISOString();
  const until = end === null ? null : new Date(end + 5000).toISOString();
  const reactions = await readReactions(supabase, roomId, since, until).catch(() => []);
  /* Chat is shown over its writer's seat: with no seats taken there is
     none to read. (Emoji still are: the stage sends them too.) */
  if (!audience.length) return { audience, notes: [], names: new Map(), reactions };

  const notes: CamNote[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    let q = supabase.from("room_messages").select("user_id, content, created_at").eq("room_id", roomId).gte("created_at", since);
    if (until) q = q.lte("created_at", until);
    const { data: lines, error: failed } = await q.order("created_at", { ascending: true }).range(page * PAGE, page * PAGE + PAGE - 1);
    if (failed || !lines) break;
    for (const l of lines as Array<{ user_id: string | null; content: string | null; created_at: string }>) {
      const at = Date.parse(l.created_at);
      const text = (l.content ?? "").trim();
      if (l.user_id && text && Number.isFinite(at)) notes.push({ id: l.user_id, at, text });
    }
    if (lines.length < PAGE) break;
  }

  /* The writers' names: only columns of `users` the browser may read. */
  const names = new Map<string, string>();
  const writers = [...new Set(notes.map((n) => n.id))].slice(0, NAMES_AT_ONCE * MAX_NAME_PAGES);
  for (let i = 0; i < writers.length; i += NAMES_AT_ONCE) {
    const { data: people } = await supabase.from("users").select("id, username, display_name").in("id", writers.slice(i, i + NAMES_AT_ONCE));
    for (const u of (people ?? []) as Array<{ id: string; username: string | null; display_name: string | null }>) {
      const name = (u.display_name ?? "").trim() || u.username || "";
      if (name) names.set(u.id, name);
    }
  }
  return { audience, notes: sortNotes(notes), names, reactions };
}
