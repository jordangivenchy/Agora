/* Pull a page down from its top and let go to leave it, as YouTube lets
   a video be dragged down and away. For the replay and clip pages, where
   the swipe in from the side is off: it started on the seek bar too, and
   a drag from the start of a video left the page (Jordan, 2026-12-06).

   The page follows the finger by itself (iOS's own stretch past the
   top); past the line the phone taps once, so you know letting go will
   leave, and taps again if you pull back above it. Those pages come in
   from the bottom (app/_layout.tsx), so leaving drops them back down.
   Android doesn't stretch past the top and keeps its own Back. */
import { useRef } from "react";
import { router } from "expo-router";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { tap } from "./haptics";

/** How far past the top, in points, before letting go leaves. */
const LEAVE_AT = 80;

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

/** Spread onto the page's ScrollView (with scrollEventThrottle set).
    `onLeave` runs just before the page goes: the replay page uses it to
    keep its video playing in the small player (replayDock.tsx). */
export function usePullToLeave(home = "/", onLeave?: () => void) {
  const past = useRef(false);
  const leaving = useRef(false);
  const onScroll = (e: ScrollEvent) => {
    const over = e.nativeEvent.contentOffset.y < -LEAVE_AT;
    /* On the way out the page springs back over the line: no second tap. */
    if (leaving.current || over === past.current) return;
    past.current = over;
    tap();
  };
  const onScrollEndDrag = (e: ScrollEvent) => {
    if (leaving.current || e.nativeEvent.contentOffset.y >= -LEAVE_AT) return;
    leaving.current = true;
    onLeave?.();
    if (router.canGoBack()) router.back();
    else router.navigate(home);
  };
  return { onScroll, onScrollEndDrag };
}
