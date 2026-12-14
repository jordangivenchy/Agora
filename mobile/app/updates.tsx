/* Updates, as the site's /updates (components/UpdatesPage.tsx):
   everything that has been added to AgoraSphere, newest first, under
   what is on the way. One path down the page: the stop ahead is a ring
   on a dashed stretch, the ones behind are filled. The list is the
   site's own (src/lib/updates.ts): part of the code, so nothing is
   fetched, and an update written there shows here as well. The "What's
   new" slide at the end of Home's carousel opens it (src/updatesSlide.tsx,
   which also draws the path's dot and dashes). One column, framed as
   Past discussions is (app/replays.tsx): the stack's own Back, the
   page's title in the page. */
import { ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { dayLabel, shippedUpdates, upcomingUpdates, type Update } from "../../src/lib/updates";
import { Dashes, PATH_LINE, StopDot } from "../src/updatesSlide";
import { colors, fonts } from "../src/theme";

/* What is on the way first, then what has gone live, newest first: the
   site's order. Fixed with the code, so read once. */
const ENTRIES: Update[] = [...upcomingUpdates(), ...shippedUpdates()];

export default function Updates() {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 40 }}>
        <Text accessibilityRole="header" style={{ color: colors.text, fontFamily: fonts.title, fontSize: 24, lineHeight: 36, letterSpacing: -0.3, marginTop: 8 }}>Updates</Text>
        <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 12.5, lineHeight: 18 }}>What's been added to AgoraSphere, newest first, and what's on the way.</Text>
        <View style={{ marginTop: 22 }}>
          {ENTRIES.map((u, i) => {
            const next = u.state === "next";
            const last = i === ENTRIES.length - 1;
            return (
              <View key={u.id} style={{ paddingLeft: 27, paddingBottom: last ? 0 : 22 }}>
                {/* The path down to the next entry's dot. */}
                {!last && (next
                  ? <Dashes upright style={{ position: "absolute", left: 5, top: 15, bottom: -4, width: 1 }} />
                  : <View style={{ position: "absolute", left: 5, top: 15, bottom: -4, width: 1, backgroundColor: PATH_LINE }} />)}
                <View style={{ position: "absolute", left: 0, top: 4 }}>
                  <StopDot next={next} />
                </View>
                <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 12, lineHeight: 18 }}>{next ? "On the way" : dayLabel(u.date, true)}</Text>
                <Text style={{ color: colors.text, fontFamily: fonts.semi, fontSize: 15, lineHeight: 20, marginTop: 1 }}>{u.title}</Text>
                <Text style={{ color: "#c9c9d2", fontFamily: fonts.body, fontSize: 13, lineHeight: 19, marginTop: 3 }}>{u.text}</Text>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}
