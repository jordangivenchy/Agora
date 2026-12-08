/* The floating Back: the round button that sits over a page's banner
   at the top-left of the phone heads (profile, community, replay,
   clip). One button, four pages — and on iOS 26 it is glass, since it
   floats over a picture: the phones' full-bleed heads are the case the
   material was made for. Elsewhere, the solid disc it always was. */
import { type StyleProp, type ViewStyle } from "react-native";
import { Pressable } from "./pressable";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Glass } from "./glass";
import { colors } from "./theme";

export function FloatingBack({ top, fallback = colors.bg, home = "/", icon = "chevron-back", label = "Back", style, onPress }: {
  /** Where its top edge sits — the page's safe-area inset, give or take. */
  top: number;
  /** Its solid colour where there is no glass. */
  fallback?: string;
  /** Where to go when there is nothing to go back to. */
  home?: string;
  /** A replay's page goes down, not back: "chevron-down". */
  icon?: "chevron-back" | "chevron-down";
  label?: string;
  style?: StyleProp<ViewStyle>;
  /** Leaves in its own way (the replay page shrinks its video into the corner first). */
  onPress?: () => void;
}) {
  return (
    <Pressable
      onPress={onPress ?? (() => (router.canGoBack() ? router.back() : router.navigate(home)))}
      accessibilityLabel={label}
      hitSlop={8}
      style={[{ position: "absolute", top, left: 12, width: 36, height: 36 }, style]}
    >
      {({ pressed }) => (
        <Glass
          fallback={pressed ? colors.surface2 : fallback}
          interactive
          style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", overflow: "hidden" }}
        >
          <Ionicons name={icon} size={22} color={colors.text} />
        </Glass>
      )}
    </Pressable>
  );
}
