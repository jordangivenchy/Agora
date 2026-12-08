/* How the app's sheets and cards come and go. The scrim fades in place
   while the panel moves — a bottom sheet rises, a card settles in from a
   touch below at a touch smaller (the site's modalIn / modalPanelIn,
   0.2s and 0.25s) — and closing plays it back before the modal goes. A
   plain `Modal animationType="slide"` slid the scrim up with the panel,
   a dark wall climbing the screen. Panels sharing one modal trade places
   with CardSwitch, the scrim staying put.

   All of it runs on Reanimated, which asks iOS for 120 frames a second.
   React Native's own Animated (native driver) and its LayoutAnimation
   never ask, so on a 120 Hz iPhone they draw at 60: the sheets rose at
   half the keyboard's rate beside it, and the keyboard pushed them up at
   60 too (Jordan, 2026-12-07: "why is our animation for the create
   sections so low fps"). KeyboardLift is the sheets' way over the
   keyboard, following it frame by frame. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Keyboard, Modal, Platform, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import Reanimated, { Easing, cancelAnimation, interpolate, runOnJS, useAnimatedKeyboard, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Pressable } from "./pressable";

const PANEL_IN = Easing.bezier(0.25, 0.46, 0.45, 0.94);

/** A sheet from the bottom, or a card over the middle (its own layout inside). */
type Kind = "bottom" | "card";

/* Where a panel is for `t`, 0 (away) to 1 (in place). Either kind has the
   whole screen to lay itself out in: a bottom sheet sits at its foot and
   rises from below the edge, whatever its height, and one that makes room
   for the keyboard can measure itself against the screen. A sheet giving
   up its place to the next (CardSwitch, `going`) dissolves where it
   stands, a touch lower, while the other rises in front of it: sinking
   the whole way as the other climbed was a lot of movement for one tap,
   and left the bare scrim between them. */
function useMotion(kind: Kind, t: SharedValue<number>, height: number, going = false) {
  return useAnimatedStyle(() => {
    if (kind === "bottom" && going) return { opacity: t.value, transform: [{ translateY: interpolate(t.value, [0, 1], [16, 0]) }, { scale: 1 }] };
    if (kind === "bottom") return { opacity: 1, transform: [{ translateY: interpolate(t.value, [0, 1], [height, 0]) }, { scale: 1 }] };
    return { opacity: t.value, transform: [{ translateY: interpolate(t.value, [0, 1], [8, 0]) }, { scale: interpolate(t.value, [0, 1], [0.97, 1]) }] };
  });
}

/** The modal stays mounted through its exit; `t` runs 0 (gone) to 1 (on screen). */
function usePresence(open: boolean, kind: Kind, onGone?: () => void) {
  const [mounted, setMounted] = useState(open);
  const t = useSharedValue(0);
  const goneRef = useRef(onGone);
  goneRef.current = onGone;
  /* On screen (its onShow has fired) and not yet gone. */
  const shown = useRef(false);
  /* A keyboard already up as this opened belongs to the page beneath. */
  const keyboardBefore = useRef(false);
  const gone = useCallback(() => {
    shown.current = false;
    setMounted(false);
    goneRef.current?.();
  }, []);
  useEffect(() => {
    if (open) {
      if (!mounted) keyboardBefore.current = Keyboard.isVisible();
      setMounted(true);
      /* Opened again while it was still leaving: back from where it is. */
      if (shown.current) t.value = withTiming(1, { duration: 250, easing: PANEL_IN });
      return;
    }
    if (!mounted) return;
    /* A keyboard a bottom sheet raised goes down with it, not once the
       modal has gone (when it would drop out all at once). A card keeps
       its keyboard while it fades: without it the card would be laid out
       afresh, larger, in the middle of leaving. */
    if (kind === "bottom" && !keyboardBefore.current) Keyboard.dismiss();
    t.value = withTiming(0, { duration: 180, easing: Easing.in(Easing.quad) }, (finished) => {
      if (finished) runOnJS(gone)();
    });
    return () => cancelAnimation(t);
  }, [open, mounted, kind, t, gone]);
  /* In once the modal is on screen (its onShow): started as its views
     mount, the first frames went to laying them out. */
  const enter = () => {
    shown.current = true;
    t.value = 0;
    t.value = withTiming(1, { duration: 250, easing: PANEL_IN });
  };
  return { mounted, t, enter };
}

export function SheetModal({ open, onClose, kind = "bottom", children, onGone, scrim = "rgba(0,0,0,0.55)" }: {
  open: boolean;
  onClose: () => void;
  kind?: Kind;
  children: ReactNode;
  /** After the exit has played. */
  onGone?: () => void;
  scrim?: string;
}) {
  const { mounted, t, enter } = usePresence(open, kind, onGone);
  const { height } = useWindowDimensions();
  const fade = useAnimatedStyle(() => ({ opacity: t.value }));
  const panel = useMotion(kind, t, height);
  return (
    <Modal visible={mounted} transparent animationType="none" statusBarTranslucent onShow={enter} onRequestClose={onClose}>
      <Reanimated.View style={[StyleSheet.absoluteFill, { backgroundColor: scrim }, fade]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
      </Reanimated.View>
      <Reanimated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, kind === "bottom" && { justifyContent: "flex-end" }, panel]}>
        {children}
      </Reanimated.View>
    </Modal>
  );
}

/* Panels that share one modal trade places the site's way (GlobalActions
   switchCreate — Discussion | Community): the scrim stays put while the
   one going plays modalPanelOut (0.16s) and the one coming plays
   modalPanelIn (0.25s) — cards settling out and in; a bottom sheet
   dissolving as the next rises in front of it. The first comes in with
   the modal itself. */
export function CardSwitch<K extends string>({ current, render, kind = "card" }: { current: K; render: (key: K) => ReactNode; kind?: Kind }) {
  const [cards, setCards] = useState(() => [{ key: current, id: 0, leaving: false }]);
  const nextId = useRef(1);
  useEffect(() => {
    setCards((cs) => {
      const top = cs[cs.length - 1];
      if (top && top.key === current && !top.leaving) return cs;
      return [...cs.map((c) => ({ ...c, leaving: true })), { key: current, id: nextId.current++, leaving: false }];
    });
  }, [current]);
  return (
    <>
      {cards.map((c) => (
        <SwitchedCard key={c.id} kind={kind} entering={c.id > 0} leaving={c.leaving} onLeft={() => setCards((cs) => cs.filter((x) => x.id !== c.id))}>
          {render(c.key)}
        </SwitchedCard>
      ))}
    </>
  );
}

function SwitchedCard({ kind, entering, leaving, onLeft, children }: { kind: Kind; entering: boolean; leaving: boolean; onLeft: () => void; children: ReactNode }) {
  const { height } = useWindowDimensions();
  const t = useSharedValue(entering ? 0 : 1);
  const leftRef = useRef(onLeft);
  leftRef.current = onLeft;
  const left = useCallback(() => leftRef.current(), []);
  useEffect(() => {
    if (!entering) return;
    /* A frame after mounting, for the same reason as the modal's onShow. */
    const frame = requestAnimationFrame(() => { t.value = withTiming(1, { duration: 250, easing: PANEL_IN }); });
    return () => cancelAnimationFrame(frame);
  }, [entering, t]);
  useEffect(() => {
    if (!leaving) return;
    /* On the same frame as the one coming in starts. Begun a frame
       sooner, its exit was played to nobody: what arrives can hold the
       phone up as it mounts (a text field taking the keyboard, the first
       time most of all), and this one's 0.16s were over when the screen
       next drew — it simply vanished. */
    const frame = requestAnimationFrame(() => {
      t.value = withTiming(0, { duration: 160, easing: Easing.ease }, (finished) => {
        if (finished) runOnJS(left)();
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [leaving, t, left]);
  const style = useMotion(kind, t, height, leaving);
  return (
    <Reanimated.View pointerEvents={leaving ? "none" : "box-none"} style={[StyleSheet.absoluteFill, kind === "bottom" && { justifyContent: "flex-end" }, style]}>
      {children}
    </Reanimated.View>
  );
}

/** The app's way over the keyboard, in place of KeyboardAvoidingView
    (behavior "padding"): its floor rises with the keyboard, frame by
    frame, by as much of the keyboard as overlaps it, so what is in it
    gives up height to fit or rides up on top. KeyboardAvoidingView's
    LayoutAnimation drew at 60 beside a 120 Hz keyboard and missed an
    interactive dismiss.
    `cover`: the keyboard covers the home indicator's share, for a sheet
    that keeps its own safe-area padding inside (KeyboardAvoidingView's
    old keyboardVerticalOffset={-insets.bottom}). Android resizes the
    window for its keyboard by itself. */
export function KeyboardLift({ children, style, cover = false, pointerEvents = "auto" }: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  cover?: boolean;
  pointerEvents?: "box-none" | "auto";
}) {
  if (Platform.OS !== "ios") return <View pointerEvents={pointerEvents} style={style}>{children}</View>;
  return <IosKeyboardLift style={style} cover={cover} pointerEvents={pointerEvents}>{children}</IosKeyboardLift>;
}

function IosKeyboardLift({ children, style, cover, pointerEvents }: { children: ReactNode; style: StyleProp<ViewStyle>; cover: boolean; pointerEvents: "box-none" | "auto" }) {
  const insets = useSafeAreaInsets();
  const { height: screenH } = useWindowDimensions();
  const keyboard = useAnimatedKeyboard();
  /* How far its foot stands above the screen's (a card in the middle, a
     page over a tab bar): the keyboard lifts it only by what it covers.
     The foot stays put as the padding grows (it grows upward), so one
     reading on each layout holds. */
  const below = useSharedValue(0);
  const measure = (e: LayoutChangeEvent) => {
    const host = e.currentTarget as unknown as { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void };
    host.measureInWindow?.((_x, y, _w, h) => { below.value = Math.max(0, Math.round(screenH - (y + h))); });
  };
  const give = cover ? insets.bottom : 0;
  const lift = useAnimatedStyle(() => ({ paddingBottom: Math.max(0, keyboard.height.value - below.value - give) }));
  return <Reanimated.View onLayout={measure} pointerEvents={pointerEvents} style={[style, lift]}>{children}</Reanimated.View>;
}
