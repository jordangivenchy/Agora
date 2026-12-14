/* Who wears the ring: who is talking, as the site decides it since
   2026-12-10 (components/agora/useVoiceOutlines.ts, voiceLevel.ts).

   Someone on the site listens to their own microphone and tells the call
   "talking" / "quiet" as it changes. Their word is ahead of the sound,
   typing and a steady fan don't raise it, and everyone who draws it sees
   the same ring. So while their word stands, the app draws that. For
   anyone who says nothing about themselves (someone in the app, an
   iPhone's browser, an older page) it falls back to the call server's
   list of who is speaking, which was all the app had: late and coarse.

   The app does not say this about its own speaker: it has no reading of
   its own microphone to judge by. The site hears an app speaker with its
   own ear, or by the server's list.

   A muted or missing microphone has no ring, whatever anyone says. */
import { useEffect, useRef, useState } from "react";
import { RoomEvent, type Participant, type RemoteParticipant, type Room } from "livekit-client";
import { QUIET_STANDS_MS, TALKING_STANDS_MS, readTalk, stands, type Heard } from "../../src/components/agora/voiceLevel";

const NONE: Set<string> = new Set();
const same = (a: Set<string>, b: Set<string>) => {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
};

/** `server` is the call server's list of who is speaking. */
export function useTalking(room: Room, server: readonly Participant[]): Set<string> {
  const [talking, setTalking] = useState<Set<string>>(NONE);
  const serverNow = useRef(server);
  serverNow.current = server;
  const judge = useRef<() => void>(() => undefined);
  useEffect(() => {
    /* What each speaker last said about themselves. */
    const heard = new Map<string, Heard>();
    const dec = new TextDecoder();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      const now = Date.now();
      const listed = new Set(serverNow.current.map((p) => p.identity));
      const next = new Set<string>();
      /* When the soonest word stops standing: look again then. */
      let wait = Infinity;
      for (const p of room.remoteParticipants.values()) {
        if (!p.isMicrophoneEnabled) continue;
        const word = heard.get(p.identity);
        if (stands(word, p.sid, now)) {
          if (word.s === 1) next.add(p.identity);
          wait = Math.min(wait, word.at + (word.s ? TALKING_STANDS_MS : QUIET_STANDS_MS) - now);
        } else {
          if (word) heard.delete(p.identity);
          if (listed.has(p.identity)) next.add(p.identity);
        }
      }
      const me = room.localParticipant;
      if (me.isMicrophoneEnabled && listed.has(me.identity)) next.add(me.identity);
      setTalking((prev) => (same(prev, next) ? prev : next));
      if (wait < Infinity) timer = setTimeout(run, Math.max(0, wait) + 30);
    };
    judge.current = run;
    const onData = (payload: Uint8Array, from?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      if (!from || topic !== "talk") return;
      try {
        const s = readTalk(JSON.parse(dec.decode(payload)));
        if (s === null) return;
        /* -1: "I can't tell just now, judge for yourselves". */
        if (s === -1) heard.delete(from.identity);
        else heard.set(from.identity, { s, at: Date.now(), sid: from.sid });
        run();
      } catch {
        /* not ours to read */
      }
    };
    /* Someone muting, or leaving, takes their ring with them. */
    const events = [RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.ParticipantDisconnected, RoomEvent.LocalTrackUnpublished, RoomEvent.TrackUnpublished] as const;
    room.on(RoomEvent.DataReceived, onData);
    events.forEach((e) => room.on(e, run));
    run();
    return () => {
      room.off(RoomEvent.DataReceived, onData);
      events.forEach((e) => room.off(e, run));
      if (timer) clearTimeout(timer);
      judge.current = () => undefined;
    };
  }, [room]);
  useEffect(() => {
    judge.current();
  }, [server]);
  return talking;
}
