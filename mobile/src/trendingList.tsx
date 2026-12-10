/* Trending, as the site's page: the chips, "updated in real time", and
   the rooms as wide tiles — live first, then open, then replays, which
   read like videos: how long it ran on the picture's corner, the host
   and "12 views · 3 days ago" under the motion.

   A list, not a screen: the Feed tab shows it under its "Your feed |
   Trending" switch, and /trending shows it as a page of its own. What
   goes at its head — the switch, or the page's title — is the caller's
   (`top`), and so is how far its foot is padded. */
import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { FlatList, Image, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Pressable } from "./pressable";
import { Img } from "./img";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { supabase } from "./supabase";
import { TRENDING_CHIPS, TRENDING_SHOW, agoDays, fetchTrendingRooms, fmtCount, type TrendingRoom } from "./discover";
import { personName } from "./home";
import { viewsAndAgo } from "./duration";
import { LengthPill } from "./replayCard";
import { openListedReplay } from "./replayOpen";
import { VerifiedMark } from "./verifiedMark";
import { Avatar } from "./avatar";
import { same, useFocusRefresh } from "./refresh";
import { useCreate } from "./create";
import { colors, fonts } from "./theme";
import { Note } from "./ui";

const GRADIENT_STANDINS = ["#0d1b4b", "#0a2e1a", "#1a0a00", "#0d0a2e", "#2d0a1a", "#001e2e"];
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

export function TrendingList({ top, bottomPad }: { top: ReactNode; bottomPad: number }) {
  const [rooms, setRooms] = useState<TrendingRoom[] | null>(null);
  const [chip, setChip] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { openRoom } = useCreate();

  const load = useCallback(async () => {
    try {
      setRooms(same(await fetchTrendingRooms(supabase)));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load trending.");
      setRooms((r) => r ?? []);
    }
  }, []);
  useFocusRefresh(load);
  /* Named for this copy of the screen (see Home's). */
  const channelId = useId();
  useEffect(() => {
    const ch = supabase.channel(`trending-rooms-${channelId}`).on("postgres_changes", { event: "*", schema: "public", table: "debate_rooms" }, () => void load()).subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [load, channelId]);

  const shown = (rooms ?? []).filter((r) => !chip || r.topic_key === chip).slice(0, TRENDING_SHOW);
  const open = (r: TrendingRoom) => (r.status === "ended" ? openListedReplay(r) : router.push({ pathname: "/room/[id]", params: { id: r.id } }));

  return (
    <FlatList
      data={shown}
      keyExtractor={(r) => r.id}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: bottomPad }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} tintColor={colors.yellow} />}
      ListHeaderComponent={
        <View>
          {top}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
            {TRENDING_CHIPS.map((c) => {
              const on = c.key === chip;
              return (
                <Pressable key={c.label} onPress={() => setChip(c.key)} style={{ paddingHorizontal: 14, paddingVertical: 5, borderRadius: 8, backgroundColor: on ? colors.yellow : colors.surface, borderWidth: 1, borderColor: on ? colors.yellow : colors.hairline }}>
                  <Text style={{ color: on ? colors.ink : "#c0c0c8", fontFamily: on ? fonts.bold : fonts.body, fontSize: 12 }}>{c.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 5, marginTop: 8, marginBottom: 12 }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: "#ef4444" }} />
            <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 11 }}>updated in real time</Text>
          </View>
          {error && <Note tone="error">{error}</Note>}
        </View>
      }
      renderItem={({ item: r, index }) => {
        const host = one(r.host);
        const img = r.thumbnail_url || host?.avatar_url || null;
        const live = r.status === "live";
        const ended = r.status === "ended";
        return (
          <Pressable onPress={() => open(r)} style={({ pressed }) => ({ marginBottom: 20, opacity: pressed ? 0.9 : 1 })}>
            <View style={{ aspectRatio: 16 / 9, borderRadius: 12, overflow: "hidden", backgroundColor: GRADIENT_STANDINS[index % GRADIENT_STANDINS.length], borderWidth: StyleSheet.hairlineWidth, borderColor: "#3a3a44" }}>
              {img && <Img uri={img} style={StyleSheet.absoluteFill} />}
              {/* A tag only for what is happening: LIVE, or OPEN — JOIN. A past
                  discussion wears none (Jordan, 2026-12-06: "remove the ended
                  tag"); its length in the corner says what it is. */}
              {(live || r.status === "created") && (
                <View style={{ position: "absolute", top: 8, left: 8, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, backgroundColor: live ? "#e24b4a" : "#111114", borderWidth: live ? 0 : StyleSheet.hairlineWidth, borderColor: colors.gold }}>
                  {live && <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: "#fff" }} />}
                  <Text style={{ color: live ? "#fcebeb" : colors.gold, fontFamily: fonts.medium, fontSize: 10 }}>{live ? "LIVE" : "OPEN — JOIN"}</Text>
                </View>
              )}
              {ended ? (
                <LengthPill room={r} inset={8} />
              ) : (
                <View style={{ position: "absolute", bottom: 8, right: 8, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, backgroundColor: colors.bg }}>
                  <Ionicons name="eye-outline" size={11} color="#e5e5ec" />
                  <Text style={{ color: "#e5e5ec", fontFamily: fonts.body, fontSize: 10 }}>{fmtCount(r.viewer_count ?? 0)}</Text>
                </View>
              )}
            </View>
            {/* The caption the feed's big cards have (feed.tsx): a larger
                face, a larger title, larger lines under it. */}
            <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
              <Avatar url={host?.avatar_url} name={personName(host)} size={36} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={2} style={{ color: colors.text, fontFamily: fonts.semi, fontSize: 15, lineHeight: 20 }}>{r.motion}</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 3 }}>
                  <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.muted, fontFamily: fonts.body, fontSize: 12 }}>{personName(host)}</Text>
                  <VerifiedMark id={host?.id} username={host?.username} size={12} />
                  {!ended && <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 12 }}>· {live ? "watching now" : agoDays(r.created_at)}</Text>}
                </View>
                {ended && <Text numberOfLines={1} style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 12, marginTop: 1 }}>{viewsAndAgo(r.replay_views, r, !!r.recording_url)}</Text>}
              </View>
            </View>
          </Pressable>
        );
      }}
      ListEmptyComponent={
        rooms === null ? (
          <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 12, textAlign: "center", paddingVertical: 24 }}>Loading…</Text>
        ) : (
          <View style={{ padding: 16, alignItems: "center", borderRadius: 12, backgroundColor: colors.surface2, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
            <Text style={{ color: colors.text, fontFamily: fonts.title, fontSize: 14 }}>Nothing trending yet</Text>
            <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 12, marginTop: 6, marginBottom: 12 }}>Discussions appear here the moment they go live.</Text>
            <Pressable onPress={() => openRoom()} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8, backgroundColor: pressed ? "#ffc22e" : colors.yellow })}>
              <Ionicons name="sparkles-outline" size={12} color={colors.ink} />
              <Text style={{ color: colors.ink, fontFamily: fonts.semi, fontSize: 12 }}>Start the first one</Text>
            </Pressable>
          </View>
        )
      }
    />
  );
}
