/* The emoji tray above the React button, the site's
   (components/agora/ReactionPicker.tsx). It stays open: tap as often as
   you like, or hold one down and it keeps going. That is bearable
   because of how they travel: to the room in a few packets a second
   however fast you tap (callReactions.ts), and to the screen without
   redrawing the room (reactionBus.ts). It closes on the React button,
   or on a press anywhere else. */
import { useEffect, useRef } from "react";
import { Text, View } from "react-native";
import { Pressable } from "./pressable";

/** Held this long, an emoji starts repeating; then one every so often. */
const HOLD_MS = 320;
const REPEAT_MS = 110;

export function ReactionTray({ emoji, bottom, onPick, onClose }: { emoji: readonly string[]; bottom: number; onPick: (emoji: string) => void; onClose: () => void }) {
  const hold = useRef<{ wait: ReturnType<typeof setTimeout> | null; every: ReturnType<typeof setInterval> | null }>({ wait: null, every: null });
  const pick = useRef(onPick);
  pick.current = onPick;
  const stop = () => {
    const h = hold.current;
    if (h.wait) clearTimeout(h.wait);
    if (h.every) clearInterval(h.every);
    h.wait = h.every = null;
  };
  /* Sent as the finger lands, as the site sends on the press. */
  const start = (e: string) => {
    stop();
    pick.current(e);
    hold.current.wait = setTimeout(() => {
      hold.current.every = setInterval(() => pick.current(e), REPEAT_MS);
    }, HOLD_MS);
  };
  useEffect(() => stop, []);
  return (
    <Pressable onPress={onClose} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} accessibilityLabel="Close reactions">
      <View style={{ position: "absolute", left: 10, right: 10, bottom, flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 10, paddingVertical: 8, borderRadius: 999, backgroundColor: "#0e0e11", borderWidth: 1, borderColor: "#2a2a33" }}>
        {emoji.map((e) => (
          <Pressable
            key={e}
            quiet
            onPressIn={() => start(e)}
            onPressOut={stop}
            /* A press already sent it; this is VoiceOver's. */
            onAccessibilityTap={() => onPick(e)}
            accessibilityRole="button"
            accessibilityLabel={`React with ${e}`}
            hitSlop={6}
            style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? "#1b1b21" : "transparent" })}
          >
            <Text style={{ fontSize: 24 }}>{e}</Text>
          </Pressable>
        ))}
      </View>
    </Pressable>
  );
}
