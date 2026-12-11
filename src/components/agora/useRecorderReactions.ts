"use client";

/* On the page LiveKit films for a recording, and nowhere else: note the
   emoji people send (reactionLog) and send them on every few seconds,
   with the pass the recording was started with (lib/recordingSpeechKey).
   It is what lets the room cam beside the recording play each emoji from
   its sender's seat.

   Like useRecorderSpeech, this runs inside the recorder and must never
   get in its way: no state, no re-render, every step guarded, and a
   report that fails is kept for the next one rather than chased. */

import { useEffect } from "react";
import type { VoiceBus } from "./crowdTalk";
import { ReactionLog } from "./reactionLog";

const SEND_EVERY_MS = 10_000;
const ENDPOINT = "/api/internal/recording-reactions";
/** The most one report carries (the endpoint reads no more). */
const AT_ONCE = 600;

export function useRecorderReactions(opts: {
  roomId: string | undefined;
  /** The recorder's pass (`rk` in its address); null on every other page. */
  pass: string | null;
  bus: VoiceBus;
}): void {
  const { roomId, pass, bus } = opts;

  useEffect(() => {
    if (!pass || !roomId) return;
    const log = new ReactionLog();
    const off = bus.on((e) => {
      try {
        if (e.kind === "react") log.add(e.id, e.emoji, e.n, Date.now());
      } catch {
        /* never the recorder's problem */
      }
    });
    const send = (leaving: boolean) => {
      try {
        const all = log.take();
        if (!all.length) return;
        const batch = all.slice(0, AT_ONCE);
        if (all.length > AT_ONCE) log.restore(all.slice(AT_ONCE));
        const body = JSON.stringify({ roomId, key: pass, reactions: batch });
        if (leaving && navigator.sendBeacon) {
          navigator.sendBeacon(ENDPOINT, new Blob([body], { type: "application/json" }));
          return;
        }
        fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true })
          .then((res) => {
            if (res.status >= 500) log.restore(batch);
          })
          .catch(() => log.restore(batch));
      } catch {
        /* never the recorder's problem */
      }
    };
    const timer = window.setInterval(() => send(false), SEND_EVERY_MS);
    const bye = () => send(true);
    window.addEventListener("pagehide", bye);
    return () => {
      off();
      window.clearInterval(timer);
      window.removeEventListener("pagehide", bye);
      send(true);
    };
  }, [pass, roomId, bus]);
}
