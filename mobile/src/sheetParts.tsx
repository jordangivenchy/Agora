/* The parts the app's create sheets share — Start a discussion
   (newRoomSheet.tsx) and Write a post (create.tsx's where-to list,
   composer.tsx), drawn after New community (createCommunity.tsx, which
   was first and keeps its own copies): a sheet up from the
   bottom with a grab handle, a round ×, sentence-case labels over filled
   fields, chips with the chosen one white, a switch that turns yellow,
   and a wide yellow button at the foot (Jordan, 2026-12-06: "make the
   start a discussion card match too", then "make the write a post sheet
   match too"). */
import { useEffect, type ReactNode } from "react";
import { Text, View } from "react-native";
import Reanimated, { Easing, interpolate, interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import { Pressable } from "./pressable";
import { colors, fonts } from "./theme";

/* The site's modal palette (globals.css tokens). */
export const INK = "#1a0e00";
export const TEXT = "#f4f4f5";
export const MUTED = "rgba(244,244,245,0.55)";
export const DIM = "rgba(244,244,245,0.5)";
export const LINE = "rgba(255,255,255,0.08)";
/* New community's sheet palette (createCommunity.tsx). */
export const FIELD = "#16161b";
export const SHEET = "#0b0b0d";
export const CHOSEN = "#f1f1f1";
export const LABEL = "#dcdce3";
/** A field's edge while it has the caret. */
export const FOCUS_EDGE = "rgba(255,255,255,0.28)";

/* The sheet: up from the bottom, rounded across the top. */
export const SHEET_STYLE = { backgroundColor: SHEET, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderBottomWidth: 0, borderColor: LINE, overflow: "hidden" } as const;

export function Grabber() {
  return (
    <View style={{ alignItems: "center", paddingTop: 8 }}>
      <View style={{ width: 38, height: 5, borderRadius: 3, backgroundColor: "#34343c" }} />
    </View>
  );
}

/** A sheet's head: the large title, the round ×, and a quiet line under them. */
export function SheetHeader({ title, sub, onClose }: { title: string; sub?: ReactNode; onClose: () => void }) {
  return (
    <View style={{ paddingTop: 10, paddingHorizontal: 20, paddingBottom: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <Text numberOfLines={1} style={{ flex: 1, color: TEXT, fontFamily: fonts.title, fontSize: 24, letterSpacing: -0.4 }}>{title}</Text>
        <CloseButton onPress={onClose} />
      </View>
      {sub ? <Text numberOfLines={1} style={{ color: MUTED, fontFamily: fonts.body, fontSize: 14, marginTop: 4 }}>{sub}</Text> : null}
    </View>
  );
}

/** A label over its field; "Optional" after it in grey, as New community marks one. */
export function Group({ label, optional, children }: { label: string; optional?: boolean; children: ReactNode }) {
  return (
    <View>
      <Text style={{ color: LABEL, fontFamily: fonts.semi, fontSize: 14, marginBottom: 8 }}>
        {label}
        {optional && <Text style={{ color: DIM, fontFamily: fonts.body, fontSize: 13 }}>  Optional</Text>}
      </Text>
      {children}
    </View>
  );
}

export function Box({ children }: { children: ReactNode }) {
  return <View style={{ paddingHorizontal: 14, paddingVertical: 14, borderRadius: 14, backgroundColor: FIELD }}>{children}</View>;
}

export function Note({ children }: { children: ReactNode }) {
  return <Text style={{ color: DIM, fontFamily: fonts.body, fontSize: 12.5, lineHeight: 18, marginTop: 8 }}>{children}</Text>;
}

/* Chips, as New community's: solid, the chosen one white. */
export function Pill({ on, onPress, children }: { on: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 7, height: 38, paddingHorizontal: 14, borderRadius: 19, backgroundColor: on ? CHOSEN : pressed ? "#202027" : "#24242b" })}
    >
      {children}
    </Pressable>
  );
}

/* The switch itself: yellow when on, the knob gliding across. */
export function Knob({ on }: { on: boolean }) {
  /* Reanimated, at the phone's 120 Hz (sheetModal.tsx has why). */
  const t = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    t.value = withTiming(on ? 1 : 0, { duration: 160, easing: Easing.inOut(Easing.ease) });
  }, [on, t]);
  const yellow = colors.yellow;
  const track = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(t.value, [0, 1], ["#33333b", yellow]) }));
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: interpolate(t.value, [0, 1], [2, 22]) }] }));
  return (
    <Reanimated.View style={[{ width: 50, height: 30, borderRadius: 15, justifyContent: "center" }, track]}>
      <Reanimated.View style={[{ width: 26, height: 26, borderRadius: 13, backgroundColor: "#fff" }, knob]} />
    </Reanimated.View>
  );
}

/* A switch with its name, the whole row pressable. */
export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable onPress={() => onChange(!value)} accessibilityRole="switch" accessibilityState={{ checked: value }} accessibilityLabel={label} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 32 }}>
      <Text style={{ color: TEXT, fontFamily: fonts.semi, fontSize: 14.5 }}>{label}</Text>
      <Knob on={value} />
    </Pressable>
  );
}

export function YellowButton({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => ({ height: 50, borderRadius: 25, alignItems: "center", justifyContent: "center", backgroundColor: disabled ? colors.off : pressed ? "#ffc22e" : colors.yellow })}
    >
      <Text style={{ color: disabled ? colors.offInk : INK, fontFamily: fonts.bold, fontSize: 15.5 }}>{label}</Text>
    </Pressable>
  );
}

export function CloseButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityLabel="Close" style={({ pressed }) => ({ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? "#26262d" : "#1c1c22" })}>
      <Ionicons name="close" size={17} color="#d6d6de" />
    </Pressable>
  );
}

/** A message the sheet couldn't go on past, over the form. */
export function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <View style={{ paddingHorizontal: 14, paddingVertical: 9, borderRadius: 10, backgroundColor: "#140909", borderWidth: 1, borderColor: "rgba(239,68,68,0.3)" }}>
      <Text style={{ color: "#fca5a5", fontFamily: fonts.body, fontSize: 13, lineHeight: 18 }}>{children}</Text>
    </View>
  );
}
