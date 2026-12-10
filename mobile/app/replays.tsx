/* Past discussions, as the site's /replays: every recorded discussion
   worth watching, newest first, by field — the archive in one place. The
   app had none; past discussions only turned up in Explore and Trending
   (FEATURE-PARITY.md). Two to a row (phones are read dense here), the
   video card the rest of the app uses (replayCard.tsx), 24 at a time with
   more as the list nears its end. Explore has the way in. */
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, RefreshControl, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { Stack } from "expo-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Pressable } from "../src/pressable";
import { supabase } from "../src/supabase";
import { ReplayCard, type ReplayListRoom } from "../src/replayCard";
import { openListedReplay } from "../src/replayOpen";
import { MoreButton, Note } from "../src/ui";
import { colors, fonts } from "../src/theme";

/* The site's fields (lib/replaysData.ts), in its order. */
const FIELDS: { key: string; label: string; color: string }[] = [
  { key: "politics-law", label: "Politics & Law", color: "#4a9eff" },
  { key: "politics-ethics", label: "Ethics", color: "#fd79a8" },
  { key: "economics", label: "Economics", color: "#00b894" },
  { key: "culture", label: "Culture", color: "#e056b8" },
  { key: "sports", label: "Sports", color: "#fd9644" },
  { key: "science-tech", label: "Science & Tech", color: "#00cec9" },
  { key: "foreign-policy", label: "Foreign Policy", color: "#1976D2" },
  { key: "philosophy", label: "Philosophy", color: "#fdcb6e" },
];
const PAGE = 24;
const SELECT = "id, motion, topic_key, thumbnail_url, recording_url, started_at, ended_at, recording_started_at, recording_ended_at, replay_views, host:users!host_id(id, username, display_name, avatar_url)";

/* Only recordings their hosts have posted (recording_visibility), as the site's /replays. */
function archive(db: SupabaseClient, field: string | null) {
  let q = db.from("debate_rooms").select(SELECT).eq("status", "ended").eq("is_private", false).not("recording_url", "is", null).eq("recording_visibility", "posted");
  if (field) q = q.eq("topic_key", field);
  return q;
}
async function fetchPage(field: string | null, offset: number): Promise<ReplayListRoom[]> {
  const { data, error } = await archive(supabase, field).order("ended_at", { ascending: false, nullsFirst: false }).range(offset, offset + PAGE - 1);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as (ReplayListRoom & { host: ReplayListRoom["host"] | ReplayListRoom["host"][] })[]).map((r) => ({ ...r, host: Array.isArray(r.host) ? r.host[0] ?? null : r.host }));
}
async function countAll(field: string | null): Promise<number> {
  let q = supabase.from("debate_rooms").select("id", { count: "exact", head: true }).eq("status", "ended").eq("is_private", false).not("recording_url", "is", null).eq("recording_visibility", "posted");
  if (field) q = q.eq("topic_key", field);
  const { count } = await q;
  return count ?? 0;
}

export default function Replays() {
  const { width } = useWindowDimensions();
  const [field, setField] = useState<string | null>(null);
  const [rows, setRows] = useState<ReplayListRoom[] | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const fieldNow = useRef(field);
  fieldNow.current = field;

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const [page, n] = await Promise.all([fetchPage(field, 0), countAll(field)]);
      if (mine !== seq.current) return;
      setRows(page);
      setTotal(n);
      setHasMore(page.length >= PAGE);
      setError(null);
    } catch (e) {
      if (mine === seq.current) { setError(e instanceof Error ? e.message : "Couldn't load past discussions."); setRows((r) => r ?? []); }
    }
  }, [field]);
  useEffect(() => { setRows(null); void load(); }, [load]);

  const loadMore = async () => {
    if (!rows || loadingMore || !hasMore) return;
    const forField = field;
    setLoadingMore(true);
    try {
      const more = await fetchPage(forField, rows.length);
      if (forField !== fieldNow.current) return;
      setRows((rs) => { const have = new Set((rs ?? []).map((r) => r.id)); return [...(rs ?? []), ...more.filter((r) => !have.has(r.id))]; });
      setHasMore(more.length >= PAGE);
    } catch {
      setError("Couldn't load more — try again.");
    } finally {
      setLoadingMore(false);
    }
  };

  const gap = 12;
  const cardW = Math.floor((width - 32 - gap) / 2);
  const label = FIELDS.find((f) => f.key === field)?.label ?? "";
  const chip = (key: string | null, text: string, color?: string) => {
    const on = key === field;
    return (
      <Pressable key={key ?? "all"} onPress={() => setField(key)} accessibilityRole="button" accessibilityState={{ selected: on }} style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, height: 32, borderRadius: 999, backgroundColor: on ? colors.yellow : colors.surface, borderWidth: 1, borderColor: on ? colors.yellow : colors.hairline }}>
        {color && <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />}
        <Text style={{ color: on ? colors.ink : "#d0d0d8", fontFamily: on ? fonts.bold : fonts.medium, fontSize: 12.5 }}>{text}</Text>
      </Pressable>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Stack.Screen options={{ title: "", headerBackTitle: "Back" }} />
      <FlatList
        data={rows ?? []}
        keyExtractor={(r) => r.id}
        numColumns={2}
        columnWrapperStyle={{ gap, paddingHorizontal: 16 }}
        contentContainerStyle={{ paddingBottom: 60, gap: 18 }}
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.8}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} tintColor={colors.yellow} />}
        ListHeaderComponent={
          <View>
            <View style={{ paddingHorizontal: 16 }}>
              <Text style={{ color: colors.text, fontFamily: fonts.title, fontSize: 24, lineHeight: 36, letterSpacing: -0.3, marginTop: 8 }}>Past discussions</Text>
              <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 12.5, lineHeight: 18 }}>
                {total === null ? " " : total === 0 ? "Nothing recorded here yet." : `${total} recorded ${total === 1 ? "discussion" : "discussions"}${field ? ` in ${label}` : ""} — the room, the transcript, and what people said afterwards.`}
              </Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 }}>
              {chip(null, "Everything")}
              {FIELDS.map((f) => chip(f.key, f.label, f.color))}
            </ScrollView>
            {error && <View style={{ paddingHorizontal: 16 }}><Note tone="error">{error}</Note></View>}
          </View>
        }
        renderItem={({ item }) => <ReplayCard room={item} width={cardW} onPress={() => openListedReplay(item)} />}
        ListEmptyComponent={rows === null ? <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 12.5, paddingHorizontal: 16 }}>Loading…</Text> : <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 12.5, paddingHorizontal: 16 }}>{field ? "No discussions in this field yet." : "No discussions have been recorded yet."}</Text>}
        ListFooterComponent={hasMore && rows && rows.length > 0 ? <View style={{ paddingHorizontal: 16 }}><MoreButton loading={loadingMore} onPress={() => void loadMore()} /></View> : null}
      />
    </View>
  );
}
