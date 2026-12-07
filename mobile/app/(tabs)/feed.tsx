/* Your feed, as the site's page: All, Following, My communities,
   Popular; the live rooms across the top; then the stream — posts,
   reposts, comments, replays and what's coming up — with why each is
   here. A guest gets the way in.

   Big, one to a row (Jordan, 2026-12-06: "large thumbnails and single
   tile user posts larger tile larger thumbnails"): a replay or a room
   coming up is a full-width 16:9 picture with its host under it, as
   Trending's are, and a post is the large tile (postCard.tsx). */
import { type ReactNode, useCallback, useEffect, useId, useState } from "react";
import { FlatList, Image, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../../src/pressable";
import { Img } from "../../src/img";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { supabase } from "../../src/supabase";
import { useSession } from "../../src/session";
import { FEED_FILTERS, fetchFeed, fetchSuggestions, whenLabel, type FeedFilter, type FeedItem, type FeedRoom, type Suggestion } from "../../src/feed";
import { setFollowing } from "../../src/profile";
import { timeAgo, votePost, type PostRow } from "../../src/communities";
import { PostCard, META } from "../../src/postCard";
import { ReminderBell, reminderToast, toggleRoomReminder } from "../../src/reminders";
import { showToast } from "../../src/toast";
import { RoomSquare } from "../../src/roomCard";
import { RichText, plainPreview } from "../../src/richText";
import { personName } from "../../src/home";
import { viewsAndAgo } from "../../src/duration";
import { LengthPill } from "../../src/replayCard";
import { VerifiedBadge, VerifiedMark } from "../../src/verifiedMark";
import { Avatar } from "../../src/avatar";
import { HomeHeader } from "../../src/header";
import { same, useFocusRefresh } from "../../src/refresh";
import { colors, fonts } from "../../src/theme";
import { Note } from "../../src/ui";
import { lazyTab } from "../../src/tabBar";
import { TrendingList } from "../../src/trendingList";

const card = { backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.hairline, borderRadius: 14 } as const;

/* The page's title is its switch: "Your feed" and "Trending", each in
   the middle of its own half of the screen, both in white, the one
   you're on underlined in yellow (Jordan, 2026-12-07; the other used to
   be faint, and the two sat together on the left). Trending used to be
   a tab of its own; the bar holds five things, and what's trending is
   the other half of "what should I look at", so it lives here. The
   lists under it are inset 16 a side; the switch reaches past that to
   the screen's edges, so the halves are the screen's. */
type FeedView = "feed" | "trending";
function FeedSwitch({ view, onChange }: { view: FeedView; onChange: (v: FeedView) => void }) {
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", marginHorizontal: -16, marginTop: 8 }}>
      {([["feed", "Your feed"], ["trending", "Trending"]] as const).map(([id, label]) => {
        const on = id === view;
        return (
          <Pressable key={id} onPress={() => onChange(id)} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={label} style={{ flex: 1, alignItems: "center", paddingVertical: 2 }}>
            {/* As wide as the word, so the line under it is too. */}
            <View>
              <Text style={{ color: colors.text, fontFamily: fonts.title, fontSize: 24, lineHeight: 36, letterSpacing: -0.3 }}>{label}</Text>
              <View style={{ height: 3, borderRadius: 2, backgroundColor: on ? colors.yellow : "transparent" }} />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

function Feed() {
  const { session } = useSession();
  const uid = session?.user.id ?? null;
  /* Someone not signed in has no feed of their own: they start on what's trending. */
  const [view, setView] = useState<FeedView>(uid ? "feed" : "trending");
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [followed, setFollowed] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    if (!uid) return;
    setLoading(true);
    try {
      const rows = await fetchFeed(supabase, filter, null);
      setItems(same(rows));
      setError(null);
      if (rows.filter((r) => r.kind !== "live" && r.kind !== "scheduled").length < 5) setSuggestions(same(await fetchSuggestions(supabase, 8)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load your feed.");
      setItems((i) => i ?? []);
    } finally {
      setLoading(false);
    }
  }, [uid, filter]);
  useFocusRefresh(load);
  /* Named for this copy of the screen (see Home's). */
  const channelId = useId();
  useEffect(() => {
    if (!uid) return;
    const ch = supabase.channel(`feed-rooms-${channelId}`).on("postgres_changes", { event: "*", schema: "public", table: "debate_rooms" }, () => void load()).subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [uid, load, channelId]);

  const vote = (p: PostRow, v: number) => {
    setItems((its) => (its ?? []).map((it) => (it.kind === "post" || it.kind === "repost") && it.payload.id === p.id ? { ...it, payload: { ...it.payload, score: it.payload.score + (v - it.payload.my_vote), my_vote: v } } : it));
    votePost(supabase, p.id, v).catch(() => void load());
  };
  /* The "Notify me" bell on a scheduled room, as the site's feed has it. */
  const [reminderBusy, setReminderBusy] = useState<string | null>(null);
  const toggleReminder = async (roomId: string) => {
    if (!uid) return router.push("/sign-in");
    if (reminderBusy) return;
    setReminderBusy(roomId);
    try {
      const on = await toggleRoomReminder(supabase, roomId);
      setItems((its) => (its ?? []).map((i) => (i.kind === "scheduled" && i.payload.id === roomId
        ? { ...i, payload: { ...i.payload, am_set: on, reminder_count: Math.max(0, i.payload.reminder_count + (on === i.payload.am_set ? 0 : on ? 1 : -1)) } }
        : i)));
      reminderToast(on);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Couldn't set a reminder.");
    } finally {
      setReminderBusy(null);
    }
  };
  const follow = async (s: Suggestion) => {
    setFollowed((f) => new Set(f).add(s.id));
    try { await setFollowing(supabase, s.id, true); } catch { setFollowed((f) => { const n = new Set(f); n.delete(s.id); return n; }); }
  };

  const live = (items ?? []).filter((it) => it.kind === "live");
  const stream = (items ?? []).filter((it) => it.kind !== "live");

  const renderItem = ({ item: it }: { item: FeedItem }): ReactNode => {
    const reason = <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginBottom: 4 }}><Ionicons name="sparkles-outline" size={11} color="rgba(238,238,245,0.5)" /><Text style={{ color: "rgba(238,238,245,0.5)", fontFamily: fonts.body, fontSize: 10.5 }}>{it.reason}</Text></View>;
    if (it.kind === "post" || it.kind === "repost") {
      const p = it.payload;
      return (
        <View>
          {reason}
          <PostCard
            large
            post={p}
            showCommunity
            communityArt={{ name: p.community_name, color: p.community_color, avatarUrl: p.community_avatar_url ?? null }}
            onVote={(v) => vote(p, v)}
            onOpen={() => router.push({ pathname: "/posts/[id]", params: { id: p.id } })}
            onOpenCommunity={() => router.push({ pathname: "/c/[id]", params: { id: p.community_id } })}
            onChanged={(patch) => setItems((its) => (its ?? []).map((x) => ((x.kind === "post" || x.kind === "repost") && x.payload.id === p.id ? { ...x, payload: { ...x.payload, ...patch } } : x)))}
            onRemoved={() => setItems((its) => (its ?? []).filter((x) => !((x.kind === "post" || x.kind === "repost") && x.payload.id === p.id)))}
          />
        </View>
      );
    }
    if (it.kind === "comment") {
      const c = it.payload;
      return (
        <View style={{ marginBottom: 12 }}>
          {reason}
          <Pressable onPress={() => router.push({ pathname: "/posts/[id]", params: { id: c.post_id } })} style={[card, { padding: 14 }]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
              <Avatar url={c.author.avatar_url} name={c.author.username} size={22} />
              <Text style={{ color: "#c3c3ce", fontFamily: fonts.semi, fontSize: 12 }} onPress={() => router.push({ pathname: "/u/[username]", params: { username: c.author.username } })}>@{c.author.username}</Text>
              <VerifiedMark id={c.author.id} username={c.author.username} size={12} style={{ marginLeft: -3 }} />
              <Text style={{ color: "#7f7f89", fontFamily: fonts.body, fontSize: 11.5 }}>· {timeAgo(c.created_at)}</Text>
            </View>
            <RichText text={c.body} numberOfLines={3} style={{ color: "#e6e6ee", fontFamily: fonts.body, fontSize: 13, lineHeight: 19, marginTop: 6 }} />
            <Text numberOfLines={1} style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 11.5, marginTop: 6 }}>on <Text style={{ color: "#c9c9d2", fontFamily: fonts.semi }}>{plainPreview(c.post_title)}</Text> · <Text style={{ color: colors.gold }}>{c.community_name}</Text></Text>
          </Pressable>
        </View>
      );
    }
    const r = it.payload as FeedRoom;
    const replay = it.kind === "replay";
    const meta = { color: colors.muted, fontFamily: fonts.body, fontSize: 12 } as const;
    const img = r.thumbnail_url || r.host?.avatar_url || null;
    return (
      <View style={{ marginBottom: 20 }}>
        {reason}
        <Pressable onPress={() => (replay ? router.push({ pathname: "/replay/[id]", params: { id: r.id } }) : router.push({ pathname: "/room/[id]", params: { id: r.id } }))} style={({ pressed }) => ({ opacity: pressed ? 0.9 : 1 })}>
          {/* The picture, the full width at 16:9: how long a replay ran in its corner, when a room starts in the other. */}
          <View style={{ aspectRatio: 16 / 9, borderRadius: 12, overflow: "hidden", backgroundColor: colors.surface2, borderWidth: StyleSheet.hairlineWidth, borderColor: "#3a3a44" }}>
            {img && <Img uri={img} style={StyleSheet.absoluteFill} recyclingKey={r.id} />}
            {replay ? (
              <LengthPill room={r} inset={8} />
            ) : (
              <View style={{ position: "absolute", top: 8, left: 8, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, backgroundColor: colors.bg }}>
                <Text style={{ color: colors.purple, fontFamily: fonts.extra, fontSize: 10.5, letterSpacing: 0.6 }}>{whenLabel(r.scheduled_start).toUpperCase()}</Text>
              </View>
            )}
          </View>
          <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
            <Avatar url={r.host?.avatar_url} name={personName(r.host)} size={36} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={2} style={{ color: colors.text, fontFamily: fonts.semi, fontSize: 15, lineHeight: 20 }}>{r.motion}</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 3 }}>
                <Text numberOfLines={1} style={[meta, { flexShrink: 1 }]}>{!replay && r.community ? r.community.name : personName(r.host)}</Text>
                {(replay || !r.community) && <VerifiedMark id={r.host?.id} username={r.host?.username} size={12} />}
                {!replay && !!r.reminder_count && <Text style={meta}>· {r.reminder_count} waiting</Text>}
              </View>
              {/* Without its stamps (a room this viewer can't read directly), the feed's own time for it — when it ended — stands in. */}
              {replay && <Text numberOfLines={1} style={[meta, { marginTop: 1 }]}>{viewsAndAgo(r.replay_views, { ...r, ended_at: r.ended_at ?? it.created_at }, !!r.recording_url)}</Text>}
            </View>
            {it.kind === "scheduled" && <ReminderBell set={r.am_set} onPress={() => void toggleReminder(r.id)} disabled={reminderBusy === r.id} />}
          </View>
        </Pressable>
      </View>
    );
  };

  if (view === "trending") {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <HomeHeader />
        <TrendingList bottomPad={120} top={<FeedSwitch view={view} onChange={setView} />} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <HomeHeader />
      <FlatList
        data={uid ? stream : []}
        keyExtractor={(it) => `${it.kind}:${it.item_id}`}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} tintColor={colors.yellow} />}
        ListHeaderComponent={
          <View>
            <FeedSwitch view={view} onChange={setView} />
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8, marginBottom: 14 }}>
              {FEED_FILTERS.map((f) => {
                const on = f.id === filter;
                return (
                  <Pressable key={f.id} onPress={() => setFilter(f.id)} style={{ paddingHorizontal: 14, paddingVertical: 5, borderRadius: 8, backgroundColor: on ? colors.yellow : colors.surface, borderWidth: 1, borderColor: on ? colors.yellow : colors.hairline }}>
                    <Text style={{ color: on ? colors.ink : "#c0c0c8", fontFamily: on ? fonts.bold : fonts.body, fontSize: 12 }}>{f.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            {!uid && (
              <View style={[card, { padding: 28, alignItems: "center" }]}>
                <Text style={{ color: "#eeeef5", fontFamily: fonts.title, fontSize: 15 }}>Your feed is for members</Text>
                <Text style={{ color: META, fontFamily: fonts.body, fontSize: 12, textAlign: "center", marginTop: 6, marginBottom: 14 }}>Sign in to see live discussions from people you follow, posts from your communities, and what's coming up.</Text>
                <Pressable onPress={() => router.push("/sign-in")} style={{ paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8, backgroundColor: colors.blueText }}><Text style={{ color: "#fff", fontFamily: fonts.semi, fontSize: 12 }}>Sign in</Text></Pressable>
              </View>
            )}
            {error && <Note tone="error">{error}</Note>}
            {uid && live.length > 0 && (
              <View style={{ marginBottom: 18 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 }}>
                  <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: "#ef4444" }} />
                  <Text style={{ color: "rgba(238,238,245,0.7)", fontFamily: fonts.semi, fontSize: 12 }}>Live now</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -16 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}>
                  {live.map((it) => it.kind === "live" && (
                    <View key={it.item_id} style={{ width: 220 }}>
                      <RoomSquare room={it.payload} size={220} onPress={() => router.push({ pathname: "/room/[id]", params: { id: it.payload.id } })} />
                      <Text numberOfLines={1} style={{ color: "rgba(238,238,245,0.5)", fontFamily: fonts.body, fontSize: 10, marginTop: 4 }}>{it.reason}</Text>
                    </View>
                  ))}
                </ScrollView>
              </View>
            )}
            {uid && items !== null && !loading && stream.length === 0 && (
              <View style={[card, { padding: 28, alignItems: "center", marginBottom: 14 }]}>
                <Text style={{ color: "#eeeef5", fontFamily: fonts.title, fontSize: 15 }}>{filter === "all" ? "Your feed is empty" : `Nothing under ${FEED_FILTERS.find((f) => f.id === filter)?.label}`}</Text>
                <Text style={{ color: META, fontFamily: fonts.body, fontSize: 12, textAlign: "center", marginTop: 6 }}>Follow people and join communities to build your feed.</Text>
              </View>
            )}
            {uid && suggestions.length > 0 && stream.length < 5 && (
              <View style={{ marginBottom: 14 }}>
                <Text style={{ color: "rgba(238,238,245,0.5)", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1, marginBottom: 8 }}>WHO TO FOLLOW</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -16 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 10 }}>
                  {suggestions.filter((s) => s.id !== uid).map((s) => (
                    <Pressable key={s.id} onPress={() => router.push({ pathname: "/u/[username]", params: { username: s.username } })} style={[card, { width: 150, padding: 12, alignItems: "center" }]}>
                      <Avatar url={s.avatar_url} name={s.display_name || s.username} size={44} />
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 8 }}>
                        <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.text, fontFamily: fonts.semi, fontSize: 13 }}>{s.display_name || s.username}</Text>
                        {s.verified && <VerifiedBadge size={13} />}
                      </View>
                      <Text numberOfLines={1} style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 11 }}>@{s.username}</Text>
                      <Text numberOfLines={1} style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 10.5, marginTop: 2 }}>{s.reason}</Text>
                      <Pressable onPress={() => void follow(s)} disabled={followed.has(s.id)} style={{ marginTop: 8, paddingHorizontal: 14, paddingVertical: 5, borderRadius: 999, backgroundColor: followed.has(s.id) ? colors.surface2 : colors.blue }}>
                        <Text style={{ color: "#fff", fontFamily: fonts.semi, fontSize: 11.5 }}>{followed.has(s.id) ? "Following" : "Follow"}</Text>
                      </Pressable>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            )}
            {uid && loading && items === null && <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 12, textAlign: "center", paddingVertical: 24 }}>Loading your feed…</Text>}
          </View>
        }
        renderItem={renderItem as ({ item }: { item: FeedItem }) => React.ReactElement}
      />
    </View>
  );
}

/* Built when first opened, not at launch (src/tabBar.tsx). */
export default lazyTab(Feed);
