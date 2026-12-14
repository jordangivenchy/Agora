/* The call follows the seat (the site's useAgoraCall.ts, 2026-12-13).

   Whether you may speak is the seat's to say; the call is a second
   place that has to agree. When they disagree (just brought up, took an
   invite, reached the front of the line, or just sent back to the
   audience) this asks the site to make the call match the seats
   (stageSync.ts). The call then tells this phone itself that its
   permission changed, and nothing is torn down.

   Sent back: this phone stops sending at once, without waiting to be
   told.

   Asked now and again a moment later. If the call still has not
   followed after four seconds, the call is taken down and joined again
   with a new token, once: the token is cut from the seat, so the call
   that comes back agrees with it. Once per disagreement, and remembered
   outside the component, because the rejoin takes this hook down with
   the call; without that, a phone whose reading of its seat was wrong
   would rejoin for ever.

   The seat is only acted on when it is known (null until the room's
   seats have been read): a room screen that has just come back to a
   call already running must not take a speaker for a listener. */
import { useEffect, useRef } from "react";
import type { LocalParticipant } from "livekit-client";
import type { ApiAuth } from "./api";
import { syncStage } from "./stageSync";

const AGAIN_MS = 1200;
const REJOIN_MS = 4000;

let rejoinedFor: { roomId: string; want: boolean } | null = null;

/** Everything this phone is sending, stopped and given up. */
function stopSending(me: LocalParticipant) {
  for (const pub of [...me.trackPublications.values()]) {
    if (pub.track) void me.unpublishTrack(pub.track, true).catch(() => undefined);
  }
}

export function useStageFollow(p: {
  auth: ApiAuth;
  roomId: string;
  /** The call is up. */
  connected: boolean;
  /** What the seat says: on stage or not; null while it isn't known. */
  seat: boolean | null;
  /** What the call allows this connection, as the call reports it. */
  granted: boolean;
  me: LocalParticipant;
  /** Take the call down to come straight back with a new token (callSession). */
  rejoin(): void;
  /** The call has just let you speak after the seat said you could. */
  onUp?(): void;
}): void {
  const { auth, roomId, connected, seat, granted, me, rejoin } = p;
  const onUp = useRef(p.onUp);
  onUp.current = p.onUp;
  const comingUp = useRef(false);

  useEffect(() => {
    if (!connected || seat === null) return;
    if (seat === granted) {
      if (rejoinedFor?.roomId === roomId) rejoinedFor = null;
      if (comingUp.current && granted) onUp.current?.();
      comingUp.current = false;
      return;
    }
    comingUp.current = seat;
    if (!seat) stopSending(me);
    void syncStage(auth, roomId);
    const again = setTimeout(() => void syncStage(auth, roomId), AGAIN_MS);
    const last = setTimeout(() => {
      if (rejoinedFor && rejoinedFor.roomId === roomId && rejoinedFor.want === seat) return;
      rejoinedFor = { roomId, want: seat };
      rejoin();
    }, REJOIN_MS);
    return () => {
      clearTimeout(again);
      clearTimeout(last);
    };
  }, [connected, seat, granted, roomId, auth, me, rejoin]);
}
