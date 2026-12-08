/* Pull a page down from its top and let go to leave it, as YouTube lets
   a video be dragged down and away. For the replay and clip pages, where
   the swipe in from the side is off: it started on the seek bar too, and
   a drag from the start of a video left the page (Jordan, 2026-12-06).

   The page follows the finger by itself (iOS's own stretch past the
   top); past the line the phone taps once, so you know letting go will
   leave, and taps again if you pull back above it. A plain page leaves
   by going back (the clip page comes in from the bottom, so it drops
   back down). The replay page does its own leaving: it reads the pull as
   it happens (`onPull`) to shrink its video toward the corner, and takes
   over the letting go (`leave`), as YouTube's does (app/replay/[id].tsx).
   Android doesn't stretch past the top and keeps its own Back. */
import { useRef } from "react";
import { router } from "expo-router";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { tap } from "./haptics";

/** How far past the top, in points, before letting go leaves. */
const LEAVE_AT = 80;

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

export interface PullOptions {
  /** Runs just before a plain page goes back. */
  onLeave?: () => void;
  /** Leaves in its own way instead of going back. */
  leave?: () => void;
  /** Where the line is, in points past the top (80 by default). */
  at?: number;
  /** Every scroll: how far past the top the page is pulled now (0 when it isn't). */
  onPull?: (over: number) => void;
}

/** Spread onto the page's ScrollView (with scrollEventThrottle set). */
export function usePullToLeave(home = "/", options: PullOptions | (() => void) = {}) {
  const { onLeave, leave, at = LEAVE_AT, onPull } = typeof options === "function" ? { onLeave: options } as PullOptions : options;
  const past = useRef(false);
  const leaving = useRef(false);
  const onScroll = (e: ScrollEvent) => {
    const y = e.nativeEvent.contentOffset.y;
    if (!leaving.current) onPull?.(Math.max(0, -y));
    const over = y < -at;
    /* On the way out the page springs back over the line: no second tap. */
    if (leaving.current || over === past.current) return;
    past.current = over;
    tap();
  };
  const onScrollEndDrag = (e: ScrollEvent) => {
    const y = e.nativeEvent.contentOffset.y;
    /* Past the line, or a quick flick down that got halfway there. */
    const flick = y < -at / 2 && (e.nativeEvent.velocity?.y ?? 0) < -1.2;
    if (leaving.current || (y >= -at && !flick)) return;
    leaving.current = true;
    if (leave) { leave(); return; }
    onLeave?.();
    if (router.canGoBack()) router.back();
    else router.navigate(home);
  };
  /** Let it be pulled again (a leave that was called off). */
  const reset = () => { leaving.current = false; past.current = false; };
  return { onScroll, onScrollEndDrag, reset };
}
