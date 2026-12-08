/* The pop-up a notification makes when it lands while you're in the app,
   as the site's (components/notifications/NotificationToasts): a card like
   a row of the Notifications list, dropping in under the top of the
   screen, that opens what it's about when tapped and goes by itself after
   six seconds (the yellow line along its foot is the time it has left; a
   finger on the card holds it). Swipe it up to send it away. Newest on
   top, three at most; the others glide aside as one comes or goes.

   Before this the app said nothing when something happened: only the
   bell's number changed (FEATURE-PARITY.md, the first gap). Not on the
   Notifications screen (it's in the list there), nor over a live room
   (the site holds them while a room covers the page). Alerts on a locked
   phone are another matter: they need Apple's paid account and the
   server to send them. */
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, AppState, PanResponder, Text, View } from "react-native";
import Reanimated, { Easing, LinearTransition, cancelAnimation, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePathname } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Pressable } from "./pressable";
import { Avatar } from "./avatar";
import { VerifiedMark } from "./verifiedMark";
import { actorLabel, notifDetail, notifIcon, notifText, onNotification, openNotification, type NotifRow } from "./notifications";
import { colors, fonts } from "./theme";

const LIMIT = 3;
/* How long a card stays (the site's 6 s), comes in and goes. */
const SHOW_MS = 6000;
const IN_MS = 260;
const OUT_MS = 180;

/** The row's sentence, the actor's name with their verified mark. */
export function ActorText({ n }: { n: NotifRow }) {
  const text = notifText(n);
  const who = n.actor_id ? actorLabel(n, "") : "";
  if (!who || !text.startsWith(who)) return <>{text}</>;
  return <>{who}<VerifiedMark inline id={n.actor_id} username={n.actor_username} size={13} />{text.slice(who.length)}</>;
}

export function NotificationPopups() {
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const where = useRef(pathname);
  where.current = pathname;
  const [cards, setCards] = useState<NotifRow[]>([]);

  useEffect(() => onNotification((n) => {
    if (AppState.currentState !== "active") return;
    const p = where.current;
    if (p === "/notifications" || p.startsWith("/room/")) return;
    /* A grouped row that grew takes its place on top again, its time started over. */
    setCards((cs) => [n, ...cs.filter((c) => c.id !== n.id)].slice(0, LIMIT));
    AccessibilityInfo.announceForAccessibility(notifText(n));
  }), []);
  /* Into a room, or to the list: the cards there go. */
  useEffect(() => {
    if (pathname === "/notifications" || pathname.startsWith("/room/")) setCards([]);
  }, [pathname]);

  const gone = useCallback((id: string) => setCards((cs) => cs.filter((c) => c.id !== id)), []);
  if (!cards.length) return null;
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", top: insets.top + 6, left: 10, right: 10 }}>
      {cards.map((n) => <Card key={n.id} n={n} onGone={gone} />)}
    </View>
  );
}

function Card({ n, onGone }: { n: NotifRow; onGone: (id: string) => void }) {
  /* t: 0 away, 1 in place. life: the time left, 1 to 0. drag: a finger's pull up. */
  const t = useSharedValue(0);
  const life = useSharedValue(1);
  const drag = useSharedValue(0);
  const leaving = useRef(false);
  const gone = useCallback(() => onGone(n.id), [onGone, n.id]);
  const leave = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    cancelAnimation(life);
    t.value = withTiming(0, { duration: OUT_MS, easing: Easing.in(Easing.quad) }, (finished) => { if (finished) runOnJS(gone)(); });
  }, [t, life, gone]);
  const run = useCallback((from: number) => {
    life.value = from;
    life.value = withTiming(0, { duration: SHOW_MS * from, easing: Easing.linear }, (finished) => { if (finished) runOnJS(leave)(); });
  }, [life, leave]);
  const hold = useCallback(() => { if (!leaving.current) cancelAnimation(life); }, [life]);
  const resume = useCallback(() => { if (!leaving.current) run(Math.max(0.15, life.value)); }, [run, life]);
  /* In, and its time started; again when a grouped row grows. */
  useEffect(() => {
    leaving.current = false;
    t.value = withTiming(1, { duration: IN_MS, easing: Easing.out(Easing.cubic) });
    run(1);
  }, [n.created_at, t, run]);

  /* Up and away: a pull past a little, or a flick, sends it; short of that it springs back. */
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dy) > 6 && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderGrant: () => hold(),
    onPanResponderMove: (_e, g) => { drag.value = g.dy < 0 ? g.dy : g.dy * 0.15; },
    onPanResponderRelease: (_e, g) => {
      if (g.dy < -28 || g.vy < -0.5) {
        leaving.current = true;
        cancelAnimation(life);
        drag.value = withTiming(-140, { duration: OUT_MS, easing: Easing.out(Easing.quad) }, (finished) => { if (finished) runOnJS(gone)(); });
      } else {
        drag.value = withSpring(0, { damping: 22, stiffness: 300 });
        resume();
      }
    },
    onPanResponderTerminate: () => { drag.value = withSpring(0, { damping: 22, stiffness: 300 }); resume(); },
  })).current;

  const motion = useAnimatedStyle(() => ({
    opacity: t.value * interpolate(drag.value, [-120, 0], [0, 1], "clamp"),
    transform: [{ translateY: interpolate(t.value, [0, 1], [-16, 0]) + drag.value }, { scale: interpolate(t.value, [0, 1], [0.98, 1]) }],
  }));
  const timer = useAnimatedStyle(() => ({ transform: [{ scaleX: life.value }] }));

  const detail = notifDetail(n);
  return (
    /* The glide aside on the outer layer, the card's own coming, going and pull on the inner. */
    <Reanimated.View layout={LinearTransition.duration(240).easing(Easing.bezier(0.2, 0.7, 0.2, 1))} style={{ marginBottom: 8 }}>
    <Reanimated.View style={motion} {...pan.panHandlers}>
      <Pressable
        onPress={() => { leave(); void openNotification(n); }}
        onPressIn={hold}
        onPressOut={resume}
        accessibilityRole="button"
        accessibilityLabel={notifText(n)}
        accessibilityHint="Opens it"
        style={({ pressed }) => ({
          flexDirection: "row", alignItems: "flex-start", gap: 12,
          paddingTop: 12, paddingBottom: 13, paddingLeft: 14, paddingRight: 40,
          backgroundColor: pressed ? "#0b0b0e" : "#000", borderWidth: 1, borderColor: pressed ? "#2e2e37" : "#222229", borderRadius: 16, overflow: "hidden",
          shadowColor: "#000", shadowOpacity: 0.65, shadowRadius: 18, shadowOffset: { width: 0, height: 10 },
        })}
      >
        <View>
          {n.actor_id ? <Avatar url={n.actor_avatar_url} name={n.actor_username ?? "?"} size={34} /> : (
            <View style={{ width: 34, height: 34, borderRadius: 11, backgroundColor: colors.surface2, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name={notifIcon(n.type)} size={15} color={colors.yellow} />
            </View>
          )}
          {!!n.actor_id && (
            <View style={{ position: "absolute", right: -5, bottom: -5, width: 18, height: 18, borderRadius: 6, backgroundColor: colors.surface2, borderWidth: 2, borderColor: "#000", alignItems: "center", justifyContent: "center" }}>
              <Ionicons name={notifIcon(n.type)} size={9} color={colors.yellow} />
            </View>
          )}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={3} style={{ color: colors.text, fontFamily: fonts.body, fontSize: 13, lineHeight: 18 }}><ActorText n={n} /></Text>
          {!!detail && <Text numberOfLines={1} style={{ color: "#8b8b94", fontFamily: fonts.body, fontSize: 12 }}>“{detail}”</Text>}
        </View>
        <Reanimated.View pointerEvents="none" style={[{ position: "absolute", left: 0, right: 0, bottom: 0, height: 2, backgroundColor: colors.yellow, transformOrigin: "left" }, timer]} />
      </Pressable>
      <Pressable onPress={leave} hitSlop={8} accessibilityRole="button" accessibilityLabel="Dismiss" style={{ position: "absolute", top: 8, right: 8, width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center" }}>
        <Ionicons name="close" size={15} color={colors.faint} />
      </Pressable>
    </Reanimated.View>
    </Reanimated.View>
  );
}
