import { NextRequest, NextResponse } from "next/server";
import { createAdminClient, hasAdminCredentials } from "@/lib/supabase-admin";
import { getAppConfig } from "@/lib/appConfig";
import { claimBudget, placeClaims, readTranscript, transcriptForModel } from "@/lib/factCheck/claims";
import { CHECK_BATCH, DeclinedError, FACT_CHECK_MODEL, RateLimitedError, checkClaims, factCheckConfigured, pickClaims } from "@/lib/factCheck/check";
import { wikiLang } from "@/lib/factCheck/wikipedia";

/* Fact checks on a recording. Fired by the recording-fact-checks cron
   (pg_net POST, 20261114b_recording_fact_checks.sql) once the recording's
   transcript is done. Free to run: Gemini's free tier and Wikipedia
   (lib/factCheck/check).

   The first run on a transcript picks out its claims (lib/factCheck) and
   saves them, unchecked and so not yet shown. Every run then checks as
   many as fit in its time, a few at a time, against Wikipedia, and saves
   each verdict as it comes; what is left waits for the next run, five
   minutes on. A transcript made again is checked again from the start.
   Runs that get nowhere wait longer each time and are given up after
   four; a free tier that's out of requests is waited out, an hour at a
   time, without counting.

   Auth: Bearer <reminder_webhook_secret from app_config>, as the other
   internal webhooks. */

export const maxDuration = 300;

/** No new batch is started after this much of a run. */
const START_BEFORE_MS = 170_000;
/** The run must be over by here. */
const HARD_STOP_MS = 285_000;
const MAX_ATTEMPTS = 4;
/** Minutes to wait after a run that got nowhere: 10, 30, 90. */
const retryMinutes = (attempts: number) => 10 * 3 ** Math.max(0, attempts - 1);

interface Pending {
  id: string;
  speaker_id: string | null;
  quote: string;
  claim: string;
  search_terms: string[] | null;
}

export async function POST(request: NextRequest) {
  const began = Date.now();
  const elapsed = () => Date.now() - began;
  if (!hasAdminCredentials()) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  const cfg = await getAppConfig();
  const secret = cfg.reminder_webhook_secret;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  const roomId = typeof body?.roomId === "string" ? body.roomId : "";
  if (!roomId) return NextResponse.json({ error: "Missing roomId" }, { status: 400 });

  const db = createAdminClient();
  const now = () => new Date().toISOString();
  const setRun = (fields: Record<string, unknown>) =>
    db.from("recording_fact_check_runs").update({ ...fields, updated_at: now() }).eq("room_id", roomId);

  const [{ data: room }, { data: transcript }, { data: existing }] = await Promise.all([
    db.from("debate_rooms").select("id, motion, language, ended_at, recording_url, recording_deleted_at").eq("id", roomId).maybeSingle(),
    db.from("replay_transcripts").select("status, lines, updated_at").eq("room_id", roomId).maybeSingle(),
    db.from("recording_fact_check_runs").select("status, attempts, transcript_at, updated_at").eq("room_id", roomId).maybeSingle(),
  ]);
  if (!room?.recording_url || room.recording_deleted_at || transcript?.status !== "done") {
    return NextResponse.json({ ok: true, skipped: "no_transcript" });
  }
  if (!existing) {
    await db.from("recording_fact_check_runs").upsert({ room_id: roomId }, { onConflict: "room_id", ignoreDuplicates: true });
  }

  /* Without the key nothing can be checked: come back in a few hours
     rather than every five minutes. */
  if (!factCheckConfigured()) {
    await setRun({ status: "queued", error: "gemini_not_configured", next_attempt_at: new Date(Date.now() + 6 * 3600_000).toISOString() });
    return NextResponse.json({ error: "gemini_not_configured" }, { status: 503 });
  }

  /* One run at a time for a recording. */
  const stale = new Date(Date.now() - 8 * 60_000).toISOString();
  const { data: claimed } = await db
    .from("recording_fact_check_runs")
    .update({ status: "processing", updated_at: now() })
    .eq("room_id", roomId)
    .or(`status.neq.processing,updated_at.lt."${stale}"`)
    .select("attempts, transcript_at");
  if (!claimed?.length) return NextResponse.json({ ok: true, skipped: "in_progress" });
  const attempts = Number(claimed[0].attempts) || 0;
  let progressed = false;

  const comeBack = async (error: string | null) => {
    const count = progressed ? 0 : attempts + 1;
    const givenUp = count >= MAX_ATTEMPTS;
    await setRun({
      status: givenUp ? "failed" : "queued",
      attempts: count,
      error: error ? error.slice(0, 500) : null,
      next_attempt_at: new Date(Date.now() + (progressed ? 0 : retryMinutes(count)) * 60_000).toISOString(),
    });
  };

  const msLeft = () => HARD_STOP_MS - elapsed();
  try {
    const lines = readTranscript(transcript.lines);
    const when = (room.ended_at ?? now()).slice(0, 10);
    const motion = room.motion || "an open discussion";
    const lang = wikiLang(room.language);

    /* ── a transcript not read yet: pick its claims ── */
    if (claimed[0].transcript_at !== transcript.updated_at) {
      const budget = claimBudget(lines);
      await db.from("recording_fact_checks").delete().eq("room_id", roomId);
      if (budget === 0) {
        await setRun({ status: "skipped", error: "too_short", transcript_at: transcript.updated_at, attempts: 0 });
        return NextResponse.json({ ok: true, skipped: "too_short" });
      }
      const picked = await pickClaims({ motion, when, transcript: transcriptForModel(lines), budget }, msLeft);
      const placed = placeClaims(picked.raw, lines, budget);
      if (placed.length) {
        const { error } = await db.from("recording_fact_checks").insert(placed.map((c) => ({ room_id: roomId, ...c })));
        if (error) throw new Error(`insert_claims: ${error.message}`);
      }
      await setRun({ transcript_at: transcript.updated_at, model: picked.model, error: null });
      progressed = true;
      if (!placed.length) {
        await setRun({ status: "done", attempts: 0, next_attempt_at: null });
        return NextResponse.json({ ok: true, done: true, claims: 0 });
      }
    }

    /* ── check what is waiting, a few at a time ── */
    const names = new Map<string, string>();
    for (const l of lines) if (l.user_id && !names.has(l.user_id)) names.set(l.user_id, l.name);
    let checked = 0;
    let dropped = 0;
    while (elapsed() < START_BEFORE_MS) {
      const { data: waiting, error } = await db
        .from("recording_fact_checks")
        .select("id, speaker_id, quote, claim, search_terms")
        .eq("room_id", roomId)
        .is("verdict", null)
        .order("offset_seconds", { ascending: true })
        .limit(CHECK_BATCH);
      if (error) throw new Error(`read_claims: ${error.message}`);
      const batch = (waiting ?? []) as Pending[];
      if (!batch.length) break;
      let results;
      try {
        results = await checkClaims(
          {
            motion,
            when,
            lang,
            claims: batch.map((c) => ({ id: c.id, speaker: (c.speaker_id && names.get(c.speaker_id)) || "A speaker", quote: c.quote, claim: c.claim, search: c.search_terms ?? [] })),
          },
          msLeft
        );
      } catch (e) {
        /* A batch the model won't check is not shown, rather than asked forever. */
        if (!(e instanceof DeclinedError)) throw e;
        await db.from("recording_fact_checks").delete().in("id", batch.map((c) => c.id));
        dropped += batch.length;
        progressed = true;
        continue;
      }
      const at = now();
      for (const r of results.checks) {
        const { error: upErr } = await db
          .from("recording_fact_checks")
          .update({ verdict: r.verdict, confidence: r.confidence, explanation: r.explanation, sources: r.sources, model: results.model, checked_at: at })
          .eq("id", r.id);
        if (upErr) throw new Error(`save_check: ${upErr.message}`);
      }
      /* A claim the reply left out is dropped: it would come back the same way. */
      const answered = new Set(results.checks.map((r) => r.id));
      const missing = batch.filter((c) => !answered.has(c.id)).map((c) => c.id);
      if (missing.length) await db.from("recording_fact_checks").delete().in("id", missing);
      checked += results.checks.length;
      dropped += missing.length;
      progressed = true;
      await setRun({ status: "processing", error: null });
    }

    const { count } = await db.from("recording_fact_checks").select("id", { count: "exact", head: true }).eq("room_id", roomId).is("verdict", null);
    if (count) {
      await comeBack(null);
      return NextResponse.json({ ok: true, done: false, checked, dropped, waiting: count });
    }
    await setRun({ status: "done", attempts: 0, error: null, next_attempt_at: null, model: FACT_CHECK_MODEL });
    return NextResponse.json({ ok: true, done: true, checked, dropped });
  } catch (e) {
    if (e instanceof RateLimitedError) {
      /* The free tier's day or minute is used up: wait it out. */
      await setRun({ status: "queued", error: "rate_limited", next_attempt_at: new Date(Date.now() + 60 * 60_000).toISOString(), ...(progressed ? { attempts: 0 } : {}) });
      return NextResponse.json({ ok: true, done: false, waiting: "rate_limited" });
    }
    const msg = String(e instanceof Error ? e.message : e);
    console.error(`[fact-check] ${roomId}:`, msg);
    await comeBack(msg);
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
}
