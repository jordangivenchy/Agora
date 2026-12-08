/* The site's thin yellow bar (lib/progress.ts, .sk-progress in
   globals.css): the one loading indicator inside a session. It runs
   along the line under the top bar while the page beneath is loading —
   a tab arriving, a page's own fetch — trickling toward the end (0.35 at
   a tenth of the way, 0.7 at two fifths, 0.92 at eight seconds), then
   runs to the end and fades once the wait is over. Waits nest: the bar
   stays until the last one ends, and one nothing ends leaves after ten
   seconds. Reduce motion holds it still at 60%. */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import Reanimated, { Easing, cancelAnimation, interpolate, useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from "react-native-reanimated";
import { useIsFocused } from "expo-router";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useReduceMotion } from "./motion";

let waits = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Raise the bar for a wait; call the returned function when it is over. */
export function startProgress(): () => void {
  waits++;
  if (waits === 1) emit();
  let done = false;
  const end = () => {
    if (done) return;
    done = true;
    clearTimeout(safety);
    waits = Math.max(0, waits - 1);
    if (waits === 0) emit();
  };
  const safety = setTimeout(end, 10000);
  return end;
}

/** The bar up for as long as a promise takes. */
export function withProgress<T>(p: Promise<T>): Promise<T> {
  const end = startProgress();
  return p.finally(end);
}

/* Every tab keeps its header, so a bar per visited tab was listening:
   each wait re-rendered and animated all of them, the hidden ones too.
   Only the bar on the screen in front listens now. */
function useLoading(active: boolean): boolean {
  const subscribe = useCallback((l: () => void) => {
    if (!active) return () => {};
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, [active]);
  return useSyncExternalStore(subscribe, () => active && waits > 0, () => false);
}

const TRICKLE = Easing.bezier(0.15, 0.6, 0.25, 1);
const HEIGHT = 3;

/** The bar itself, laid along the bottom edge of its parent. */
export function ProgressBar() {
  const loading = useLoading(useIsFocused());
  const reduce = useReduceMotion();
  const { width } = useWindowDimensions();
  /* Reanimated, at the phone's 120 Hz (sheetModal.tsx has why). */
  const progress = useSharedValue(0);
  const opacity = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(progress);
    cancelAnimation(opacity);
    if (loading) {
      /* A frame later, once the bar is laid out. */
      const raf = requestAnimationFrame(() => {
        opacity.value = 1;
        if (reduce) { progress.value = 0.6; return; }
        progress.value = 0;
        progress.value = withSequence(
          withTiming(0.35, { duration: 960, easing: TRICKLE }),
          withTiming(0.7, { duration: 2240, easing: TRICKLE }),
          withTiming(0.92, { duration: 4800, easing: TRICKLE }),
        );
      });
      return () => cancelAnimationFrame(raf);
    }
    /* Over: to the end, then gone. */
    const end = reduce ? 0 : 140;
    progress.value = withTiming(1, { duration: end, easing: Easing.inOut(Easing.ease) });
    opacity.value = withDelay(end + 100, withTiming(0, { duration: 350, easing: Easing.inOut(Easing.ease) }));
  }, [loading, reduce, progress, opacity]);

  const slide = useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ translateX: interpolate(progress.value, [0, 1], [-width, 0]) }] }));
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: HEIGHT, overflow: "visible", zIndex: 10 }}>
      {/* Drawn once and moved as a picture: an unrasterized shadow was
          re-rendered offscreen on every frame of the slide. */}
      <Reanimated.View
        shouldRasterizeIOS
        style={[{
          width, height: HEIGHT,
          backgroundColor: "#ffb700",
          shadowColor: "#ffb700", shadowOpacity: 0.6, shadowRadius: 5, shadowOffset: { width: 0, height: 0 },
        }, slide]}
      >
        <Svg width={width} height={HEIGHT} style={StyleSheet.absoluteFill}>
          <Defs>
            <LinearGradient id="agora-progress" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor="#ffb700" />
              <Stop offset="1" stopColor="#ffd45c" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width={width} height={HEIGHT} fill="url(#agora-progress)" />
        </Svg>
      </Reanimated.View>
    </View>
  );
}
