/* The tab bar, the app's own and drawn the way YouTube's is (Jordan,
   2026-12-06: "i like youtubes more", then "can we use material 3"):
   Google's Material 3 navigation bar with five slots — Home, Feed, the
   yellow +, Communities, News — icons only ("remove the text … it takes
   up too much space"), so 58 pt tall; each slot's name is still there
   for a screen reader. The one you're on is filled, on a plain grey
   pill that stretches out as it is chosen; the rest are white outlines;
   Create is YouTube's ringed +.

   It floats (Jordan: "i still like a floating nav bar"), in from both
   edges and standing just above the home indicator, and it is made the
   way YouTube's is ("i just want it to be the exact same as youtube's",
   then a screenshot of it): Apple's real glass, dark, centred and
   narrower than the screen. Pages pass under and around it; every tab
   pads its foot past it.

   Also here: where the bar's top is, for what rides above it (the call's
   bar, the queue's pill, the Create menu, a replay's small video), and a
   tab that waits to be opened. */
import { useEffect, useState, type ComponentType } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import Reanimated, { Easing, interpolate, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useIsFocused } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Pressable } from "./pressable";
import { Glass } from "./glass";
import { colors } from "./theme";
import type { IconName } from "./topics";

/* Measured off YouTube's own floating bar (Jordan's screenshot from an
   iPhone 16 Pro Max, 2026-12-06): 49 pt tall, standing just above the
   home indicator, about 360 pt wide and centred, so it is well in from
   both edges. Ours has five slots to their four, so it may be a little
   wider (MAX_WIDTH), and on a narrow phone it keeps 16 pt each side. */
/** The capsule's own height. */
export const TAB_BAR_HEIGHT = 49;
const MAX_WIDTH = 368;
const MIN_SIDE = 16;
const foot = (bottomInset: number) => (bottomInset > 0 ? bottomInset + 2 : 10);

/** From the screen's bottom edge to the top of the tab bar: where
    something that rides above the bar (the mini-player, the queue) puts
    its foot. `bottomInset` is the window's, not a tab screen's. */
export function tabBarTop(bottomInset: number): number {
  return TAB_BAR_HEIGHT + foot(bottomInset);
}

type Slot = { name: string; label: string; icon: IconName; on: IconName } | { create: true };
const SLOTS: Slot[] = [
  { name: "index", label: "Home", icon: "home-outline", on: "home" },
  { name: "feed", label: "Feed", icon: "sparkles-outline", on: "sparkles" },
  { create: true },
  { name: "communities", label: "Communities", icon: "people-outline", on: "people" },
  { name: "news", label: "News", icon: "newspaper-outline", on: "newspaper" },
];

/* What the tabs navigator hands its bar (expo-router/js-tabs). */
export interface TabBarProps {
  state: { index: number; routes: { key: string; name: string }[] };
  navigation: {
    navigate: (name: string) => void;
    emit: (e: { type: "tabPress"; target: string; canPreventDefault: true }) => { defaultPrevented: boolean };
  };
  onCreate: () => void;
}

/* Every icon white, as on YouTube's bar: the tab you're on is told by its
   filled icon and its pill, not by colour. */
const INK = "#f1f1f1";
/* The bar's material: Apple's own Liquid Glass, the regular kind, with
   black laid in — real glass, as YouTube's custom bar has (an app's own
   shape filled with the system's glass). Tried on the way here, side by
   side on the simulator (2026-12-06):
   - the clear kind: a strong lens, a bright rim, the picture smeared in
     a band along the edge (Jordan: "a weird bezel");
   - a frosted blur (expo-blur) under charcoal with a drawn sheen: clean,
     but flat — "how is theirs like actual glass";
   - this one, picked by Jordan ("B, real glass"): the page shows through,
     the rim catches light, the edge bends only gently. */
/* 0.3 first; Jordan: "add more black" (0.45), then "how about 60%". */
const BAR_TINT = "rgba(0,0,0,0.6)";
/* The tab you're on: a plain grey pill filling nearly its whole slot. */
const PILL_FILL = "rgba(255,255,255,0.17)";
const PILL_INSET_Y = 4;
const PILL_INSET_X = 4;
const PILL_RADIUS = (TAB_BAR_HEIGHT - PILL_INSET_Y * 2) / 2;

/* One slot: the pill behind the icon, nearly the slot's whole size. Its
   name is for a screen reader only. It taps under the finger: the tab
   bar is one of the few things in the app that does (haptics.ts). */
function Slot({ label, icon, on, selected, onPress }: { label: string; icon: IconName; on: IconName; selected: boolean; onPress: () => void }) {
  /* Reanimated, at the phone's 120 Hz (sheetModal.tsx has why). */
  const lit = useSharedValue(selected ? 1 : 0);
  useEffect(() => {
    lit.value = withTiming(selected ? 1 : 0, { duration: 220, easing: Easing.out(Easing.cubic) });
  }, [lit, selected]);
  const pillStyle = useAnimatedStyle(() => ({ opacity: lit.value, transform: [{ scaleX: interpolate(lit.value, [0, 1], [0.5, 1]) }] }));
  const pill = { position: "absolute" as const, left: PILL_INSET_X, right: PILL_INSET_X, top: PILL_INSET_Y, bottom: PILL_INSET_Y, borderRadius: PILL_RADIUS };
  return (
    <Pressable
      onPress={onPress}
      haptic
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
    >
      {({ pressed }) => (
        <>
          <Reanimated.View style={[pill, { backgroundColor: PILL_FILL }, pillStyle]} />
          {/* Pressed: the pill's place lights a little. */}
          {pressed && <View style={[pill, { backgroundColor: "rgba(255,255,255,0.08)" }]} />}
          <Ionicons name={selected ? on : icon} size={25} color={INK} />
        </>
      )}
    </Pressable>
  );
}

export function AppTabBar({ state, navigation, onCreate }: TabBarProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const barWidth = Math.min(width - MIN_SIDE * 2, MAX_WIDTH);
  const current = state.routes[state.index]?.name;
  /* As the navigator's own bar does: a press is announced first (a tab
     can take it to scroll back to its top), then followed. */
  const go = (name: string) => {
    const route = state.routes.find((r) => r.name === name);
    if (!route) return;
    const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
    if (current !== name && !event.defaultPrevented) navigation.navigate(name);
  };
  return (
    <View
      style={{
        position: "absolute", left: (width - barWidth) / 2, width: barWidth, bottom: foot(insets.bottom), height: TAB_BAR_HEIGHT,
        borderRadius: TAB_BAR_HEIGHT / 2,
        flexDirection: "row", alignItems: "stretch", paddingHorizontal: 4,
      }}
    >
      {/* The glass, behind the slots. Where there is none (older iOS,
          Android), a near-black capsule with a faint edge. */}
      <Glass
        tint={BAR_TINT}
        fallback="#101011"
        fallbackStyle={{ borderWidth: 1, borderColor: "#26262c" }}
        style={[StyleSheet.absoluteFill, { borderRadius: TAB_BAR_HEIGHT / 2 }]}
      />
      {SLOTS.map((slot) =>
        "create" in slot ? (
          /* YouTube's Create: a + in a white ring, no fill. The menu rising
             is the press's answer (it taps as it opens). */
          <Pressable key="create" quiet onPress={onCreate} accessibilityRole="button" accessibilityLabel="Create" style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
            {({ pressed }) => (
              <Ionicons name="add-circle-outline" size={31} color={INK} style={{ transform: [{ scale: pressed ? 0.92 : 1 }] }} />
            )}
          </Pressable>
        ) : (
          <Slot key={slot.name} label={slot.label} icon={slot.icon} on={slot.on} selected={current === slot.name} onPress={() => go(slot.name)} />
        ),
      )}
    </View>
  );
}

/** A tab that isn't built until it is first opened: all five fetching
    and laying out behind the opening sky would slow it; a tab not yet
    seen is an empty page instead, and from the first visit it stays. */
export function lazyTab<P extends object>(Screen: ComponentType<P>): ComponentType<P> {
  return function LazyTab(props: P) {
    const focused = useIsFocused();
    const [seen, setSeen] = useState(focused);
    if (focused && !seen) setSeen(true);
    return seen ? <Screen {...props} /> : <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  };
}
