/* Your feed, as the site's page: All, Following, My communities,
   Popular; the live rooms across the top; then the stream — posts,
   reposts, comments, replays and what's coming up — with why each is
   here. A guest gets the way in.

   Big, one to a row (Jordan, 2026-12-06: "large thumbnails and single
   tile user posts larger tile larger thumbnails"): a replay or a room
   coming up is a full-width 16:9 picture with its host under it, as
   Trending's are, and a post is the large tile (postCard.tsx). */
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import Reanimated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { FlatList, Image, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../../src/pressable";
import { Img } from "../../src/img";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { supabase } from "../../src/supabase";
import { useSession } from "../../src/session";
import { FEED_FILTERS, FEED_PAGE, fetchFeed, fetchSuggestions, whenLabel, type FeedFilter, type FeedItem, type FeedRoom, type Suggestion } from "../../src/feed";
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
import { openListedReplay } from "../../src/replayOpen";
import { VerifiedBadge, VerifiedMark } from "../../src/verifiedMark";
import { Avatar } from "../../src/avatar";
import { HomeHeader } from "../../src/header";
import { same, useFocusRefresh } from "../../src/refresh";
import { colors, fonts } from "../../src/theme";
import { MoreButton, Note } from "../../src/ui";
import { lazyTab } from "../../src/tabBar";
import { TrendingList } from "../../src/trendingList";

const card = { backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.hairline, borderRadius: 14 } as const;

/* The page's switch, a tab bar as X's "For you / Following" is: "Your
   feed" and "Trending" in the middle of each half of the screen, both
   white (the one you're on in bold), over a faint line the width of the
   screen, with a yellow line the width of the word sitting on it under
   the one you're on, sliding across when you switch (Jordan,
   2026-12-07: both white, centred in the halves, a yellow underline;
   then "it doesn't look right" at headline size, with the words
   floating over nothing). Trending used to be a tab of its own; the bar
   holds five things, and what's trending is the other half of "what
   should I look at", so it lives here. The lists under it are inset 16
   a side; the bar reaches past that to the screen's edges, so the
   halves are the screen's. */
/* ── Pages of the feed, as the site's "Load more": the next page is
   everything older than the oldest dated item on screen (past
   discussions count, or a feed of only those never moved). Live and
   scheduled rooms ride on the first page only. ── */
const itemKey = (it: FeedItem) => `${it.kind}:${it.item_id}`;
const dated = (it: FeedItem) => it.kind !== "live" && it.kind !== "scheduled";
const oldestOf = (items: FeedItem[]) => items.filter(dated).map((i) => i.created_at).sort()[0] ?? null;
/** A full page of dated items came back, so there may be more. */
const fullPage = (rows: FeedItem[]) => rows.filter(dated).length >= FEED_PAGE * 0.8;
/** The first page fetched again, with what had been loaded below it kept. */
function withOlder(rows: FeedItem[], prev: FeedItem[] | null): FeedItem[] {
  const edge = oldestOf(rows);
  if (!prev || !edge) return rows;
  const have = new Set(rows.map(itemKey));
  return [...rows, ...prev.filter((i) => dated(i) && !have.has(itemKey(i)) && i.created_at < edge)];
}

type FeedView = "feed" | "trending";
const FEED_VIEWS = [["feed", "Your feed"], ["trending", "Trending"]] as const;
const SLIDE = { duration: 240, easing: Easing.out(Easing.cubic) };
/* Where the yellow line was last. A switch swaps the list under the
   page, and this bar with it (each list has it at its head), so the new
   bar starts its line where the old one left it and slides over. */
let lineWas: FeedView | null = null;
function FeedSwitch({ view, onChange }: { view: FeedView; onChange: (v: FeedView) => void }) {
  const [barW, setBarW] = useState(0);
  const [wordW, setWordW] = useState<Record<FeedView, number>>({ feed: 0, trending: 0 });
  const x = useSharedValue(0);
  const w = useSharedValue(0);
  const placed = useRef(false);
  const measured = barW > 0 && wordW.feed > 0 && wordW.trending > 0;
  useEffect(() => {
    if (!measured) return;
    const half = barW / 2;
    const spot = (v: FeedView) => ({ x: (v === "feed" ? 0 : half) + (half - wordW[v]) / 2, w: wordW[v] });
    const to = spot(view);
    const from = !placed.current && lineWas && lineWas !== view ? spot(lineWas) : null;
    if (!placed.current && !from) { x.value = to.x; w.value = to.w; }
    else {
      if (from) { x.value = from.x; w.value = from.w; }
      x.value = withTiming(to.x, SLIDE);
      w.value = withTiming(to.w, SLIDE);
    }
    placed.current = true;
    lineWas = view;
  }, [measured, view, barW, wordW, x, w]);
  const line = useAnimatedStyle(() => ({ left: x.value, width: w.value, opacity: w.value > 0 ? 1 : 0 }));
  return (
    <View
      accessibilityRole="tablist"
      onLayout={(e) => setBarW(e.nativeEvent.layout.width)}
      style={{ flexDirection: "row", marginHorizontal: -16, marginTop: 4, marginBottom: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.hairline }}
    >
      {FEED_VIEWS.map(([id, label]) => {
        const on = id === view;
        return (
          <Pressable key={id} onPress={() => onChange(id)} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={label} style={{ flex: 1, height: 48, alignItems: "center", justifyContent: "center" }}>
            <View onLayout={(e) => { const lw = e.nativeEvent.layout.width; setWordW((s) => (s[id] === lw ? s : { ...s, [id]: lw })); }}>
              <Text style={{ color: colors.text, fontFamily: on ? fonts.bold : fonts.medium, fontSize: 17, lineHeight: 22 }}>{label}</Text>
            </View>
          </Pressable>
        );
      })}
      <Reanimated.View pointerEvents="none" style={[{ position: "absolute", bottom: -StyleSheet.hairlineWidth, height: 3, borderRadius: 2, backgroundColor: colors.yellow }, line]} />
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
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  /* Which filter the list on screen is, and whether pages below the
     first have been added to it: a refresh of the same list (a room
     going live, coming back to the tab) keeps them. */
  const listFilter = useRef<FeedFilter | null>(null);
  const deeper = useRef(false);
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    if (!uid) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const rows = await fetchFeed(supabase, filter, null);
      if (seq !== loadSeq.current) return;
      const keep = listFilter.current === filter && deeper.current;
      listFilter.current = filter;
      setItems((prev) => same(keep ? withOlder(rows, prev) : rows)(prev));
      if (!keep) { deeper.current = false; setHasMore(fullPage(rows)); }
      setError(null);
      if (rows.filter(dated).length < 5) setSuggestions(same(await fetchSuggestions(supabase, 8)));
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setError(e instanceof Error ? e.message : "Couldn't load your feed.");
      setItems((i) => i ?? []);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [uid, filter]);
  useFocusRefresh(load);
  /* Another filter loads at once (the focus refresh waits out its few seconds). */
  const filterWas = useRef(filter);
  useEffect(() => {
    if (filterWas.current === filter) return;
    filterWas.current = filter;
    void load();
  }, [filter, load]);
  /* The next page, as you near the end. */
  const loadMore = useCallback(async () => {
    if (!uid || loadingMore || !hasMore || !items) return;
    const before = oldestOf(items);
    if (!before) return;
    const forFilter = filter;
    setLoadingMore(true);
    try {
      const rows = await fetchFeed(supabase, forFilter, before);
      if (listFilter.current !== forFilter) return;
      setItems((prev) => {
        const have = new Set((prev ?? []).map(itemKey));
        return [...(prev ?? []), ...rows.filter((r) => !have.has(itemKey(r)))];
      });
      deeper.current = true;
      setHasMore(fullPage(rows));
    } catch {
      showToast("Couldn't load more — try again.");
    } finally {
      setLoadingMore(false);
    }
  }, [uid, loadingMore, hasMore, items, filter]);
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
        <Pressable onPress={() => (replay ? openListedReplay(r) : router.push({ pathname: "/room/[id]", params: { id: r.id } }))} style={({ pressed }) => ({ opacity: pressed ? 0.9 : 1 })}>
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
        keyExtractor={itemKey}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 }}
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.8}
        ListFooterComponent={uid && hasMore && stream.length > 0 ? <MoreButton loading={loadingMore} onPress={() => void loadMore()} /> : null}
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
