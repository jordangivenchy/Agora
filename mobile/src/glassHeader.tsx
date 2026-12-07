/* A page's head drawn by the app, in place of the system's: on iOS 26
   the system's bar wraps Back and its buttons in Apple's own clear
   glass capsules, which don't match the black glass the rest of the
   app's floating buttons are (glass.tsx; Jordan, 2026-12-06: "in
   messages we still have default apple glass buttons"). Here they are
   the same round discs as the replay page's down arrow (floatingBack.tsx):
   the app's glass at its black tint, a solid dark disc where there is
   no glass. */
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Pressable } from "./pressable";
import { Glass } from "./glass";
import { colors, fonts } from "./theme";

type IconName = React.ComponentProps<typeof Ionicons>["name"];

/** One round black-glass button, 36 pt. */
export function GlassButton({ icon, label, onPress, iconSize = 22, disabled }: { icon: IconName; label: string; onPress: () => void; iconSize?: number; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} hitSlop={8} style={{ width: 36, height: 36 }}>
      {({ pressed }) => (
        <Glass
          fallback={pressed ? "#26262d" : "#1c1c22"}
          interactive
          style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", overflow: "hidden" }}
        >
          {/* Off, the icon dims; the disc never fades (glass in anything faded draws wrong: glass.tsx). */}
          <Ionicons name={icon} size={iconSize} color={disabled ? "rgba(244,244,245,0.35)" : colors.text} />
        </Glass>
      )}
    </Pressable>
  );
}

/** Back, as the stack's own: back if there is somewhere to go, else `home`. */
export function GlassBack({ home = "/" }: { home?: string }) {
  return <GlassButton icon="chevron-back" label="Back" onPress={() => (router.canGoBack() ? router.back() : router.navigate(home))} />;
}

/** The head of a page: Back on the left, the title in the middle, a button (or nothing) on the right.
    Pass it as the stack's `header` so the page keeps its place under it. */
export function GlassHeader({ title, right, home }: { title: string; right?: ReactNode; home?: string }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top, backgroundColor: colors.bg }}>
      <View style={{ height: 52, flexDirection: "row", alignItems: "center", paddingHorizontal: 12, gap: 8 }}>
        <GlassBack home={home} />
        <Text numberOfLines={1} accessibilityRole="header" style={{ flex: 1, textAlign: "center", color: colors.text, fontFamily: fonts.title, fontSize: 17 }}>{title}</Text>
        {/* Balances Back, so the title stays centred. */}
        <View style={{ width: 36, alignItems: "flex-end" }}>{right}</View>
      </View>
    </View>
  );
}
