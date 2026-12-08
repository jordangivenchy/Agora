/* A line at the bottom for a moment: "Following @x", "Profile link
   copied". One host at the root; showToast from anywhere. The fade is
   Reanimated's, at the phone's 120 Hz (sheetModal.tsx has why). */
import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import Reanimated, { Easing, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, fonts } from "./theme";

let push: ((msg: string) => void) | null = null;

export function showToast(msg: string) {
  push?.(msg);
}

export function ToastHost() {
  const insets = useSafeAreaInsets();
  const [msg, setMsg] = useState<string | null>(null);
  const t = useSharedValue(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = useCallback(() => setMsg(null), []);
  useEffect(() => {
    push = (m) => {
      setMsg(m);
      if (timer.current) clearTimeout(timer.current);
      t.value = withTiming(1, { duration: 180, easing: Easing.inOut(Easing.ease) });
      timer.current = setTimeout(() => {
        t.value = withTiming(0, { duration: 220, easing: Easing.inOut(Easing.ease) }, (finished) => { if (finished) runOnJS(clear)(); });
      }, 2400);
    };
    return () => { push = null; };
  }, [t, clear]);
  const style = useAnimatedStyle(() => ({ opacity: t.value, transform: [{ translateY: interpolate(t.value, [0, 1], [8, 0]) }] }));
  if (!msg) return null;
  return (
    <Reanimated.View pointerEvents="none" style={[{ position: "absolute", left: 0, right: 0, bottom: insets.bottom + 80, alignItems: "center" }, style]}>
      <View style={{ maxWidth: "86%", backgroundColor: "#16161c", borderWidth: 1, borderColor: "#2a2a34", borderRadius: 999, paddingHorizontal: 16, paddingVertical: 10 }}>
        <Text style={{ color: colors.text, fontFamily: fonts.medium, fontSize: 13 }}>{msg}</Text>
      </View>
    </Reanimated.View>
  );
}
