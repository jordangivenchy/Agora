/* Floating emoji over the stage (the site's phone picture,
   components/agora/CrowdVoices.tsx): each one comes up from the lower
   third and fades. Whoever sent it has their own place along the bottom,
   the same every time (crowdTalk's edgeX), so one person's burst reads
   as theirs. A packet that stands for several taps puts up to three on
   screen, fewer as the screen fills, none once it is full (shownFor), so
   a big room costs what a small one does. The list is kept here, fed by
   reactionBus.ts, so an emoji redraws this layer and nothing else.
   Positions are numbers from the overlay's measured size; the rise is
   Reanimated's, at the phone's 120 Hz (sheetModal.tsx). */
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import Reanimated, { Easing, interpolate, useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { onReaction } from "./reactionBus";
import { edgeX, shownFor } from "../../src/components/agora/crowdTalk";

/** Reactions float for 3.2 seconds, the site's timing. */
const TTL_MS = 3200;
/** Emoji up at once. */
const CAP = 40;
/** One packet's emoji leave a moment apart. */
const STAGGER_MS = 90;
const GLYPH = 30;

interface Mote {
  id: number;
  emoji: string;
  /** Where along the bottom, 0 to 1; null scatters it. */
  x: number | null;
  delay: number;
}
let seq = 1;

function Floater({ m, width, height }: { m: Mote; width: number; height: number }) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withDelay(m.delay, withTiming(1, { duration: TTL_MS, easing: Easing.out(Easing.quad) }));
  }, [t, m.delay]);
  /* The site's keyframes: in by 12% at -6vh, out at -52vh. */
  const float = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 0.12, 1], [0, 1, 0]),
    transform: [{ translateY: interpolate(t.value, [0, 0.12, 1], [0, -height * 0.06, -height * 0.52]) }, { scale: interpolate(t.value, [0, 0.12, 1], [0.6, 1.1, 1]) }],
  }));
  const scatter = (m.id * 37) % 76;
  const left = m.x == null ? Math.round((width * (12 + scatter)) / 100) : Math.max(4, Math.min(width - GLYPH - 4, Math.round(width * m.x - GLYPH / 2 + (scatter % 25) - 12)));
  const top = Math.round(height * 0.82) - 36;
  return (
    <Reanimated.View pointerEvents="none" style={[{ position: "absolute", left, top }, float]}>
      <Text style={{ fontSize: GLYPH, lineHeight: 36 }}>{m.emoji}</Text>
    </Reanimated.View>
  );
}

export function ReactionOverlay() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [motes, setMotes] = useState<Mote[]>([]);
  const up = useRef(0);
  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const off = onReaction((emoji, from, n) => {
      const count = shownFor(n, up.current, CAP);
      if (count <= 0) return;
      const x = from ? edgeX(from) : null;
      const added: Mote[] = [];
      for (let i = 0; i < count; i++) added.push({ id: seq++, emoji, x, delay: i * STAGGER_MS });
      up.current += count;
      setMotes((have) => [...have, ...added]);
      const gone = new Set(added.map((m) => m.id));
      const timer = setTimeout(() => {
        timers.delete(timer);
        up.current -= count;
        setMotes((have) => have.filter((m) => !gone.has(m.id)));
      }, TTL_MS + (count - 1) * STAGGER_MS);
      timers.add(timer);
    });
    return () => {
      off();
      timers.forEach((timer) => clearTimeout(timer));
      up.current = 0;
    };
  }, []);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width !== size.width || height !== size.height) setSize({ width, height });
  };
  return (
    <View pointerEvents="none" onLayout={onLayout} style={StyleSheet.absoluteFill}>
      {size.width > 0 && motes.map((m) => <Floater key={m.id} m={m} width={size.width} height={size.height} />)}
    </View>
  );
}
