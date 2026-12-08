/* Friends, as the site's panel (FriendsPanel): the people you follow who
   follow you back, split into who's online and who isn't, each saying
   what they're doing — in a room (with Join), in the queue, online —
   favourites first, then in a room, in the queue, online, offline; who
   follows you and awaits an add back; and a search to add more. A friend
   opens their page; the bubble opens a message. Before, the app showed a
   coloured dot and nothing else (FEATURE-PARITY.md). */
import { useCallback, useEffect, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "../src/pressable";
import { Stack, router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { supabase } from "../src/supabase";
import { useSession } from "../src/session";
import { fetchFriends, searchPeople, setFavoriteFriend, type Friend } from "../src/friends";
import { setFollowing } from "../src/profile";
import { Avatar } from "../src/avatar";
import { usePresence } from "../src/presence";
import { VerifiedMark } from "../src/verifiedMark";
import { colors, fonts } from "../src/theme";
import { Note, Screen, Sub, Title, Button } from "../src/ui";

type Row = { kind: "label"; text: string } | { kind: "friend"; user: Friend; favorite: boolean } | { kind: "back"; user: Friend } | { kind: "found"; user: Friend };
const name = (u: Friend) => u.display_name?.trim() || `@${u.username}`;

export default function Friends() {
  const { session } = useSession();
  const uid = session?.user.id ?? null;
  const presence = usePresence();
  const [friends, setFriends] = useState<Friend[]>([]);
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [followsMe, setFollowsMe] = useState<Friend[]>([]);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Friend[]>([]);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!uid) return;
    try {
      const r = await fetchFriends(supabase, uid);
      setFriends(r.friends);
      setFavorites(r.favorites);
      setFollowsMe(r.followsMe);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load your friends.");
    } finally {
      setLoading(false);
    }
  }, [uid]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 || !uid) { setFound([]); return; }
    const t = setTimeout(() => {
      const ids = new Set(friends.map((f) => f.id));
      void searchPeople(supabase, q, uid).then((rows) => setFound(rows.filter((u) => !ids.has(u.id))));
    }, 250);
    return () => clearTimeout(t);
  }, [query, uid, friends]);

  if (!uid) {
    return (
      <Screen>
        <Stack.Screen options={{ title: "Friends" }} />
        <View style={{ paddingTop: 24 }}>
          <Title>Friends are for members</Title>
          <Sub>Sign in to see who follows you back, and to add people.</Sub>
          <Button onPress={() => router.replace("/sign-in")}>Sign in</Button>
        </View>
      </Screen>
    );
  }

  const follow = async (u: Friend) => {
    setAdded((a) => new Set(a).add(u.id));
    try { await setFollowing(supabase, u.id, true); await load(); } catch { setAdded((a) => { const n = new Set(a); n.delete(u.id); return n; }); }
  };
  const star = (u: Friend) => {
    const on = !favorites.has(u.id);
    setFavorites((f) => { const n = new Set(f); if (on) n.add(u.id); else n.delete(u.id); return n; });
    setFavoriteFriend(supabase, uid, u.id, on).catch(() => setFavorites((f) => { const n = new Set(f); if (on) n.delete(u.id); else n.add(u.id); return n; }));
  };

  /* room < queue < online < offline, favourites first, as the site's. */
  const band = (u: Friend) => {
    const p = presence.get(u.id);
    return (favorites.has(u.id) ? 0 : 4) + (p?.room_id ? 0 : p?.queued ? 0.5 : p ? 1 : 2);
  };
  const sorted = [...friends].sort((a, b) => band(a) - band(b) || name(a).localeCompare(name(b)));
  const online = sorted.filter((u) => presence.has(u.id));
  const offline = sorted.filter((u) => !presence.has(u.id));
  const rows: Row[] = [
    ...(found.length ? [{ kind: "label", text: "People" } as Row, ...found.map((user): Row => ({ kind: "found", user }))] : []),
    ...(online.length ? [{ kind: "label", text: `Online · ${online.length}` } as Row, ...online.map((user): Row => ({ kind: "friend", user, favorite: favorites.has(user.id) }))] : []),
    ...(offline.length ? [{ kind: "label", text: `Offline · ${offline.length}` } as Row, ...offline.map((user): Row => ({ kind: "friend", user, favorite: favorites.has(user.id) }))] : []),
    ...(followsMe.length ? [{ kind: "label", text: "Follows you" } as Row, ...followsMe.map((user): Row => ({ kind: "back", user }))] : []),
  ];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Stack.Screen options={{ title: "Friends" }} />
      <FlatList
        data={rows}
        keyExtractor={(r, i) => (r.kind === "label" ? `l${i}` : `${r.kind}:${r.user.id}`)}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} tintColor={colors.yellow} />}
        ListHeaderComponent={
          <View style={{ paddingTop: 12 }}>
            <View style={{ height: 40, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, flexDirection: "row", alignItems: "center", paddingLeft: 12 }}>
              <Ionicons name="person-add-outline" size={15} color="rgba(255,255,255,0.5)" />
              <TextInput value={query} onChangeText={setQuery} placeholder="Add a friend by username" placeholderTextColor="rgba(255,255,255,0.5)" autoCapitalize="none" autoCorrect={false} style={{ flex: 1, height: 40, paddingHorizontal: 10, color: colors.text, fontFamily: fonts.body, fontSize: 14 }} />
            </View>
            {error && <Note tone="error">{error}</Note>}
          </View>
        }
        renderItem={({ item }) => {
          if (item.kind === "label") return <Text style={{ color: "rgba(238,238,245,0.5)", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1, marginTop: 18, marginBottom: 6 }}>{item.text.toUpperCase()}</Text>;
          const u = item.user;
          const here = presence.get(u.id);
          const roomId = here?.room_id ?? null;
          /* What they're doing, coloured as the dot: in a room, in the queue, online, offline. */
          const status = item.kind !== "friend" ? null : roomId ? { text: "In a room", color: colors.live } : here?.queued ? { text: "In queue", color: colors.gold } : here ? { text: "Online", color: colors.green } : { text: "Offline", color: colors.faint };
          return (
            <Pressable onPress={() => router.push({ pathname: "/u/[username]", params: { username: u.username } })} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 9, paddingHorizontal: 8, borderRadius: 12, backgroundColor: pressed ? colors.surface2 : "transparent" })}>
              <View>
                <Avatar url={u.avatar_url} name={name(u)} size={40} />
                {presence.has(u.id) && <View style={{ position: "absolute", right: -1, bottom: -1, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: colors.bg, backgroundColor: presence.get(u.id)?.room_id ? colors.live : presence.get(u.id)?.queued ? colors.gold : colors.green }} />}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.text, fontFamily: fonts.semi, fontSize: 14.5 }}>{name(u)}</Text>
                  <VerifiedMark id={u.id} username={u.username} size={14} />
                </View>
                <Text numberOfLines={1} style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 12 }}>
                  {status && <Text style={{ color: status.color, fontFamily: status.text === "In a room" || status.text === "In queue" ? fonts.semi : fonts.body }}>{status.text} · </Text>}
                  @{u.username}
                </Text>
              </View>
              {item.kind === "friend" ? (
                <>
                  <Pressable onPress={() => star(u)} hitSlop={8} accessibilityLabel={item.favorite ? "Unpin" : "Pin"}>
                    <Ionicons name={item.favorite ? "star" : "star-outline"} size={18} color={item.favorite ? colors.gold : "rgba(238,238,245,0.3)"} />
                  </Pressable>
                  {roomId ? (
                    /* In a room: join them there, as the site's Join. */
                    <Pressable onPress={() => router.push({ pathname: "/room/[id]", params: { id: roomId } })} accessibilityLabel={`Join ${name(u)}'s room`} style={{ paddingHorizontal: 14, height: 30, borderRadius: 999, backgroundColor: colors.live, alignItems: "center", justifyContent: "center" }}>
                      <Text style={{ color: "#fff", fontFamily: fonts.semi, fontSize: 12 }}>Join</Text>
                    </Pressable>
                  ) : (
                    <Pressable onPress={() => router.push({ pathname: "/messages/[username]", params: { username: u.username } })} hitSlop={8} accessibilityLabel="Message" style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, alignItems: "center", justifyContent: "center" }}>
                      <Ionicons name="chatbubble-outline" size={16} color={colors.text} />
                    </Pressable>
                  )}
                </>
              ) : (
                <Pressable onPress={() => void follow(u)} disabled={added.has(u.id)} style={{ paddingHorizontal: 14, paddingVertical: 6, borderRadius: 999, backgroundColor: added.has(u.id) ? colors.surface2 : colors.blue }}>
                  <Text style={{ color: "#fff", fontFamily: fonts.semi, fontSize: 12 }}>{added.has(u.id) ? "Added" : item.kind === "back" ? "Add back" : "Add"}</Text>
                </Pressable>
              )}
            </Pressable>
          );
        }}
        ListEmptyComponent={loading ? <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 13, paddingVertical: 24, textAlign: "center" }}>Loading…</Text> : null}
        ListFooterComponent={!loading && friends.length === 0 ? <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 13, paddingVertical: 12 }}>No friends yet. Follow someone who follows you back, or add them above.</Text> : null}
      />
    </View>
  );
}
