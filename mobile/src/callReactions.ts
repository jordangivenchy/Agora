/* The call's emoji, sent and received the way the site does since
   2026-12-10 (components/agora/useAgoraCall.ts, crowdTalk.ts, whose
   rules these are):
   - a tap shows on your own screen at once, every one. To the room it
     goes in packets: the first tap after a pause straight out, taps
     after it together every FLUSH_MS, each packet saying how many taps
     it stands for (`n`). So a finger held on the tray is a few packets
     a second.
   - what arrives is checked to be an emoji (it is drawn as text, and
     anyone in a call can put any string in a packet), its sender is the
     call's word for them and never the packet's, and one sender is
     heard at a few packets a second and no more.
   A site or app from before reads a packet as one emoji, and a packet
   from one has no `n`. */
import { useCallback, useEffect, useRef } from "react";
import { ConnectionState, RoomEvent, type RemoteParticipant, type Room } from "livekit-client";
import { floatReaction } from "./reactionBus";
import { FLUSH_MS, ReactionOutbox, SenderGate, isEmoji, type ReactionMsg } from "../../src/components/agora/crowdTalk";

/* Read off the room itself and not through LiveKit's useDataChannel
   hook: that one keeps the last packet in state, so every packet in the
   call drew the whole room screen again, and the site's speakers now
   send one every couple of seconds each (the voice rings, callTalk.ts). */
export function useCallReactions(room: Room, username: string): (emoji: string) => void {
  useEffect(() => {
    const gate = new SenderGate();
    const dec = new TextDecoder();
    const onData = (payload: Uint8Array, from?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      if (topic === "talk") return;
      try {
        const d = JSON.parse(dec.decode(payload)) as Partial<ReactionMsg>;
        if (d.t !== "reaction" || !isEmoji(d.e)) return;
        const sender = from?.identity ?? `name:${String(d.u ?? "").slice(0, 40)}`;
        if (!gate.allow(sender, Date.now())) return;
        floatReaction(d.e, sender, typeof d.n === "number" ? d.n : 1);
      } catch {
        /* forwarded garbage */
      }
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room]);

  const now = useRef({ room, username });
  now.current = { room, username };
  const out = useRef<{ box: ReactionOutbox; sentAt: number; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const react = useCallback((emoji: string) => {
    const mine = now.current;
    floatReaction(emoji, mine.room.localParticipant.identity || `name:${mine.username}`);
    if (mine.room.state !== ConnectionState.Connected) return;
    const o = (out.current ??= { box: new ReactionOutbox(), sentAt: -Infinity, timer: null });
    o.box.add(emoji);
    const flush = () => {
      o.timer = null;
      o.sentAt = Date.now();
      const packets = o.box.flush();
      const at = now.current;
      if (at.room.state !== ConnectionState.Connected) return;
      for (const { e, n } of packets) {
        const msg: ReactionMsg = { t: "reaction", e, u: at.username, n };
        void at.room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify(msg)), { reliable: false }).catch(() => undefined);
      }
    };
    const wait = o.sentAt + FLUSH_MS - Date.now();
    if (wait <= 0) flush();
    else o.timer ??= setTimeout(flush, wait);
  }, []);
  useEffect(() => () => {
    const o = out.current;
    if (o?.timer) clearTimeout(o.timer);
  }, []);
  return react;
}
