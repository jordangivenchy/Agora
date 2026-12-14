/* News, as the site's page (components/NewsPage.tsx): the day's
   headlines from the same feed, each one a tap from a conversation. The
   major stories as picture cards, the rest as smaller ones with the same
   parts. On every story, the questions the site drafted from it (a
   headline reports; a question has two sides), one row each, with how
   many people are waiting in its line: a tap opens the queue on that
   question with the side still to pick. Above them, any room already
   talking about the story (live, or a posted recording); under them the
   outlet's own article and Start a discussion.

   A story whose questions aren't written yet (the site drafts a few
   each time the feed refreshes) has "Queue a conversation" in their
   place, which drafts on the tap as it always did; one the site found
   no argument in says so and leaves "Ask your own question".

   A tap on a story in the home hero arrives with ?story=<id>: that card
   scrolls into view and wears a yellow ring for a moment. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import Reanimated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import { Pressable } from "../../src/pressable";
import { FOCUS, Img } from "../../src/img";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { supabase } from "../../src/supabase";
import { useSession } from "../../src/session";
import { NO_TIES, fetchNews, fetchNewsTies, type NewsStory, type NewsTies } from "../../src/home";
import { newsTimeAgo, outletIcon, topicFor } from "../../src/discover";
import { shapeLabel } from "../../src/motions";
import { useCreate } from "../../src/create";
import { HomeHeader } from "../../src/header";
import { same, useFocusRefresh } from "../../src/refresh";
import { openUrl } from "../../src/web";
import { expandQueue, openQueue, useQueue } from "../../src/queue";
import { openReplay } from "../../src/replayOpen";
import { colors, fonts } from "../../src/theme";
import { Note } from "../../src/ui";
import { lazyTab } from "../../src/tabBar";
/* What ties a story to its questions and its rooms is the site's own
   reckoning, imported as it is: one sentence compared with another. */
import { questionsFor, roomsFor, sameWords, type StoryQuestion, type StoryRoom } from "../../../src/lib/newsTies";

const CARD = { backgroundColor: colors.surface2, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: 12 } as const;
/* The line between a card's rows: the card's own edge, drawn across. */
const LINE = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border } as const;
type Row = { kind: "major"; story: NewsStory } | { kind: "label"; text: string } | { kind: "more"; story: NewsStory };
/* Who is waiting and what is on, asked again this often while the tab is in view. */
const TIES_EVERY_MS = 30_000;
const NONE: { questions: StoryQuestion[]; rooms: StoryRoom[] } = { questions: [], rooms: [] };

function News() {
  const { session, pass } = useSession();
  const token = session?.access_token ?? null;
  const [stories, setStories] = useState<NewsStory[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { openRoom } = useCreate();
  const { story: wanted } = useLocalSearchParams<{ story?: string }>();
  const listRef = useRef<FlatList<Row>>(null);
  const [hit, setHit] = useState<string | null>(null);
  const [ties, setTies] = useState<NewsTies>(NO_TIES);

  const load = useCallback(async () => {
    try {
      setStories(same(await fetchNews({ token, pass })));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load the headlines.");
      setStories((s) => s ?? []);
    }
  }, [token, pass]);
  useFocusRefresh(load);

  /* The queue panel (src/queue.tsx) owns queueing; a story opens it. */
  const queue = useQueue();
  const storyOf = (st: NewsStory) => ({ headline: st.headline, summary: st.summary ?? null, category: st.category ?? null });
  /* At the question step: the drafted questions again, or your own words. */
  const queueUp = (st: NewsStory) => openQueue({
    id: null, question: st.headline, topicKey: topicFor(st.category), queueCount: 0, sourceUrl: st.url ?? null,
    story: storyOf(st),
  });
  /* Waiting on it already: by what the database last said, or by what
     this phone did a moment ago. */
  const mine = (q: StoryQuestion) => q.mine || queue.entries.some((e) => sameWords(e.question) === sameWords(q.text));
  /* A question straight from the card: the panel opens with it picked
     and the side still to choose. Joined by its words (id null), as
     every question from a story is, so "Another question about this
     story" in the panel can't carry this one's line to the next. */
  const takeSide = (st: NewsStory, q: StoryQuestion) => {
    if (mine(q)) { expandQueue(); return; }
    openQueue({
      id: null, question: q.text, topicKey: topicFor(st.category),
      queueCount: q.waiting, proCount: q.pro, conCount: q.con, sourceUrl: st.url ?? null,
      story: storyOf(st), framed: true,
    });
  };
  /* Into a live room, or to a posted recording, with what the row knows of it. */
  const goTo = (r: StoryRoom) => {
    if (r.live) router.push({ pathname: "/room/[id]", params: { id: r.id } });
    else openReplay({ id: r.id, title: r.motion, picture: r.thumbnail_url });
  };

  /* ── What is going on around each story ──
     Who is waiting on which question, the questions people queued on
     from these articles, and the rooms that could be about them (the
     reads are in src/home.ts): on coming to the tab, again every half
     minute while it is in view, on coming back to the app, and whenever
     this account's own lines change. */
  const urls = useMemo(() => (stories ?? []).map((s) => s.url).filter((u): u is string => !!u), [stories]);
  const waitingOn = queue.entries.map((e) => e.topicId).join(",");
  const readTies = useRef<(() => Promise<void>) | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (urls.length === 0) return;
      let alive = true;
      const read = async () => {
        if (AppState.currentState === "background") return;
        const next = await fetchNewsTies(supabase, urls).catch(() => null);
        if (alive && next) setTies(same(next));
      };
      readTies.current = read;
      void read();
      const beat = setInterval(() => void read(), TIES_EVERY_MS);
      const sub = AppState.addEventListener("change", (state) => { if (state === "active") void read(); });
      return () => { alive = false; readTies.current = null; clearInterval(beat); sub.remove(); };
      /* waitingOn isn't read in here: it is what says the lines moved. */
    }, [urls, waitingOn]),
  );
  const tied = useMemo(
    () => new Map((stories ?? []).map((st) => [st.id, {
      questions: questionsFor(st, ties.lines, ties.asked),
      rooms: roomsFor(st, ties.rooms, ties.asked),
    }])),
    [stories, ties],
  );

  const majors = (stories ?? []).filter((s) => s.major);
  const rest = (stories ?? []).filter((s) => !s.major);
  const rows: Row[] = [
    ...(majors.length ? [{ kind: "label", text: "Major stories" } as Row, ...majors.map((story): Row => ({ kind: "major", story }))] : []),
    ...(rest.length ? [{ kind: "label", text: "More headlines" } as Row, ...rest.map((story): Row => ({ kind: "more", story }))] : []),
  ];
  const today = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

  /* The story the hero sent: scroll to it, ring it, then drop the param
     so coming back to the tab doesn't do it again. */
  const hitIndex = wanted ? rows.findIndex((r) => r.kind !== "label" && r.story.id === wanted) : -1;
  const [pending, setPending] = useState<{ id: string; index: number } | null>(null);
  useEffect(() => {
    if (!wanted || hitIndex < 0) return;
    setPending({ id: wanted, index: hitIndex });
    router.setParams({ story: "" });
  }, [wanted, hitIndex]);
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => {
      listRef.current?.scrollToIndex({ index: pending.index, viewPosition: 0.35, animated: true });
      setHit(pending.id);
      setPending(null);
    }, 120);
    return () => clearTimeout(t);
  }, [pending]);
  useEffect(() => {
    if (!hit) return;
    const t = setTimeout(() => setHit(null), 3600);
    return () => clearTimeout(t);
  }, [hit]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <HomeHeader />
      <FlatList
        ref={listRef}
        data={rows}
        onScrollToIndexFailed={(info) => {
          listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
          setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.35, animated: true }), 80);
        }}
        keyExtractor={(r, i) => (r.kind === "label" ? `l${i}` : `${r.kind}:${r.story.id}`)}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void Promise.all([load(), readTies.current?.()]).finally(() => setRefreshing(false)); }} tintColor={colors.yellow} />}
        ListHeaderComponent={
          <View style={{ marginTop: 8, marginBottom: 14 }}>
            <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" }}>
              <Text style={{ color: colors.text, fontFamily: fonts.title, fontSize: 24, lineHeight: 36, letterSpacing: -0.3 }}>News</Text>
              <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 12.5 }}>{today}</Text>
            </View>
            <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 12.5 }}>Headlines, and the questions to take a side on</Text>
            {error && <Note tone="error">{error}</Note>}
          </View>
        }
        renderItem={({ item }) => {
          if (item.kind === "label") return <Text style={{ color: "#9a9aa4", fontFamily: fonts.bold, fontSize: 11, letterSpacing: 1, marginBottom: 10, marginTop: 6 }}>{item.text.toUpperCase()}</Text>;
          const st = item.story;
          const t = tied.get(st.id) ?? NONE;
          /* The same parts under every story, big card or small: the
             rooms already on it, its questions, then the outlet's
             article and a room of your own. */
          const parts = (
            <>
              <Rooms rooms={t.rooms} headline={st.headline} onOpen={goTo} />
              <Questions story={st} list={t.questions} mine={mine} onPick={(q) => takeSide(st, q)} onAsk={() => queueUp(st)} />
              <Actions story={st} onDiscuss={() => openRoom({ motion: st.headline, topic: topicFor(st.category) })} />
            </>
          );
          if (item.kind === "major") {
            return (
              <View style={[CARD, { overflow: "hidden", marginBottom: 16 }]}>
                {hit === st.id && <Ring />}
                <View style={{ aspectRatio: 16 / 9, backgroundColor: "#0d1b3e" }}>
                  {st.imageUrl && <Img uri={st.imageUrl} style={StyleSheet.absoluteFill} contentPosition={FOCUS} recyclingKey={st.id} />}
                </View>
                <View style={{ paddingHorizontal: 18, paddingTop: 16, paddingBottom: 18, gap: 10 }}>
                  <Text style={{ color: colors.text, fontFamily: fonts.title, fontSize: 17, lineHeight: 22 }}>{st.headline}</Text>
                  {!!st.summary && <Text numberOfLines={3} style={{ color: "#a9a9b4", fontFamily: fonts.body, fontSize: 13, lineHeight: 19.5 }}>{st.summary}</Text>}
                  <Outlets story={st} />
                  {parts}
                </View>
              </View>
            );
          }
          return (
            <View style={[CARD, { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 16, marginBottom: 10, gap: 10 }]}>
              {hit === st.id && <Ring />}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
                <RowPicture uri={st.imageUrl} id={st.id} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontFamily: fonts.semi, fontSize: 15, lineHeight: 20 }}>{st.headline}</Text>
                  <View style={{ marginTop: 3 }}><Outlets story={st} max={2} /></View>
                </View>
              </View>
              {parts}
            </View>
          );
        }}
        ListEmptyComponent={
          stories === null ? (
            <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 12 }}>Loading headlines…</Text>
          ) : (
            <View style={[CARD, { paddingHorizontal: 16, paddingVertical: 32, alignItems: "center" }]}>
              <Text style={{ color: colors.text, fontFamily: fonts.body, fontSize: 13 }}>No headlines right now</Text>
              <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 11, marginTop: 4 }}>The news feed is off until a provider is configured.</Text>
            </View>
          )
        }
      />
    </View>
  );
}

/* The rooms already talking about a story: one tap into a live one, or
   to a posted recording. The row is the button; "Join" and "Watch" are
   what it says it does. */
function Rooms({ rooms, headline, onOpen }: { rooms: StoryRoom[]; headline: string; onOpen: (room: StoryRoom) => void }) {
  if (rooms.length === 0) return null;
  return (
    <View>
      {rooms.slice(0, 2).map((r) => (
        <Pressable key={r.id} onPress={() => onOpen(r)} accessibilityRole="button" style={({ pressed }) => [LINE, { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, opacity: pressed ? 0.85 : 1 }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {r.live && <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.live }} />}
              <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.text, fontFamily: fonts.semi, fontSize: 12.5 }}>
                {r.live ? `Live now · ${r.watching} watching` : `Recording${r.minutes ? ` · ${r.minutes} min` : ""}`}
              </Text>
            </View>
            {sameWords(r.motion) !== sameWords(headline) && <Text numberOfLines={1} style={{ color: "#a9a9b4", fontFamily: fonts.body, fontSize: 12 }}>{r.motion}</Text>}
          </View>
          <View style={{ paddingHorizontal: 14, paddingVertical: 6, borderRadius: 999, backgroundColor: r.live ? "#2f7fe0" : "transparent", borderWidth: StyleSheet.hairlineWidth, borderColor: r.live ? "#2f7fe0" : "#3f3f48" }}>
            <Text style={{ color: r.live ? "#fff" : "#e5e5ec", fontFamily: fonts.semi, fontSize: 12 }}>{r.live ? "Join" : "Watch"}</Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/* The questions on a story: one row each, a line between, nothing
   behind them. The row is the button: a tap opens the queue on that
   question, side still to pick. The kind of question sits above its
   words, so the words get the width (the site's phone layout);
   "Ask your own question" opens the queue at the step before, where the
   drafted ones are offered again beside your own words. */
function Questions({ story, list, mine, onPick, onAsk }: {
  story: NewsStory;
  list: StoryQuestion[];
  mine: (q: StoryQuestion) => boolean;
  onPick: (q: StoryQuestion) => void;
  onAsk: () => void;
}) {
  /* Nothing drafted yet: the queue drafts on the tap, as it did before. */
  if (!Array.isArray(story.motions) && list.length === 0) {
    return <Btn kind="queue" label="Queue a conversation" onPress={onAsk} />;
  }
  return (
    <View>
      <Text style={{ color: "#9a9aa4", fontFamily: fonts.semi, fontSize: 12, marginTop: 2, marginBottom: 6 }}>{list.length > 0 ? "Take a side" : "No side to take on this one"}</Text>
      {list.map((q) => {
        const own = mine(q);
        const waiting = own ? "You’re in line" : q.waiting > 0 ? `${q.waiting} in line` : "";
        const tone = own ? colors.yellow : colors.purple;
        return (
          <Pressable
            key={q.text}
            onPress={() => onPick(q)}
            accessibilityRole="button"
            accessibilityHint={q.waiting > 0 ? `${q.pro} for · ${q.con} against` : undefined}
            style={[LINE, { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 }]}
          >
            {({ pressed }) => (
              <>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 11 }}>{q.shape ? shapeLabel(q.shape) : "From a reader"}</Text>
                  <Text style={{ color: pressed ? "#fff" : "#e5e5ec", fontFamily: fonts.body, fontSize: 13.5, lineHeight: 19 }}>{q.text}</Text>
                  {!!waiting && (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 1 }}>
                      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tone }} />
                      <Text style={{ color: tone, fontFamily: fonts.semi, fontSize: 11.5 }}>{waiting}</Text>
                    </View>
                  )}
                </View>
                <Ionicons name="chevron-forward" size={14} color={pressed ? "#2f7fe0" : colors.faint} />
              </>
            )}
          </Pressable>
        );
      })}
      <Pressable onPress={onAsk} accessibilityRole="button" style={[LINE, { flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 10, paddingBottom: 2 }]}>
        {({ pressed }) => (
          <>
            <Ionicons name="pencil-outline" size={12} color={pressed ? "#e5e5ec" : colors.muted} />
            <Text style={{ color: pressed ? "#e5e5ec" : colors.muted, fontFamily: fonts.body, fontSize: 12 }}>Ask your own question</Text>
          </>
        )}
      </Pressable>
    </View>
  );
}

/* Under the questions: the outlet's article and a room of your own, side by side. */
function Actions({ story, onDiscuss }: { story: NewsStory; onDiscuss: () => void }) {
  const url = story.url;
  return (
    <View style={{ flexDirection: "row", gap: 8, paddingTop: 4 }}>
      {!!url && <View style={{ flex: 1 }}><Btn kind="read" label={`Read at ${story.sources[0]?.name ?? "source"} ↗`} onPress={() => openUrl(url)} /></View>}
      <View style={{ flex: 1 }}><Btn kind="discuss" label="Start a discussion" onPress={onDiscuss} /></View>
    </View>
  );
}

/* The yellow ring on the story the hero sent: in quickly, out slowly.
   Reanimated, at the phone's 120 Hz (sheetModal.tsx has why). */
function Ring() {
  const o = useSharedValue(0);
  useEffect(() => {
    const ease = Easing.inOut(Easing.ease);
    o.value = withSequence(withTiming(1, { duration: 250, easing: ease }), withDelay(2400, withTiming(0, { duration: 900, easing: ease })));
    return () => cancelAnimation(o);
  }, [o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Reanimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 2, borderRadius: 12, borderWidth: 2, borderColor: colors.yellow }, style]} />;
}

/* A row's picture; the dot stands in when a story has none, or when its
   picture fails to load (a blocked or vanished file left a blank square). */
function RowPicture({ uri, id }: { uri: string | null | undefined; id: string }) {
  const [failed, setFailed] = useState(false);
  if (!uri || failed) return <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colors.blueText }} />;
  return <Img uri={uri} style={{ width: 76, height: 76, borderRadius: 10 }} contentPosition={FOCUS} recyclingKey={id} onError={() => setFailed(true)} />;
}

function Outlets({ story, max = 3 }: { story: NewsStory; max?: number }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
      {story.sources.slice(0, max).map((s) => (
        <View key={s.name} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {!!s.domain && <Img uri={outletIcon(s.domain)} style={{ width: 12, height: 12, borderRadius: 3, opacity: 0.85 }} />}
          <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 10.5 }}>{s.name}</Text>
        </View>
      ))}
      {story.sources.length > max && <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 10.5 }}>+{story.sources.length - max}</Text>}
      {!!story.publishedAt && <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 10.5 }}>· {newsTimeAgo(story.publishedAt)}</Text>}
    </View>
  );
}

/* Outline for the outbound link, solid blue to start, solid purple to queue. */
function Btn({ kind, label, onPress }: { kind: "read" | "discuss" | "queue"; label: string; onPress: () => void }) {
  const solid = kind === "discuss" ? "#2f7fe0" : kind === "queue" ? "#6d55c8" : null;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ height: 36, borderRadius: 999, alignItems: "center", justifyContent: "center", paddingHorizontal: 12, backgroundColor: solid ?? "transparent", borderWidth: solid ? 0 : StyleSheet.hairlineWidth, borderColor: "#3f3f48", opacity: pressed ? 0.85 : 1 })}>
      <Text numberOfLines={1} style={{ color: solid ? "#fff" : "#e5e5ec", fontFamily: solid ? fonts.semi : fonts.medium, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}

/* Built when first opened, not at launch (src/tabBar.tsx). */
export default lazyTab(News);
