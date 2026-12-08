/* While you host a recorded room, the app checks on the recorder every
   20 s, as the site's host page does (AgoraRoomPage, /api/egress
   check_recording): LiveKit's machines can let a recorder go ("CPU
   exhausted"), and word of it doesn't always reach the server, so the
   check closes that part and starts the next. Without it a room hosted
   from a phone could end with a replay that stops partway
   (FEATURE-PARITY.md). It lives at the root beside the call, not in the
   room screen: the call goes on in the bar above the tabs after you go
   back from the room, and so does the recording. */
import { useEffect, useRef } from "react";
import { useCall } from "./callSession";
import { useSession } from "./session";
import { egress } from "./roomData";

const EVERY_MS = 20_000;

export function RecordingWatch() {
  const { active } = useCall();
  const { session, pass } = useSession();
  const auth = useRef({ token: session?.access_token, pass });
  auth.current = { token: session?.access_token, pass };
  const roomId = active?.recording ? active.roomId : null;
  useEffect(() => {
    if (!roomId) return;
    const every = setInterval(() => { void egress(auth.current, roomId, { action: "check_recording" }); }, EVERY_MS);
    return () => clearInterval(every);
  }, [roomId]);
  return null;
}
