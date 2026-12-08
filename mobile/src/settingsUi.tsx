/* The settings page's building blocks (Settings, and a community's
   moderation page), drawn as the app's create sheets are (sheetParts.tsx;
   Jordan, 2026-12-06: "make the settings page match too"): a card is a
   sentence-case label with a quiet line under it, over one filled
   rounded panel; a row with the yellow switch; a dark field inside the
   panel, lit at the edge while typing; solid pill buttons (yellow for
   the main thing, dark for the lesser, red words for what can't be
   undone); an ok/error line. */
import { useState, type ReactNode } from "react";
import { Text, TextInput, View, type TextInputProps } from "react-native";
import { Pressable } from "./pressable";
import { colors, fonts } from "./theme";
import { DIM, FIELD, FOCUS_EDGE, INK, Knob, LABEL, SHEET, TEXT } from "./sheetParts";

/** A line between rows inside a panel. */
export const ROW_LINE = "rgba(255,255,255,0.05)";

export function SectionCard({ title, sub, children, danger }: { title: string; sub?: string; children?: ReactNode; danger?: boolean }) {
  return (
    <View style={{ marginBottom: 24 }}>
      <View style={{ paddingHorizontal: 4, marginBottom: 10 }}>
        <Text style={{ color: danger ? "#fca5a5" : LABEL, fontFamily: fonts.semi, fontSize: 15 }}>{title}</Text>
        {!!sub && <Text style={{ color: DIM, fontFamily: fonts.body, fontSize: 12.5, lineHeight: 17, marginTop: 3 }}>{sub}</Text>}
      </View>
      <View style={{ backgroundColor: FIELD, borderRadius: 14, overflow: "hidden", paddingVertical: 4 }}>{children}</View>
    </View>
  );
}

export function Toggle({ on, disabled, onChange, label, sub }: { on: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string; sub?: string }) {
  return (
    <Pressable
      onPress={() => !disabled && onChange(!on)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled }}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16, paddingHorizontal: 16, paddingVertical: 13, opacity: disabled ? 0.5 : 1, backgroundColor: pressed && !disabled ? "#1b1b21" : "transparent" })}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ color: TEXT, fontFamily: fonts.medium, fontSize: 15 }}>{label}</Text>
        {!!sub && <Text style={{ color: DIM, fontFamily: fonts.body, fontSize: 12.5, lineHeight: 17, marginTop: 2 }}>{sub}</Text>}
      </View>
      <Knob on={on} />
    </Pressable>
  );
}

export function Input(props: TextInputProps) {
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      placeholderTextColor={DIM}
      {...props}
      onFocus={(e) => { setFocused(true); props.onFocus?.(e); }}
      onBlur={(e) => { setFocused(false); props.onBlur?.(e); }}
      style={[{ backgroundColor: SHEET, borderWidth: 1, borderColor: focused ? FOCUS_EDGE : "transparent", borderRadius: 12, color: TEXT, fontFamily: fonts.body, fontSize: 15, paddingHorizontal: 14, paddingVertical: 12, minHeight: 48 }, props.style]}
    />
  );
}

export function Btn({ label, onPress, kind = "primary", disabled, style }: { label: string; onPress: () => void; kind?: "primary" | "ghost" | "danger"; disabled?: boolean; style?: object }) {
  /* Solid pills, as the sheets' buttons are: yellow for the main thing,
     dark for the lesser choice, red words on dark for what can't be
     undone. Off, a darker pill with dim words, never a faded one. */
  const primary = kind === "primary";
  const color = disabled ? colors.offInk : primary ? INK : kind === "danger" ? "#ff6b61" : TEXT;
  const rest = disabled ? colors.off : primary ? colors.yellow : "#24242b";
  const down = primary ? "#ffc22e" : "#2e2e36";
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [{ alignSelf: "flex-start", minHeight: 40, justifyContent: "center", backgroundColor: pressed && !disabled ? down : rest, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 9 }, style]}>
      <Text style={{ color, fontFamily: fonts.semi, fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}

export function Msg({ msg }: { msg: { kind: "ok" | "err"; text: string } | null }) {
  if (!msg) return null;
  return <Text style={{ color: msg.kind === "ok" ? "#97c459" : "#fca5a5", fontFamily: fonts.body, fontSize: 13, lineHeight: 18 }}>{msg.text}</Text>;
}

export function Pad({ children }: { children: ReactNode }) {
  return <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12, gap: 12 }}>{children}</View>;
}
