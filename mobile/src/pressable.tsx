/* The app's Pressable: React Native's, with haptics only where they mean
   something (haptics.ts). A press is silent unless it asks for a tap
   (`haptic`: the tab bar's buttons); a long press always taps as its
   menu comes. Every screen imports this one, never React Native's own,
   so the rule is the same everywhere.

   The tap comes with the action itself, not with the finger landing: a
   finger that lands on a row and then scrolls has pressed nothing.
   `quiet` is for a surface that only swallows touches, like the body of
   a sheet: never a tap, even held. */
import { forwardRef } from "react";
import { Pressable as NativePressable, type GestureResponderEvent, type PressableProps as NativePressableProps, type View } from "react-native";
import { held } from "./haptics";

export type PressableProps = NativePressableProps & {
  /** A tap as it acts: only for the few presses that should be felt (the tab bar). */
  haptic?: boolean;
  /** No tap at all, even held: this only swallows touches. */
  quiet?: boolean;
};

type Handler = ((event: GestureResponderEvent) => void) | null | undefined;

export const Pressable = forwardRef<View, PressableProps>(function Pressable({ haptic, quiet, onPress, onLongPress, ...rest }, ref) {
  const press: Handler = haptic && !quiet ? held(onPress) : onPress;
  const hold: Handler = quiet ? onLongPress : held(onLongPress);
  return <NativePressable ref={ref} {...rest} onPress={press} onLongPress={hold} />;
});
