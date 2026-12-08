/* The door, then the phone shell: the app's own tab bar under the
   screens (src/tabBar.tsx: drawn the way YouTube's is, to Material 3's
   navigation bar), the call's bar above it while a call is on, and the
   Create menu.

   Five things on a phone: Home, Feed, the yellow +, Communities and
   News. Explore opens from Home's "Popular rooms" line (src/board.tsx),
   and Trending is the other half of the Feed tab ((tabs)/feed.tsx). */
import { Redirect } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSession } from "../../src/session";
import { useTermsGate } from "../../src/terms";
import { MiniPlayer } from "../../src/miniPlayer";
import { useQueueLift } from "../../src/replayDock";
import { QueueDock } from "../../src/queue";
import { AppTabBar, tabBarTop, type TabBarProps } from "../../src/tabBar";
import { CreateMenuHost, useCreate } from "../../src/create";
import { colors } from "../../src/theme";
import { Spinner } from "../../src/ui";

function AppTabs({ onCreate }: { onCreate: () => void }) {
  return (
    <Tabs
      /* A tab you've left stops rendering until you come back to it, so a
         realtime row (a message, a room going live) doesn't re-render all
         five in the middle of whatever is moving. The bar floats over the
         screens (it is glass), and every screen pads its own foot past it. */
      screenOptions={{ headerShown: false, freezeOnBlur: true, sceneStyle: { backgroundColor: colors.bg } }}
      tabBar={(props) => <AppTabBar state={props.state} navigation={props.navigation as unknown as TabBarProps["navigation"]} onCreate={onCreate} />}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="feed" />
      {/* The + is a button in the bar, not a place (create.tsx sends anything that lands there Home). */}
      <Tabs.Screen name="create" />
      <Tabs.Screen name="communities" />
      <Tabs.Screen name="news" />
    </Tabs>
  );
}

export default function TabsLayout() {
  const { ready, session, pass, gated, guest } = useSession();
  const insets = useSafeAreaInsets();
  const { openMenu } = useCreate();
  const terms = useTermsGate(session?.user.id ?? null);
  if (!ready) return <Spinner />;
  if (gated && !pass) return <Redirect href="/beta" />;
  if (!session && !guest) return <Redirect href="/sign-in" />;
  /* A signed-in person agrees to the terms in force once (src/terms.ts). */
  if (terms === "ask") return <Redirect href="/agree" />;
  const aboveBar = tabBarTop(insets.bottom);
  return <TabsShell onCreate={openMenu} aboveBar={aboveBar} />;
}

/* Above the bar: the call's bar. A replay's small video floats over all
   of it from the root (src/replayDock.tsx); the queue's pill moves up
   out of its way when it sits in the bottom right. */
function TabsShell({ onCreate, aboveBar }: { onCreate: () => void; aboveBar: number }) {
  const queueLift = useQueueLift();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <AppTabs onCreate={onCreate} />
      <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: aboveBar }}>
        <MiniPlayer />
      </View>
      <QueueDock bottom={aboveBar + queueLift} />
      {/* Over the bar it rises from, and over everything else here. */}
      <CreateMenuHost />
    </View>
  );
}
