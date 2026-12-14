/* The call you are in, held above every screen so it keeps going when
   you leave the room's page: the mini-player reads it, the room screen
   reads it, and the LiveKit room itself is mounted at the root
   (callHost) for as long as this says there is one. A drop that was
   not ours is remembered, so the room screen can come straight back. */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

export interface ActiveCall {
  roomId: string;
  motion: string;
  hostName: string;
  serverUrl: string;
  token: string;
  /** Whether the token let you publish when you joined. From then on the
      call itself is asked (liveRoom's canPublish): the site changes the
      permission in place when the seat changes (stageCall.ts). */
  onStage: boolean;
  /** The seat this call sits in, kept by the room screen: leaving from the
      bar gives it up, as leaving in the room does. */
  seatId?: string | null;
  /** You host a room still open: leaving from the bar asks first, as the room does. */
  hosting?: boolean;
  /** The room is being recorded (it has its stream): the host's app checks on the recorder (recordingWatch.tsx). */
  recording?: boolean;
}

export interface Dropped {
  roomId: string;
  at: number;
  /** LiveKit's DisconnectReason, when the room reported one before the drop. */
  reason: number | undefined;
}

interface CallState {
  active: ActiveCall | null;
  /** The last call that ended without us asking; cleared by the next join. */
  dropped: Dropped | null;
  join(call: ActiveCall): void;
  /** What the room screen knows of the call it is in (its seat, whether
      you host it, whether it is recorded). Not a way to change the token:
      a connected call takes no notice of a new one (see rejoin). */
  update(patch: Partial<ActiveCall>): void;
  /** Ours: hang up. */
  leave(): void;
  /** Not ours: the room went away under us. */
  dropCall(): void;
  /** Ours, to come straight back: the call is taken down and remembered
      as a drop with no verdict, so the room screen joins again with a new
      token, as it does after a drop that was an accident. The last resort
      when the call will not follow the seat (stageCall.ts). */
  rejoin(): void;
}

const Ctx = createContext<CallState | null>(null);

/* The reason arrives on the room's own event a moment before the
   room component reports the disconnect; it is kept here for the drop. */
let pendingReason: number | undefined;
export function noteDisconnectReason(reason: number | undefined) {
  pendingReason = reason;
}

export function CallProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<ActiveCall | null>(null);
  const [dropped, setDropped] = useState<Dropped | null>(null);
  const join = useCallback((call: ActiveCall) => {
    pendingReason = undefined;
    setDropped(null);
    setActive(call);
  }, []);
  const update = useCallback((patch: Partial<ActiveCall>) => setActive((a) => (a ? { ...a, ...patch } : a)), []);
  const leave = useCallback(() => {
    setDropped(null);
    setActive(null);
  }, []);
  const dropCall = useCallback(() => {
    setActive((a) => {
      if (a) setDropped({ roomId: a.roomId, at: Date.now(), reason: pendingReason });
      pendingReason = undefined;
      return null;
    });
  }, []);
  const rejoin = useCallback(() => {
    pendingReason = undefined;
    setActive((a) => {
      if (a) setDropped({ roomId: a.roomId, at: Date.now(), reason: undefined });
      return null;
    });
  }, []);
  const value = useMemo(() => ({ active, dropped, join, update, leave, dropCall, rejoin }), [active, dropped, join, update, leave, dropCall, rejoin]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCall(): CallState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useCall outside CallProvider");
  return v;
}
