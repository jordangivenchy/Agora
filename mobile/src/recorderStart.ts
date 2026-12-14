/* Default recording: the host's phone starts the room's stream once the
   call is up, as the site's host page does (components/agora/
   AgoraRoomPage). A start that fails is asked for again, by itself. It
   used to wait for something else in the room to change, and in a quiet
   room nothing did: on 2026-12-10 three public rooms on the site went
   their whole length unrecorded after one failed start in their first
   second. The same schedule as the site's (lib/askAgain): again after a
   second and a half, then at growing gaps for about a minute and a half;
   a start that never answers is given 20 s; each failure is left in the
   room's diagnostics with its reason.

   A big room's broadcast is not a recording. Since 2026-12-14 the site
   starts a stream by itself for a room over its audience ceiling, and
   the room's stream address is then that broadcast's (under overflow/).
   A room with only that still has its recording to start, as on the
   site's host page. */
import { useEffect, useRef, useState } from "react";
import { apiFetch, type ApiAuth } from "./api";
import { supabase } from "./supabase";
import { recordRetryDelay } from "../../src/lib/askAgain";
import { isOverflowPath } from "../../src/lib/recordingParts";

const START_LIMIT_MS = 20_000;
/* The host turned recordings off, their storage is full, a private room
   the recorder can't open, or nowhere to record to: a choice, not a
   fault. Stay quiet and don't ask again. */
const NOT_A_FAULT = /recording_disabled|storage_full|private_no_broadcast|hls_not_configured/;

/* The room's diagnostics (room_call_events), the row the site's page
   writes (lib/roomDiag). Nothing here can affect the call. */
function note(roomId: string, event: string, reason: string | null, meta: Record<string, unknown>) {
  try {
    void supabase.rpc("log_room_event", { p_room: roomId, p_event: event, p_reason: reason, p_meta: { ...meta, t: Date.now() } }).then(undefined, () => undefined);
  } catch {
    /* diagnostics never throw */
  }
}

interface RecordedRoom {
  id: string;
  status: string;
  hls_url?: string | null;
  host_id: string;
}

export function useRecorderStart(room: RecordedRoom | null, meId: string | null, callUp: boolean, auth: ApiAuth) {
  const asking = useRef(false);
  const [again, setAgain] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /* Failed starts so far, sent along with each: past a dozen they stop
     being written down (a fault that lasts would fill the diagnostics). */
  const fails = useRef(0);
  const authRef = useRef(auth);
  authRef.current = auth;
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  useEffect(() => {
    if (asking.current || !room || room.status !== "live" || (room.hls_url && !isOverflowPath(room.hls_url)) || !meId || meId !== room.host_id || !callUp) return;
    asking.current = true;
    const roomId = room.id;
    const attempt = fails.current;
    const failed = (why: string) => {
      fails.current = attempt + 1;
      if (attempt < 12) note(roomId, "recording_start_failed", why.slice(0, 280), { attempt, from: "app" });
      asking.current = false; // a change in the room asks again, and so does the timer below
      const wait = recordRetryDelay(again);
      if (wait == null) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        setAgain((n) => n + 1);
      }, wait);
    };
    void (async () => {
      const giveUp = new AbortController();
      const limit = setTimeout(() => giveUp.abort(), START_LIMIT_MS);
      try {
        const res = await apiFetch("/api/egress", authRef.current, { method: "POST", body: JSON.stringify({ roomId, action: "start_hls", attempt }), signal: giveUp.signal });
        if (!res.ok) {
          const txt = await res.text().catch(() => "");
          if (NOT_A_FAULT.test(txt)) return;
          failed(`${res.status} ${txt}`);
        } else if (attempt > 0) {
          note(roomId, "recording_started_on_retry", null, { attempt, from: "app" });
        }
      } catch (e) {
        failed(giveUp.signal.aborted ? "no answer in 20 s" : e instanceof Error ? e.message : String(e));
      } finally {
        clearTimeout(limit);
      }
    })();
  }, [room, meId, callUp, again]);
}
