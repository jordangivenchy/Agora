/* The bar above the tabs while a call is on: the room's title, the host,
   the mic for speakers, Leave. Tap it to go back to the room. (No
   verified mark in a call.)

   Leave here does what leaving in the room does (app/room/[id].tsx), as
   the site's small window does (MiniCall): your seat is given up, so you
   don't stay listed on the stage or in the audience; and a host is asked
   first, since leaving closes the stage for everyone. It used to only hang
   up the call (FEATURE-PARITY.md), which could leave a room open with
   nobody hosting it. */
import { Alert, Text, View } from "react-native";
import { Pressable } from "./pressable";
import { router } from "expo-router";
import { useCall } from "./callSession";
import { MicButton } from "./stage";
import { supabase } from "./supabase";
import { useSession } from "./session";
import { vacateSeat } from "./seats";
import { egress, endDiscussion } from "./roomData";
import { colors } from "./theme";

export function MiniPlayer() {
  const { active, leave } = useCall();
  const { session, pass } = useSession();
  if (!active) return null;
  const auth = { token: session?.access_token, pass };
  const roomId = active.roomId;
  const onLeave = () => {
    if (active.hosting) {
      Alert.alert("Close the stage?", "You're the host — leaving closes the stage for everyone.", [
        { text: "Stay", style: "cancel" },
        {
          text: "Close stage", style: "destructive",
          onPress: () => {
            void endDiscussion(supabase, roomId).then(() => { void egress(auth, roomId, { action: "stop_all" }); });
            leave();
          },
        },
      ]);
      return;
    }
    if (active.seatId) void vacateSeat(supabase, auth, roomId, active.seatId).catch(() => undefined);
    leave();
  };
  return (
    <Pressable
      onPress={() => router.push({ pathname: "/room/[id]", params: { id: roomId } })}
      style={{
        flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 10, marginBottom: 6, padding: 10, paddingLeft: 12,
        borderRadius: 14, backgroundColor: "#000", borderWidth: 1, borderColor: "#222229",
      }}
    >
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.red }} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: colors.text, fontSize: 13.5, fontWeight: "700" }}>{active.motion}</Text>
        <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 11.5 }}>Listening · {active.hostName}</Text>
      </View>
      <MicButton compact />
      <Pressable onPress={onLeave} hitSlop={8} accessibilityRole="button" accessibilityLabel="Leave the room" style={{ paddingHorizontal: 12, height: 34, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: "#111114", borderWidth: 1, borderColor: colors.red }}>
        <Text style={{ color: colors.text, fontSize: 12.5, fontWeight: "700" }}>Leave</Text>
      </Pressable>
    </Pressable>
  );
}
