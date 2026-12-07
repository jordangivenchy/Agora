/* Floating emoji over the stage (components/agora/ReactionOverlay.tsx,
   the agReactionFloat keyframes): each one rises from the lower third
   and fades, its lane seeded from its id so the stream scatters instead
   of stacking. Positions are numbers from the overlay's measured size;
   the rise is Reanimated's, at the phone's 120 Hz (sheetModal.tsx). */
import { useEffect, useState } from "react";
import { StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import Reanimated, { Easing, interpolate, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { REACTION_TTL_MS, type Reaction } from "./roomCall";

function Floater({ r, width, height }: { r: Reaction; width: number; height: number }) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withTiming(1, { duration: REACTION_TTL_MS, easing: Easing.out(Easing.quad) });
  }, [t]);
  /* The site's keyframes: in by 12% at -6vh, out at -52vh. */
  const float = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 0.12, 1], [0, 1, 0]),
    transform: [{ translateY: interpolate(t.value, [0, 0.12, 1], [0, -height * 0.06, -height * 0.52]) }, { scale: interpolate(t.value, [0, 0.12, 1], [0.6, 1.1, 1]) }],
  }));
  const left = Math.round((width * (12 + ((r.id * 37) % 76))) / 100);
  const top = Math.round(height * 0.82) - 36;
  return (
    <Reanimated.View pointerEvents="none" style={[{ position: "absolute", left, top }, float]}>
      <Text style={{ fontSize: 30, lineHeight: 36 }}>{r.emoji}</Text>
    </Reanimated.View>
  );
}

export function ReactionOverlay({ reactions }: { reactions: Reaction[] }) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width !== size.width || height !== size.height) setSize({ width, height });
  };
  return (
    <View pointerEvents="none" onLayout={onLayout} style={StyleSheet.absoluteFill}>
      {size.width > 0 && reactions.map((r) => <Floater key={r.id} r={r} width={size.width} height={size.height} />)}
    </View>
  );
}
