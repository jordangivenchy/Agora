import { NextResponse } from "next/server";
import { createClient as createVisitor, type SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase-server";
import { getAppConfig } from "@/lib/appConfig";
import { signFilmLink } from "@/lib/betaGate";
import { egressClient, putObject, readHlsEnv } from "@/lib/recordingEgress";
import { isRoomUuid } from "@/lib/roomLifecycle";
import {
  MOST_AT_ONCE,
  clipBeingFilmed,
  clipFileUrl,
  clipMarkKey,
  clipMarkUrl,
  exportState,
  filmStanding,
  readMark,
  startClipExport,
  type ExportMark,
  type ExportState,
} from "@/lib/clipVertical/export";
import type { FilmProgress } from "@/lib/clipVertical/progress";
import { MOST_SECONDS, readClipScript } from "@/lib/clipVertical/read";

/* The upright (1080 × 1920) video of a clip, for TikTok, Reels and
   Shorts (lib/clipVertical/export).

   GET  /api/clips/<clip id>/vertical   where it stands
     → 200 { state: "unavailable" }           it cannot be made here
     → 200 { state: "none" | "failed" }
     → 200 { state: "making", progress }      how far along (lib/clipVertical/progress)
     → 200 { state: "ready", url }
   POST /api/clips/<clip id>/vertical   make it (signed in)
     → 200 { state: "ready", url } | 202 { state: "making", progress? }
     → 401 / 404 / 409 / 429 / 503 { error }

   LiveKit's recorder films the clip's upright page as a visitor with no
   account, so only a clip anyone may watch can be made (a posted
   recording's). It has no beta pass either: while the site is
   invite-only it is sent with a link of its own, signed by the gate's
   secret, that opens that one clip's page for five minutes
   (lib/betaGate, signFilmLink). Until 2026-12-14 nothing could be made
   while the site was invite-only: the recorder would have been shown
   the key page, and filmed that. */
export const maxDuration = 30;

type Standing = { state: "unavailable" } | { state: Exclude<ExportState, "ready">; progress?: FilmProgress } | { state: "ready"; url: string };
type Egress = NonNullable<ReturnType<typeof egressClient>>;

/** The database as a visitor with no account sees it: what the recorder will see. */
function visitor(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && anon ? createVisitor(url, anon, { auth: { persistSession: false } }) : null;
}

/** The closed-beta gate's code, as the gate itself reads it (proxy.ts); null with the gate off. */
const gateCode = () => process.env.BETA_INVITE_CODE || null;

async function clipOf(anon: SupabaseClient, clipId: string): Promise<{ roomId: string; length: number } | null> {
  const { data } = await anon.from("clips").select("room_id, start_seconds, end_seconds").eq("id", clipId).maybeSingle();
  const start = Number(data?.start_seconds);
  const end = Number(data?.end_seconds);
  if (!data?.room_id || !isRoomUuid(data.room_id) || !Number.isFinite(start) || !(end > start)) return null;
  return { roomId: data.room_id, length: Math.min(MOST_SECONDS, end - start) };
}

/** Where the film stands, from the bucket, and from LiveKit while it is
    being made. `overdue`: its recorder has been at it for longer than
    the film could take. `stopped`: its recorder has given up. */
async function standing(egress: Egress, publicBase: string, roomId: string, clipId: string, length: number): Promise<{ standing: Standing; mark: ExportMark | null; overdue: boolean; stopped: boolean }> {
  const url = clipFileUrl(publicBase, roomId, clipId);
  const [file, note] = await Promise.all([
    fetch(`${url}?t=${Date.now()}`, { method: "HEAD", cache: "no-store" }).then((r) => r.ok).catch(() => false),
    fetch(`${clipMarkUrl(publicBase, roomId, clipId)}?t=${Date.now()}`, { cache: "no-store" }).then((r) => (r.ok ? r.text() : null)).catch(() => null),
  ]);
  const mark = readMark(note);
  const { state, overdue } = exportState(file, mark, length, Date.now());
  if (state === "ready") return { standing: { state, url }, mark, overdue, stopped: false };
  if (state !== "making" || !mark) return { standing: { state }, mark, overdue, stopped: false };
  const info = mark.egressId ? (await egress.listEgress({ egressId: mark.egressId }).catch(() => []))[0] ?? null : null;
  const progress = filmStanding(info, mark, length, Date.now());
  if (progress !== "stopped") return { standing: { state, progress }, mark, overdue, stopped: false };
  console.warn(`[clip-export] ${clipId}: the recorder stopped (${info?.details || "no reason given"}; ${info?.error || "no error given"})`);
  return { standing: { state: "failed" }, mark, overdue: false, stopped: true };
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const hls = readHlsEnv();
  const egress = egressClient();
  const anon = visitor();
  if (!isRoomUuid(id) || !hls || !egress || !anon) return NextResponse.json({ state: "unavailable" } satisfies Standing);
  const clip = await clipOf(anon, id);
  if (!clip) return NextResponse.json({ state: "unavailable" } satisfies Standing);

  const now = await standing(egress, hls.publicBase, clip.roomId, id, clip.length);
  if ((now.overdue || now.stopped) && now.mark) {
    /* Given up on: the recorder is let go if it is still at it, and the
       note says so. */
    if (now.overdue && now.mark.egressId) await egress.stopEgress(now.mark.egressId).catch(() => {});
    await putObject(hls, clipMarkKey(clip.roomId, id), JSON.stringify({ ...now.mark, failed: true }), "application/json").catch(() => {});
  }
  return NextResponse.json(now.standing);
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isRoomUuid(id)) return NextResponse.json({ error: "That clip wasn't found." }, { status: 404 });
  const supabase = await createClient(request);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to make a vertical video." }, { status: 401 });

  const hls = readHlsEnv();
  const egress = egressClient();
  const anon = visitor();
  if (!hls || !egress || !anon) return NextResponse.json({ error: "Vertical videos can't be made from here right now." }, { status: 503 });

  const clip = await clipOf(anon, id);
  if (!clip) return NextResponse.json({ error: "That clip wasn't found." }, { status: 404 });
  const now = await standing(egress, hls.publicBase, clip.roomId, id, clip.length);
  if (now.standing.state === "ready") return NextResponse.json(now.standing);
  if (now.standing.state === "making") return NextResponse.json(now.standing, { status: 202 });

  /* What the recorder will be shown. Nothing to film (the recording is
     not posted, or is gone): say so now, not after a minute of nothing. */
  const script = await readClipScript(anon, id).catch(() => null);
  if (!script?.video) return NextResponse.json({ error: "Only a clip of a posted recording can be made into a vertical video." }, { status: 409 });

  try {
    const filming = (await egress.listEgress({ active: true })).map(clipBeingFilmed).filter((c): c is string => !!c);
    if (filming.includes(id.toLowerCase())) return NextResponse.json({ state: "making" } satisfies Standing, { status: 202 });
    if (filming.length >= MOST_AT_ONCE) return NextResponse.json({ error: "Other vertical videos are being made. Try again in a minute." }, { status: 429 });

    /* The note first, so a second press finds a film on its way. */
    const startedAt = Date.now();
    const key = clipMarkKey(clip.roomId, id);
    await putObject(hls, key, JSON.stringify({ egressId: null, startedAt } satisfies ExportMark), "application/json");
    const origin = (await getAppConfig()).app_origin ?? "https://agorasphere.net";
    try {
      const code = gateCode();
      const door = code ? await signFilmLink(code, id) : null;
      const info = await startClipExport({ egress, hls, origin, roomId: clip.roomId, clipId: id, door });
      await putObject(hls, key, JSON.stringify({ egressId: info.egressId, startedAt } satisfies ExportMark), "application/json");
    } catch (e) {
      await putObject(hls, key, JSON.stringify({ egressId: null, startedAt, failed: true } satisfies ExportMark), "application/json").catch(() => {});
      throw e;
    }
    console.log(`[clip-export] ${id}: started by ${user.id}`);
    return NextResponse.json({ state: "making" } satisfies Standing, { status: 202 });
  } catch (e) {
    console.error("[clip-export] start failed", id, e);
    return NextResponse.json({ error: "Couldn't start the video. Try again." }, { status: 502 });
  }
}
