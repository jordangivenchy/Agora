/* Settings: the site's list of sections on a phone, in groups; each
   opens its panel. Moderators get the report queue at the end. */
import { ScrollView, Text, View } from "react-native";
import { Pressable } from "../../src/pressable";
import { Stack, router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSession } from "../../src/session";
import { useMe } from "../../src/me";
import { colors, fonts } from "../../src/theme";
import type { IconName } from "../../src/topics";
import { DIM, FIELD, LABEL, TEXT } from "../../src/sheetParts";
import { ROW_LINE } from "../../src/settingsUi";
import { Button, Screen, Sub, Title } from "../../src/ui";

export type SectionKey = "profile" | "account" | "discussion" | "recordings" | "notifications" | "appearance" | "privacy" | "data" | "terms" | "blocked" | "danger";

export const SECTIONS: { key: SectionKey; label: string; sub: string }[] = [
  { key: "profile", label: "Profile", sub: "Name, username, bio, avatar" },
  { key: "account", label: "Account & security", sub: "Email, password, sessions" },
  { key: "discussion", label: "Discussion defaults", sub: "Mic and camera on join" },
  { key: "recordings", label: "Recordings & storage", sub: "VODs of your discussions, storage space" },
  { key: "notifications", label: "Notifications", sub: "What you get notified about" },
  { key: "appearance", label: "Appearance & motion", sub: "Animation preferences" },
  { key: "privacy", label: "Privacy", sub: "What others see" },
  { key: "data", label: "Data & Coach", sub: "Your data controls; the coach is coming soon" },
  { key: "terms", label: "Terms & privacy", sub: "What you agreed to, and when" },
  { key: "blocked", label: "Blocked users", sub: "Manage your block list" },
  { key: "danger", label: "Danger zone", sub: "Delete your account" },
];

/* The list in groups of filled rows, as the create sheets draw their
   lists (sheetParts.tsx; Jordan, 2026-12-06: "make the settings page
   match too"): an icon, the name and a quiet line, a chevron. */
const ICONS: Record<SectionKey, IconName> = {
  profile: "person-circle-outline",
  account: "shield-checkmark-outline",
  discussion: "mic-outline",
  recordings: "videocam-outline",
  notifications: "notifications-outline",
  appearance: "color-palette-outline",
  privacy: "eye-outline",
  data: "analytics-outline",
  terms: "document-text-outline",
  blocked: "ban-outline",
  danger: "warning-outline",
};
const GROUPS: { label: string; keys: SectionKey[] }[] = [
  { label: "You", keys: ["profile", "account"] },
  { label: "Preferences", keys: ["discussion", "recordings", "notifications", "appearance", "privacy"] },
  { label: "Your data", keys: ["data", "terms", "blocked"] },
  { label: "", keys: ["danger"] },
];

function Row({ icon, label, sub, tone, first, onPress }: { icon: IconName; label: string; sub: string; tone?: string; first: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, paddingLeft: 14, paddingRight: 12, minHeight: 64, backgroundColor: pressed ? "#1b1b21" : "transparent" })}>
      <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: "#24242b", alignItems: "center", justifyContent: "center" }}>
        <Ionicons name={icon} size={18} color={tone ?? TEXT} />
      </View>
      <View style={{ flex: 1, alignSelf: "stretch", flexDirection: "row", alignItems: "center", gap: 8, borderTopWidth: first ? 0 : 1, borderTopColor: ROW_LINE, paddingVertical: 11 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: tone ?? TEXT, fontFamily: fonts.medium, fontSize: 15 }}>{label}</Text>
          <Text numberOfLines={1} style={{ color: DIM, fontFamily: fonts.body, fontSize: 12.5, marginTop: 2 }}>{sub}</Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={DIM} />
      </View>
    </Pressable>
  );
}

export default function Settings() {
  const { session } = useSession();
  const me = useMe();
  if (!session) {
    return (
      <Screen>
        <Stack.Screen options={{ title: "Settings" }} />
        <View style={{ paddingTop: 24 }}>
          <Title>Settings are for members</Title>
          <Sub>Sign in to change your profile, your account and what you get notified about.</Sub>
          <Button onPress={() => router.replace("/sign-in")}>Sign in</Button>
        </View>
      </Screen>
    );
  }
  const open = (key: SectionKey) => router.push({ pathname: "/settings/[section]", params: { section: key } });
  return (
    <Screen style={{ paddingHorizontal: 16 }}>
      <Stack.Screen options={{ title: "Settings" }} />
      <ScrollView contentContainerStyle={{ paddingTop: 8, paddingBottom: 48, gap: 22 }}>
        {GROUPS.map((g) => (
          <View key={g.keys[0]}>
            {!!g.label && <Text style={{ color: LABEL, fontFamily: fonts.semi, fontSize: 14, marginBottom: 8, paddingHorizontal: 4 }}>{g.label}</Text>}
            <View style={{ backgroundColor: FIELD, borderRadius: 14, overflow: "hidden" }}>
              {g.keys.map((k, i) => {
                const s = SECTIONS.find((x) => x.key === k)!;
                return <Row key={k} icon={ICONS[k]} label={s.label} sub={s.sub} tone={k === "danger" ? "#fca5a5" : undefined} first={i === 0} onPress={() => open(k)} />;
              })}
            </View>
          </View>
        ))}
        {me?.is_moderator && (
          <View>
            <Text style={{ color: LABEL, fontFamily: fonts.semi, fontSize: 14, marginBottom: 8, paddingHorizontal: 4 }}>Staff</Text>
            <View style={{ backgroundColor: FIELD, borderRadius: 14, overflow: "hidden" }}>
              <Row icon="ribbon-outline" label="Moderation" sub="Open the report queue" tone={colors.gold} first onPress={() => router.push("/mod")} />
            </View>
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}
