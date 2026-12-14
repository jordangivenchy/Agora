/* A past discussion, as the site's replay page draws it on a phone
   (components/agora/DebateReplay.tsx): the recording up top with the
   system's controls (and the lock screen's, since the app keeps audio
   going); the motion, then its views and when it went up the way a
   video says it, how long it ran and who watched live; Like, Share and
   Clip this moment; the speakers; the transcript following playback,
   searchable, a tap on a line jumping there; the clips cut from it; the
   discussion thread, where a comment lands on the room's post (made on
   first use) and Open full thread goes to replies and votes; and more
   past discussions to watch next, each with its length, host, views
   and age. A room that wasn't recorded still opens: its transcript and
   its discussion.

   A recording is its host's alone until they post it (the site's
   recording_visibility): anyone else gets the page without the video,
   and the host gets a line saying so with Post it (recordingPost.tsx),
   then Edit once it's up. One the host trimmed plays, and lists, only
   the part they kept. The host can also delete it from here (Delete,
   beside Edit): asked first, then the page says it's gone at once. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEvent, useEventListener } from "expo";
import { ActivityIndicator, Image, Modal, Platform, ScrollView, Share, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import Reanimated, { Easing, Extrapolation, interpolate, runOnJS, useAnimatedRef, useAnimatedStyle, useScrollOffset, useSharedValue, withTiming } from "react-native-reanimated";
import { Pressable } from "../../src/pressable";
import { Img } from "../../src/img";
import { Stack, router, useFocusEffect, useLocalSearchParams, useNavigation, useRoute } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { VideoView } from "expo-video";
import * as ScreenOrientation from "expo-screen-orientation";
import { supabase } from "../../src/supabase";
import { useSession } from "../../src/session";
import { createComment, fetchAvatars, fetchCommunities, timeAgo, type CommentRow, type Community } from "../../src/communities";
import {
  bumpReplayView, ensureDiscussion, fetchDiscussion, fetchDiscussionPlacement, fetchFactChecks, fetchLikes, fetchMoreReplays, fetchReplay, fetchTimeline, fmtClock, fmtDurationLong, publishDiscussion, toggleLike,
  type MoreReplay, type ReplayRoom, type TranscriptLine,
} from "../../src/replay";
import { FACT_CHECK_NOTE, FactCheckCard, FactCheckRow, InlineCheck, MarkedLine } from "../../src/factChecks";
import { checksByLine } from "../../../src/lib/factCheck/inline";
import { VERDICT_COLOR, currentCheck, type FactCheck } from "../../../src/lib/factCheck/verdicts";
import { sampleFactChecks } from "../../../src/lib/factCheck/sample";
import { firstSpeechAt } from "../../../src/lib/recordingStart";
import { deletedNote, expiryLabel } from "../../../src/lib/recordingExpiry";
import { roomLink } from "../../src/roomData";
import { fmtAgo, fmtViews } from "../../src/duration";
import { ReplayCard } from "../../src/replayCard";
import { VerifiedMark } from "../../src/verifiedMark";
import { TOPICS } from "../../src/topics";
import { Avatar } from "../../src/avatar";
import { RichText } from "../../src/richText";
import { ComposerSheet } from "../../src/composer";
import { ClipEditorSheet } from "../../src/clipEditor";
import { ClipTile } from "../../src/clipTile";
import { ReplayControls } from "../../src/replayControls";
import { fetchClips, type ClipTileData } from "../../src/clips";
import { timelineEnd, videoTime, type TimelineSpan } from "../../../src/components/agora/hlsTimeline";
import { showToast } from "../../src/toast";
import { colors, fonts } from "../../src/theme";
import { FloatingBack } from "../../src/floatingBack";
import { usePullToLeave } from "../../src/pullToLeave";
import { dockShowsOn, useDockTargetFor, useReplayDock } from "../../src/replayDock";
import { openListedReplay, replayHint } from "../../src/replayOpen";
import { CommonActions } from "expo-router/react-navigation";
import { Glass } from "../../src/glass";
import { RecordingPostSheet } from "../../src/recordingPost";
import { isPosted } from "../../../src/lib/recordingVisibility";
import { keptLength, playWindow, readTrim, trimRange } from "../../../src/lib/recordingTrim";

const NO_LINES: TranscriptLine[] = [];
const NO_CHECKS: FactCheck[] = [];
const NO_SPANS: TimelineSpan[] = [];
/* How long a recording that is ready to play waits for the moment it
   opens at before starting without it (the site's player waits as long). */
const HOLD_MS = 2500;
/* Made-up states to look at without a host or a trim to hand, as the
   site's replay page has on a dev server (?sample=): in a dev build, or
   a test bundle made with EXPO_PUBLIC_SAMPLES=1. Never in a release. */
const SAMPLES = __DEV__ || process.env.EXPO_PUBLIC_SAMPLES === "1";

const nameOf = (p: { display_name?: string | null; username: string }) => p.display_name?.trim() || p.username;

/* The first match of the search, marked in the line. */
function Marked({ text, query, style }: { text: string; query: string; style: object }) {
  const q = query.trim();
  const at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return <Text style={style}>{text}</Text>;
  return (
    <Text style={style}>
      {text.slice(0, at)}
      <Text style={{ backgroundColor: "#4a3f14", color: "#fff" }}>{text.slice(at, at + q.length)}</Text>
      {text.slice(at + q.length)}
    </Text>
  );
}

function Btn({ icon, label, on, disabled, onPress }: { icon: React.ComponentProps<typeof Ionicons>["name"]; label: string; on?: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ selected: on, disabled }} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, height: 34, paddingHorizontal: 14, borderRadius: 999, backgroundColor: pressed ? "#34343e" : "#2a2a32", borderWidth: 1, borderColor: on ? colors.yellow : "#2a2a32", opacity: disabled ? 0.6 : 1 })}>
      <Ionicons name={icon} size={14} color={on ? colors.yellow : "#e5e5ec"} />
      <Text style={{ color: on ? colors.yellow : "#e5e5ec", fontFamily: fonts.medium, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

/* The description, a few lines until it's opened, as under a video. */
function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 180 || text.split("\n").length > 3;
  return (
    <Pressable onPress={long ? () => setOpen(!open) : undefined} disabled={!long} accessibilityRole={long ? "button" : undefined} accessibilityHint={long ? (open ? "Shows less" : "Shows all of it") : undefined} style={{ marginTop: 14, padding: 12, borderRadius: 14, backgroundColor: "#15151b" }}>
      <View style={!open && long ? { maxHeight: 62, overflow: "hidden" } : undefined}>
        <RichText text={text} style={{ color: "#e6e6ee", fontFamily: fonts.body, fontSize: 13.5, lineHeight: 20 }} />
      </View>
      {long && <Text style={{ color: "#9a9aa6", fontFamily: fonts.semi, fontSize: 12.5, marginTop: 6 }}>{open ? "Show less" : "…more"}</Text>}
    </Pressable>
  );
}

/* The recording's picture over the video while it is on its way, with a
   spinner: the card's own picture when a card opened it, so the tap
   lands on something at once, and not on a black box under the controls
   of a video that isn't there yet. It goes, quickly, as the first moving
   frame arrives. */
function Cover({ on, picture }: { on: boolean; picture: string | null }) {
  const [gone, setGone] = useState(!on);
  if (on && gone) setGone(false);
  const fade = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    if (on) { fade.value = 1; return; }
    fade.value = withTiming(0, { duration: 180, easing: Easing.out(Easing.quad) }, (finished) => { if (finished) runOnJS(setGone)(true); });
  }, [on, fade]);
  const style = useAnimatedStyle(() => ({ opacity: fade.value }));
  if (!on && gone) return null;
  return (
    <Reanimated.View pointerEvents={on ? "auto" : "none"} accessible={on} accessibilityLabel="Loading the recording" style={[StyleSheet.absoluteFill, { backgroundColor: "#000", alignItems: "center", justifyContent: "center" }, style]}>
      <Img uri={picture} style={StyleSheet.absoluteFill} priority="high" />
      <View style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: "#0b0b0d", borderWidth: 1, borderColor: "#2a2a33", alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator color="#fff" />
      </View>
    </Reanimated.View>
  );
}

export default function ReplayScreen() {
  /* `grow`: opened from the small video, so the page grows back out of it. */
  const { id, sample, grow } = useLocalSearchParams<{ id: string; sample?: string; grow?: string }>();
  /* ?sample=factchecks in a dev build: sample checks on this recording's
     moments, to look at the fact-check UI (src/lib/factCheck/sample). */
  const sampleChecks = SAMPLES && sample === "factchecks";
  /* ?sample=pending / unposted: this recording as its host sees it before
     posting it, and as everyone else does. ?sample=ended: the sheet that
     comes up after the live. ?sample=trim: a made-up trim (the second
     and third minutes), to watch the player keep to it. ?sample=host: a
     posted recording as its host sees it (Edit, Delete), without being
     signed in as them, as the site's has. Nothing done in one is saved
     or deleted, and none adds a view. */
  const sampleState = SAMPLES && (sample === "pending" || sample === "unposted" || sample === "ended" || sample === "trim" || sample === "host") ? sample : null;
  const insets = useSafeAreaInsets();
  const { width, height: screenH } = useWindowDimensions();
  const { session } = useSession();
  const uid = session?.user.id ?? null;
  /* What the card that opened this page handed over (src/replayOpen.ts):
     its title and picture show at once, and the recording at the address
     it had starts loading, while the room is read. */
  const [hint] = useState(() => (sampleState ? null : replayHint(id)));
  const [roomRead, setRoom] = useState<ReplayRoom | null | undefined>(undefined);
  /* When its host deleted the recording from this page (the post sheet,
     below). From then on the page shows it gone, whatever is read of the
     room afterwards: a read already on its way, or one from before the
     site has finished clearing it away. Noted with the recording it was:
     a link opened while this page is up turns the page into that other
     recording's (same screen, new id), which is not deleted. */
  const [deletedMark, setDeletedMark] = useState<{ id: string; at: string } | null>(null);
  const deletedHere = deletedMark && deletedMark.id === id ? deletedMark.at : null;
  const room = useMemo<ReplayRoom | null | undefined>(
    () => (roomRead && deletedHere ? { ...roomRead, recording_url: null, has_recording: false, recording_deleted_at: roomRead.recording_deleted_at ?? deletedHere } : roomRead),
    [roomRead, deletedHere],
  );
  /* The room and its transcript have been read once. */
  const [read, setRead] = useState(false);
  const [allLines, setLines] = useState<TranscriptLine[]>([]);
  /* What was checked in the recording: over the picture as each moment
     plays, marked on the seek bar, listed with why and the sources. */
  const [allChecks, setChecks] = useState<FactCheck[]>([]);
  /* The post sheet, opened from here (Post it / Edit). */
  const [postFrom, setPostFrom] = useState<"page" | "ended" | null>(null);
  /* Opened by Delete: the sheet starts on its "Delete this recording?" question. */
  const [postDelete, setPostDelete] = useState(false);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const [checksOpen, setChecksOpen] = useState(false);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [avatars, setAvatars] = useState<Map<string, string | null>>(new Map());
  const [likes, setLikes] = useState<{ count: number; liked: boolean } | null>(null);
  const [likeBusy, setLikeBusy] = useState(false);
  const [views, setViews] = useState<number | null>(null);
  /* The recording's playlist (its clock), with the address it was read at. */
  const [spans, setSpans] = useState<{ url: string; spans: TimelineSpan[] } | null>(null);
  const [query, setQuery] = useState("");
  const [transcriptOpen, setTranscriptOpen] = useState<boolean | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  /* Full screen is ours, not the system player's: over there the only
     controls are AVKit's own, which this page turns off, so the video
     filled the screen with nothing to press and no way out but a drag
     down. The same player and the same controls, on a black screen. */
  const [fullscreen, setFullscreen] = useState(false);
  const [userScrolled, setUserScrolled] = useState(false);
  /* A finger on the seek bar: the page holds still, so a scrub that
     wanders up or down is never a scroll or the pull that shrinks the
     video away (replayControls.tsx). */
  const [scrubbing, setScrubbing] = useState(false);
  const [more, setMore] = useState<MoreReplay[]>([]);
  const [clips, setClips] = useState<ClipTileData[]>([]);
  const [editor, setEditor] = useState<{ at: number } | null>(null);
  const [composing, setComposing] = useState(false);
  const [discussBusy, setDiscussBusy] = useState(false);
  /* A thread is something someone makes, not what commenting does: the
     picker opens on the host's own line under the comments. */
  const [threadPick, setThreadPick] = useState(false);
  const [myCommunities, setMyCommunities] = useState<Community[]>([]);

  const loadComments = useCallback(async (postId: string | null) => {
    if (!postId) { setComments([]); return; }
    const cs = await fetchDiscussion(supabase, postId);
    setComments(cs);
    setAvatars(await fetchAvatars(supabase, cs.map((c) => c.author_id)));
  }, []);
  /* A made-up state over the room that was read (?sample=). */
  const shape = useCallback((got: ReplayRoom | null): ReplayRoom | null => {
    if (got && sampleState === "trim") return { ...got, recording_trim_start: 60, recording_trim_end: 180 };
    if (got && sampleState && sampleState !== "host") return { ...got, recording_visibility: "pending", has_recording: !!got.recording_url, recording_url: sampleState === "unposted" ? null : got.recording_url };
    return got;
  }, [sampleState]);
  const load = useCallback(async () => {
    const checksP = fetchFactChecks(supabase, id).catch(() => [] as FactCheck[]);
    /* The room shows as soon as it is read, and its recording starts
       loading then if no card gave its address; the transcript, which can
       be long, follows. Before, nothing showed until all of it was in. */
    const r = await fetchReplay(supabase, id, (early) => setRoom((cur) => cur ?? shape(early))).catch(() => ({ room: null, lines: [] as TranscriptLine[] }));
    setRoom(shape(r.room));
    setLines(r.lines);
    setRead(true);
    setChecks(sampleChecks ? sampleFactChecks(r.lines, r.room) : await checksP);
    const postId = r.room?.discussion_post_id ?? null;
    await loadComments(postId);
    if (postId) {
      const where = await fetchDiscussionPlacement(supabase, postId).catch(() => null);
      if (where) setRoom((cur) => (cur ? { ...cur, discussion_listed: where.listed, discussion_community: where.community } : cur));
    }
  }, [id, loadComments, sampleChecks, shape]);
  /* Back from the full thread, the discussion shows what was added there. */
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const sampleEnded = sampleState === "ended" && !!room?.recording_url;
  useEffect(() => { if (sampleEnded) setPostFrom("ended"); }, [sampleEnded]);

  const recordingUrl = room?.recording_url ?? null;
  const recorded = !!recordingUrl;
  /* Until the room is read, the address the card had stands in for it. */
  const playUrl = recordingUrl ?? (room === undefined ? hint?.url ?? null : null);
  /* A recording the host hasn't posted (recording_visibility): only they
     get its address (get_debate_replay), and everything timed against it
     waits with it, the transcript and the fact checks. */
  const unposted = !!room && (room.has_recording ?? recorded) && !isPosted(room.recording_visibility);
  const hiddenFromMe = unposted && !recorded;
  /* Trimmed (recordingPost.tsx): the player plays just the part kept,
     and what was said outside it isn't listed. */
  const trimStart = room?.recording_trim_start ?? null;
  const trimEnd = room?.recording_trim_end ?? null;
  const trim = useMemo(() => readTrim(trimStart, trimEnd), [trimStart, trimEnd]);
  const range = useMemo(() => trimRange(trim), [trim]);
  /* The player is the app's (src/replayDock.tsx): this page claims it for
     its room as it opens, and however the page is left (the down arrow,
     a pull down from the top, the phone's Back) the video goes on in the
     small window in the corner, as YouTube's does. Only its × stops it. */
  const dock = useReplayDock();
  const { player, claim, begin, stop, current } = dock;
  const owns = recorded && dock.now?.id === id;
  /* Opened again from the bar: the same watch going on, not a new view. */
  const [resumed] = useState(() => current()?.id === id);
  const viewRef = useRef<VideoView>(null);
  const fsRef = useRef<VideoView>(null);
  const hostName = room?.host ? nameOf(room.host) : hint?.host ?? null;
  const title = room?.motion || hint?.title || "Discussion";
  const item = useMemo(() => (playUrl ? { id, url: playUrl, title, host: hostName, range } : null), [id, playUrl, title, hostName, range]);
  /* Where this page had got to, to take it up again if another replay
     had the player in between. */
  const lastAt = useRef(0);
  const leaving = useRef(false);
  const [claimed, setClaimed] = useState(false);
  /* Claimed on the card's word, before the room was read. */
  const onHint = useRef(false);
  useFocusEffect(useCallback(() => {
    if (!item || leaving.current) return;
    /* Held: it loads now, and begins once the moment it opens at is known (below). */
    if (!claimed) { setClaimed(true); onHint.current = !recordingUrl; claim(item, undefined, { hold: true }); return; }
    /* Back on this page: take it up again where it was, unless another
       replay is still playing in the bar. */
    const cur = current();
    if (!cur || cur.id === id) claim(item, lastAt.current);
  }, [item, claimed, claim, current, id, recordingUrl]));
  /* The room is read and has no recording for this viewer after all
     (deleted or taken down since the card was drawn): what was loading
     on the card's word stops. */
  useEffect(() => {
    if (room === undefined || !onHint.current) return;
    onHint.current = false;
    if (!recordingUrl && current()?.id === id) stop();
  }, [room, recordingUrl, current, id, stop]);
  const navigation = useNavigation();
  useEffect(() => navigation.addListener("beforeRemove", () => { leaving.current = true; }), [navigation]);
  /* The page this one goes back to, where the small video will sit once
     it has gone (replayDock.tsx): none means the tabs. */
  const beneath = (() => {
    const st = navigation.getState() as { index: number; routes: { name: string }[] } | undefined;
    return st && st.index > 0 ? st.routes[st.index - 1]?.name : undefined;
  })();
  const targetFor = useDockTargetFor();
  const route = useRoute();
  /* Another replay has the player (it is in the bar): this one waits behind a play button. */
  const elsewhere = recorded && claimed && !!dock.now && dock.now.id !== id;
  /* Full screen turns with the phone; everywhere else the app is portrait
     (app/_layout.tsx), so closing it puts that back. */
  useEffect(() => {
    if (!fullscreen) return;
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.DEFAULT).catch(() => undefined);
    return () => { void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => undefined); };
  }, [fullscreen]);
  /* A jump in the time is a seek from the player's own controls: the
     transcript follows again, as the site's onSeeking resets it. */
  const lastTime = useRef(0);
  useEventListener(player, "timeUpdate", ({ currentTime: t }) => {
    if (current()?.id !== id) return;
    lastAt.current = t;
    if (Math.abs(t - lastTime.current) > 2.5) setUserScrolled(false);
    lastTime.current = t;
    setCurrentTime(t);
  });
  const { status } = useEvent(player, "statusChange", { status: player.status });
  const playerError = owns && status === "error";

  const roomId = room?.id ?? null;
  const ended = room?.status === "ended";
  useEffect(() => {
    if (!roomId || !ended) return;
    let live = true;
    void fetchLikes(supabase, roomId).then((l) => { if (live) setLikes(l); });
    return () => { live = false; };
  }, [roomId, ended, uid]);
  const bumped = useRef(false);
  useEffect(() => {
    /* Only its host watches an unposted recording: no views until it's up. */
    if (!roomId || !recorded || !ended || bumped.current || resumed || unposted || sampleState) return;
    bumped.current = true;
    void bumpReplayView(supabase, roomId).then((v) => { if (v !== null) setViews(v); });
  }, [roomId, recorded, ended, resumed, unposted, sampleState]);
  const startedAt = room?.recording_started_at ?? null;
  /* Read as soon as there is an address, alongside the room, not after it. */
  useEffect(() => {
    if (!playUrl) return;
    let live = true;
    void fetchTimeline(playUrl).then((t) => { if (live) setSpans({ url: playUrl, spans: t }); });
    return () => { live = false; };
  }, [playUrl]);
  /* The playlist's clock means something only against the stamp the
     transcript is timed from; without that stamp offsets are video time. */
  const timelineRead = !recordingUrl || !startedAt || spans?.url === recordingUrl;
  const timeline = recordingUrl && startedAt && spans?.url === recordingUrl ? spans.spans : NO_SPANS;
  const topicKey = room?.topic_key ?? null;
  useEffect(() => {
    if (!roomId) return;
    let live = true;
    void fetchMoreReplays(supabase, roomId, topicKey).then((m) => { if (live) setMore(m); });
    return () => { live = false; };
  }, [roomId, topicKey]);
  useEffect(() => {
    if (typeof id !== "string") return;
    void fetchClips(supabase, { limit: 24 }).then((rows) => setClips(rows.filter((c) => c.room_id === id)));
  }, [id, editor]);

  /* ── The transcript, following playback ── */
  const startedAtMs = startedAt ? Date.parse(startedAt) : NaN;
  const videoOffset = useCallback((sec: number) => videoTime(timeline, startedAtMs, sec), [timeline, startedAtMs]);
  const inTrim = useCallback((sec: number) => {
    if (!trim) return true;
    const t = videoOffset(sec);
    return t >= (trim.start ?? 0) - 1 && (trim.end === null || t <= trim.end + 1);
  }, [trim, videoOffset]);
  const lines = useMemo(
    () => (hiddenFromMe || deletedHere ? NO_LINES : trim ? allLines.filter((l) => l.offset_seconds === null || inTrim(l.offset_seconds)) : allLines),
    [hiddenFromMe, deletedHere, trim, allLines, inTrim],
  );
  const checks = useMemo(
    () => (hiddenFromMe || deletedHere ? NO_CHECKS : trim ? allChecks.filter((c) => inTrim(c.offset_seconds)) : allChecks),
    [hiddenFromMe, deletedHere, trim, allChecks, inTrim],
  );
  /* Open where someone first speaks (src/lib/recordingStart), not on the
     quiet while people get set up; the quiet start is still there to
     scrub back to. Without the playlist's clock an offset is only roughly
     video time, so it takes the room, its transcript and the playlist.

     The player has been loading all the while, held still under the
     recording's picture (replayDock.tsx, `hold`): it begins here, at that
     moment, once those are read, so it never starts at 0:00 and then
     jumps and stalls. If they take longer than HOLD_MS after the video is
     ready, it begins without them and makes the one jump forward when
     they do arrive. Once per recording, only on the player this page has
     claimed, and never on a recording picked up mid-watch from the small
     floating video. */
  const openAt = useMemo(() => (timeline.length ? firstSpeechAt(lines, videoOffset) : null), [timeline, lines, videoOffset]);
  const settled = read && timelineRead;
  /* Inside the part kept, when it was trimmed: otherwise it opens at that part's start. */
  const inside = openAt !== null && openAt > (trim?.start ?? 0) && (trim?.end == null || openAt < trim.end);
  const beginAt = inside ? openAt : range && range.start > 0 ? range.start : undefined;
  const begun = useRef<string | null>(null);
  const exact = useRef<string | null>(null);
  useEffect(() => {
    if (!owns || resumed || !recordingUrl) return;
    if (begun.current !== recordingUrl) {
      const start = () => {
        begun.current = recordingUrl;
        if (settled) exact.current = recordingUrl;
        begin(id, beginAt);
      };
      if (settled) { start(); return; }
      if (status !== "readyToPlay") return;
      const timer = setTimeout(start, HOLD_MS);
      return () => clearTimeout(timer);
    }
    if (settled && exact.current !== recordingUrl) {
      exact.current = recordingUrl;
      if (inside) begin(id, beginAt);
    }
  }, [owns, resumed, recordingUrl, settled, status, inside, beginAt, begin, id]);
  /* Left before it began (a quick Back while it loaded): the small video
     starts it, where this page would have. Held on the card's word alone,
     the room never read, it stops: nothing says yet which part of it
     plays (a trim), or that it still may. */
  const left = useRef<{ url: string | null; beginAt: number | undefined }>({ url: null, beginAt: undefined });
  left.current = { url: recordingUrl, beginAt };
  useEffect(() => () => {
    if (resumed || current()?.id !== id) return;
    const l = left.current;
    if (l.url) { if (begun.current !== l.url) begin(id, l.beginAt); }
    else if (onHint.current) stop();
  }, [resumed, current, id, begin, stop]);
  /* A line timed past the end of the video has nothing to play (an early
     transcript stretched its times past the audio). */
  const videoEnd = timelineEnd(timeline);
  const playable = useCallback((sec: number) => videoEnd === null || videoOffset(sec) < videoEnd - 0.5, [videoEnd, videoOffset]);
  /* Each fact check under the transcript line it was said in. */
  const checksOnLine = useMemo(() => checksByLine(lines, checks), [lines, checks]);
  const seekable = lines.some((l) => l.offset_seconds !== null);
  const currentId = useMemo(() => {
    if (!seekable || !recorded) return null;
    let found: string | null = null;
    for (const l of lines) {
      if (l.offset_seconds === null) continue;
      if (videoOffset(l.offset_seconds) <= currentTime + 0.5) found = l.id;
      else break;
    }
    return found;
  }, [lines, currentTime, seekable, recorded, videoOffset]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return lines;
    return lines.filter((l) => l.content.toLowerCase().includes(q) || nameOf(l).toLowerCase().includes(q) || l.username.toLowerCase().includes(q));
  }, [lines, query]);
  const boxRef = useRef<ScrollView>(null);
  const linePos = useRef(new Map<string, { y: number; h: number }>());
  const [boxH, setBoxH] = useState(0);
  useEffect(() => {
    if (!currentId || userScrolled || query) return;
    const pos = linePos.current.get(currentId);
    if (!pos || !boxH) return;
    boxRef.current?.scrollTo({ y: Math.max(0, pos.y - boxH / 2 + pos.h / 2), animated: true });
  }, [currentId, userScrolled, query, boxH]);
  /* A drag through the transcript stops it following playback; it follows
     again after a few quiet seconds while the video plays, so it never
     stays behind the speech. */
  const followTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrolledByHand = useCallback(() => {
    setUserScrolled(true);
    if (followTimer.current) clearTimeout(followTimer.current);
    const rest = () => {
      if (player.playing) setUserScrolled(false);
      else followTimer.current = setTimeout(rest, 4000);
    };
    followTimer.current = setTimeout(rest, 6000);
  }, [player]);
  useEffect(() => () => { if (followTimer.current) clearTimeout(followTimer.current); }, []);
  const seekTo = (sec: number) => {
    const at = Math.max(trim?.start ?? 0, videoOffset(sec) - 1);
    setUserScrolled(false);
    if (!owns) { if (item) claim(item, at); return; }
    player.currentTime = at;
    player.play();
  };

  /* ── Fact checks, following playback the same way ── */
  const liveCheck = useMemo(() => (recorded ? currentCheck(checks, currentTime, videoOffset) : null), [checks, currentTime, videoOffset, recorded]);
  const shownCheck = liveCheck && !dismissed.has(liveCheck.id) && !playerError ? liveCheck : null;
  const marks = useMemo(() => checks.map((c) => ({ at: videoOffset(c.offset_seconds), color: VERDICT_COLOR[c.verdict] })), [checks, videoOffset]);
  const nameFor = (uid: string | null): string => {
    if (!uid) return "A speaker";
    const p = room?.speakers.find((s) => s.id === uid) ?? (room?.host?.id === uid ? room.host : null);
    if (p) return nameOf(p);
    const l = lines.find((x) => x.user_id === uid);
    return l ? nameOf(l) : "A speaker";
  };
  /* The card opens the list where it is: out of full screen, the list
     open, the page scrolled to it. */
  const pageRef = useAnimatedRef<Reanimated.ScrollView>();
  const checksY = useRef(0);
  const openChecks = () => {
    setFullscreen(false);
    setChecksOpen(true);
    setTimeout(() => pageRef.current?.scrollTo({ y: Math.max(0, checksY.current - 80), animated: true }), 120);
  };
  const checkBox = useRef<ScrollView>(null);
  const checkPos = useRef(new Map<string, { y: number; h: number }>());
  const [checkBoxH, setCheckBoxH] = useState(0);
  const liveId = liveCheck?.id ?? null;
  useEffect(() => {
    if (!liveId || !checksOpen) return;
    const pos = checkPos.current.get(liveId);
    if (!pos || !checkBoxH) return;
    checkBox.current?.scrollTo({ y: Math.max(0, pos.y - checkBoxH / 2 + pos.h / 2), animated: true });
  }, [liveId, checksOpen, checkBoxH]);

  const like = async () => {
    if (!roomId || likeBusy) return;
    if (!uid) { router.push("/sign-in"); return; }
    setLikeBusy(true);
    try { setLikes(await toggleLike(supabase, roomId)); }
    catch (e) { showToast(e instanceof Error ? e.message : "Couldn't like it."); }
    finally { setLikeBusy(false); }
  };
  const share = () => {
    if (!room) return;
    const url = roomLink(room);
    void Share.share(Platform.OS === "ios" ? { url } : { message: url }).catch(() => undefined);
  };
  /* The thread, once there is one. */
  const openThread = () => {
    if (room?.discussion_post_id) router.push({ pathname: "/posts/[id]", params: { id: room.discussion_post_id } });
  };
  const openThreadPicker = () => {
    if (!uid) { router.push("/sign-in"); return; }
    setThreadPick(true);
    void fetchCommunities(supabase, uid).then((list) => setMyCommunities(list.filter((c) => c.joined && c.kind !== "profile")), () => undefined);
  };
  const makeThread = async (communityId: string) => {
    if (!room) return;
    setDiscussBusy(true);
    try {
      const postId = await publishDiscussion(supabase, room.id, communityId);
      const name = myCommunities.find((c) => c.id === communityId)?.name ?? null;
      setRoom((r) => (r ? { ...r, discussion_post_id: postId, discussion_listed: true, discussion_community: name } : r));
      setThreadPick(false);
      showToast(name ? `It's a thread in ${name} now.` : "It's a thread now.");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Couldn't make the thread.");
    } finally {
      setDiscussBusy(false);
    }
  };

  const videoH = Math.round((width * 9) / 16);
  /* The solid title bar takes over once the video has scrolled away, as the community and profile pages do. */
  const BAR = insets.top + 44;
  /* Reanimated follows the page's scroll (its timed parts run at the
     phone's 120 Hz: sheetModal.tsx has why); the page's own onScroll
     still goes to the pull (pullToLeave.ts). */
  const scrollY = useScrollOffset(pageRef);
  /* ── Coming and going, as YouTube's watch page does (Jordan, 2026-12-06:
     "i want youtubes swipe down, ours is jump and doesnt shrink into the
     bottom right", then why it came up from the bottom and dipped to
     black). This page is a see-through layer over the app (app/_layout.tsx:
     transparentModal, no stock animation), so the page under it is drawn
     all the while; it draws its own backdrop.

     Leaving: pulled down from the top, the video comes away with the
     finger, shrinking toward the corner where the small video sits
     (replayDock.tsx), while the backdrop thins and the page under it shows
     through. Let go past the line, or flick it, and it finishes the trip,
     hands off to the small video already in that very spot, and goes
     without a stock animation, so nothing jumps; short of the line it
     springs back. The down arrow does the same from rest.

     Opening another page from here (a profile, a thread, a clip): it is
     pushed under this layer, so the video shrinks into that page's corner
     the same way and this page then takes itself out of the stack, as
     YouTube minimises its player to open a channel. Another recording
     replaces this one in place (the "More" cards).

     Opening from the small video (`grow`): the same, run backwards.

     It is all driven by the page's own stretch past the top (scrollY), so
     no gesture of ours fights the seek bar or the scroll. The video's
     place: x moves by p·(cx1 − cx0); y by p·(scrollY + cy1 − cy0), which
     follows the finger at first (the stretch carries the page down) and
     lands on the corner at p = 1; the scale goes from 1 to the small
     video's width. */
  /* How far past the top the video reaches the corner, and how much of
     that does nothing at all, so a bounce at the top or a small tug
     doesn't start it (Jordan, 2026-12-06: "the drag might be too
     sensitive"). */
  const PULL_FULL = 230;
  const DEAD = 24;
  /* Opened from the small video, with it still playing this recording. */
  const growing = useRef(grow === "1" && resumed);
  const [pulling, setPulling] = useState(false);
  const [committing, setCommitting] = useState(growing.current);
  const pullingRef = useRef(false);
  const overNow = useRef(0);
  /* p, 0 (in place) to 1 (in the corner): the pull's while the finger has
     it, then the timed run's (commitP) once letting go commits. */
  const commitP = useSharedValue(growing.current ? 1 : 0);
  /* Where the video lands: the corner on the page under this one, or on a page just opened over it. */
  const [landingOn, setLandingOn] = useState<string | null>(null);
  const landing = targetFor(landingOn ?? beneath);
  const cx0 = width / 2;
  const cy0 = insets.top + videoH / 2;
  const cx1 = landing.x + landing.w / 2;
  const cy1 = landing.y + landing.h / 2;
  const away = pulling || committing;
  /* Before the room has loaded, the video the small player was showing stands in. */
  const early = room === undefined && dock.now?.id === id && !!dock.now?.url;
  const ownsVideo = (recorded || early) && dock.now?.id === id;
  /* On its way: the room still being read, or its recording loaded and
     not yet moving. The recording's picture covers the video meanwhile,
     with a spinner, and the controls wait with it (they used to stand on
     a black box). Not over one already playing (opened again from the
     small video), nor one that waits behind its play button. */
  const moving = dock.now?.id === id && dock.started;
  const onItsWay = !moving && (room === undefined || (recorded && (!claimed || dock.now?.id === id)));
  const picture = hint?.picture ?? (room ? room.thumbnail_url || room.host?.avatar_url || null : null);
  const endScale = landing.w / width;
  const shrinkStyle = useAnimatedStyle(() => {
    if (!ownsVideo) return { transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }] };
    const p = committing ? commitP.value : interpolate(scrollY.value, [-PULL_FULL, -DEAD, 0], [1, 0, 0], Extrapolation.CLAMP);
    return { transform: [{ translateX: p * (cx1 - cx0) }, { translateY: p * (scrollY.value + cy1 - cy0) }, { scale: 1 + (endScale - 1) * p }] };
  });
  /* The page's words go first; the backdrop thins all the way, showing the page under it. */
  const restStyle = useAnimatedStyle(() => {
    const p = committing ? commitP.value : interpolate(scrollY.value, [-PULL_FULL, -DEAD, 0], [1, 0, 0], Extrapolation.CLAMP);
    return { opacity: interpolate(p, [0, 0.25], [1, 0], Extrapolation.CLAMP) };
  });
  const backdropStyle = useAnimatedStyle(() => {
    const p = committing ? commitP.value : interpolate(scrollY.value, [-PULL_FULL, -DEAD, 0], [1, 0, 0], Extrapolation.CLAMP);
    return { opacity: interpolate(p, [0, 0.85], [1, 0], Extrapolation.CLAMP) };
  });
  const ownsRef = useRef(ownsVideo);
  ownsRef.current = ownsVideo;
  const goBack = useCallback(() => (router.canGoBack() ? router.back() : router.navigate("/")), []);
  const { handOff, setArriving } = dock;
  /* Set once this page is on its way out, so nothing starts it again. */
  const exiting = useRef(false);
  const removeSelf = useCallback(() => {
    exiting.current = true;
    const st = navigation.getState() as unknown as { index: number; routes: { key: string }[] } | undefined;
    if (!st) return;
    const routes = st.routes.filter((r) => r.key !== route.key);
    if (routes.length === st.routes.length) return;
    navigation.dispatch(CommonActions.reset({ ...(st as object), routes, index: routes.length - 1 } as never));
  }, [navigation, route.key]);
  const shrinkAway = useCallback(() => {
    if (exiting.current) return;
    /* Not this page's video playing (or none): just go back. */
    if (!ownsRef.current) { exiting.current = true; goBack(); return; }
    exiting.current = true;
    const from = Math.min(1, Math.max(0, (overNow.current - DEAD) / (PULL_FULL - DEAD)));
    commitP.value = from;
    setCommitting(true);
    setArriving(true);
    const landed = () => { handOff(); goBack(); };
    commitP.value = withTiming(1, { duration: Math.round(90 + 260 * (1 - from)), easing: Easing.out(Easing.cubic) }, () => { runOnJS(landed)(); });
  }, [goBack, commitP, handOff, setArriving]);
  /* Grown back out of the small video: run the shrink backwards, once. */
  useEffect(() => {
    if (!growing.current) return;
    growing.current = false;
    commitP.value = withTiming(0, { duration: 320, easing: Easing.out(Easing.cubic) }, () => { runOnJS(setCommitting)(false); });
  }, [commitP]);
  /* Opening another page from here, YouTube's way: the video shrinks into
     the corner of the page under this one, this page steps away (the small
     video takes over there), and only then does the new page open, in the
     ordinary way. While this page is in front it takes over the app's
     router (every link here goes through router.push / navigate); a page
     opened over a see-through one would otherwise rise over it like a
     sheet and hide the shrink. */
  const leaveThen = useCallback((run: () => void) => {
    if (exiting.current) { run(); return; }
    exiting.current = true;
    if (!ownsRef.current) { goBack(); setTimeout(run, 30); return; }
    commitP.value = 0;
    setCommitting(true);
    setArriving(true);
    const landed = () => { handOff(); goBack(); setTimeout(run, 30); };
    commitP.value = withTiming(1, { duration: 280, easing: Easing.out(Easing.cubic) }, () => { runOnJS(landed)(); });
  }, [goBack, commitP, handOff, setArriving]);
  useFocusEffect(useCallback(() => {
    type Go = (...args: unknown[]) => void;
    const r = router as unknown as { push: Go; navigate: Go };
    const orig = { push: r.push, navigate: r.navigate };
    const wrap = (fn: Go): Go => (...args) => (exiting.current ? fn(...args) : leaveThen(() => fn(...args)));
    r.push = wrap(orig.push);
    r.navigate = wrap(orig.navigate);
    return () => { r.push = orig.push; r.navigate = orig.navigate; };
  }, [leaveThen]));
  /* A safety net, for a page opened some other way: it lands over this layer; shrink into its corner, then step out from under it. */
  useEffect(() => navigation.addListener("blur", () => {
    if (exiting.current) return;
    const st = navigation.getState() as unknown as { index: number; routes: { key: string; name: string }[] } | undefined;
    const top = st?.routes[st.index];
    if (!top || top.key === route.key) return;
    if (!ownsRef.current || top.name === "replay/[id]" || !dockShowsOn(top.name)) { removeSelf(); return; }
    exiting.current = true;
    setLandingOn(top.name);
    commitP.value = 0;
    setCommitting(true);
    setArriving(true);
    const landed = () => { handOff(); removeSelf(); };
    commitP.value = withTiming(1, { duration: 300, easing: Easing.out(Easing.cubic) }, () => { runOnJS(landed)(); });
  }), [navigation, route.key, removeSelf, commitP, handOff, setArriving]);
  const pull = usePullToLeave("/", {
    at: 110,
    leave: shrinkAway,
    onPull: (over) => {
      overNow.current = over;
      const on = over > DEAD;
      if (on !== pullingRef.current) { pullingRef.current = on; setPulling(on); }
    },
  });
  const barFrom = insets.top + videoH - BAR;
  const barStyle = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.value, [barFrom - 24, barFrom], [0, 1], Extrapolation.CLAMP) }));
  const host = room?.host ?? null;
  const topic = TOPICS.find((t) => t.key === room?.topic_key) ?? null;
  const startMs = room?.recording_started_at ?? room?.started_at ?? null;
  const endMs = room?.recording_ended_at ?? room?.ended_at ?? null;
  const fullMs = startMs && endMs ? new Date(endMs).getTime() - new Date(startMs).getTime() : null;
  /* A trimmed recording is as long as the part kept. */
  const keptMs = !trim || !recorded
    ? fullMs
    : videoEnd !== null
      ? keptLength(trim, videoEnd) * 1000
      : fullMs !== null
        ? Math.max(0, (trim.end !== null ? trim.end * 1000 : fullMs) - (trim.start ?? 0) * 1000)
        : null;
  const durationLabel = keptMs !== null ? fmtDurationLong(keptMs) : null;
  const when = room ? room.ended_at ?? room.started_at ?? room.created_at : null;
  /* The count read with the room, until this watch's bump brings the new total. */
  const shownViews = views ?? room?.replay_views ?? null;
  const hasTranscript = lines.length > 0;
  const deleted = !recorded && !!room?.recording_deleted_at;
  const expiry = recorded ? expiryLabel(room?.recording_expires_at) : null;
  /* The transcript waits behind its row, as on YouTube, until it is opened. */
  const showTranscript = transcriptOpen ?? false;
  const people = room ? (room.speakers.length ? room.speakers : host ? [{ ...host, role: "host" as const, side: null }] : []) : [];
  const count = room?.discussion_comment_count ?? 0;
  const canHost = !!uid && !!room && room.host?.id === uid;
  /* Who gets the host's Edit and Delete: the host, or anyone in a
     made-up state that shows the page as its host sees it (?sample=),
     where the sheet saves and deletes nothing (its `dry`). */
  const asHost = canHost || sampleState === "host" || sampleState === "pending" || sampleState === "ended";
  /* The post sheet has a player of its own: this one waits. */
  const openPost = () => {
    if (owns) player.pause();
    setFullscreen(false);
    setPostDelete(false);
    setPostFrom("page");
  };
  /* The same sheet, straight on its "Delete this recording?" question. */
  const openDelete = () => {
    if (owns) player.pause();
    setFullscreen(false);
    setPostDelete(true);
    setPostFrom("page");
  };
  /* Deleted, for good (the sheet, once the site has answered; in a
     made-up state, only here on screen). The page says so where the
     video was, at once; the transcript, fact checks and clips that went
     with it leave the page too; and the app's player lets go of it, so
     it doesn't play on here or in the small video. */
  const onDeleted = () => {
    setDeletedMark({ id, at: new Date().toISOString() });
    setEditor(null);
    if (current()?.id === id) stop();
    if (postFrom === "page") showToast("Recording deleted");
  };
  /* What the clip editor may reach: the part that plays. */
  const clipWindow = playWindow(range, player.duration || 0);
  const boxMax = Math.min(Math.round(screenH * 0.5), 460);
  const label = (t: string) => <Text style={{ color: "#9a9aa6", fontFamily: fonts.semi, fontSize: 12, letterSpacing: 1.2 }}>{t.toUpperCase()}</Text>;
  const metaText = { color: "#9a9aa6", fontFamily: fonts.body, fontSize: 12.5 } as const;

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: false }} />
      {/* The page's own backdrop: it thins as the video goes to the corner, showing the page under this layer. */}
      <Reanimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }, backdropStyle]} />
      <Reanimated.ScrollView
        ref={pageRef}
        contentContainerStyle={{ paddingBottom: 40 + insets.bottom }}
        keyboardShouldPersistTaps="handled"
        onScroll={pull.onScroll}
        onScrollEndDrag={pull.onScrollEndDrag}
        /* No scroll bar, as on YouTube's watch page: it flashed at the edge as the video came away. */
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        scrollEnabled={!scrubbing}
      >
        <Reanimated.View style={[{ height: insets.top, backgroundColor: "#000" }, restStyle]} />
        {/* The video shrinks toward the corner over everything else here. */}
        <Reanimated.View style={[{ backgroundColor: "#000", zIndex: ownsVideo ? 3 : 0 }, shrinkStyle]}>
          {recorded || early || room === undefined ? (
            <View>
              {fullscreen || !ownsVideo ? (
                <View style={{ width, height: videoH, backgroundColor: "#000" }} />
              ) : (
                /* No Live Text: paused over the recording's watermark, iOS put its
                   own text button under our full-screen one. */
                <VideoView ref={viewRef} player={player} style={{ width, height: videoH }} nativeControls={false} fullscreenOptions={{ enable: false }} allowsPictureInPicture allowsVideoFrameAnalysis={false} contentFit="contain" />
              )}
              {elsewhere && (
                <Pressable onPress={() => { if (item) claim(item, lastAt.current); }} accessibilityLabel="Play this recording here" style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
                  <Glass fallback="#0e0e11" fallbackStyle={{ borderWidth: 1, borderColor: "#2a2a33" }} interactive style={{ width: 58, height: 58, borderRadius: 29, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                    <Ionicons name="play" size={26} color="#fff" style={{ marginLeft: 3 }} />
                  </Glass>
                </Pressable>
              )}
              {owns && moving && !playerError && !fullscreen && !away && (
                <ReplayControls player={player} viewRef={viewRef} currentTime={currentTime} range={range} onSeek={() => setUserScrolled(false)} onScrub={setScrubbing} onFullscreen={() => setFullscreen(true)} marks={marks} />
              )}
              {owns && moving && shownCheck && !fullscreen && !away && (
                /* Under the top row (the down arrow on the left, the tools on
                   the right, 6–42 pt down the video), the video's width. */
                <View pointerEvents="box-none" style={{ position: "absolute", top: 50, left: 8, right: 8 }}>
                  <FactCheckCard key={shownCheck.id} check={shownCheck} speaker={nameFor(shownCheck.speaker_id)} onOpen={openChecks} onClose={() => setDismissed((d) => new Set(d).add(shownCheck.id))} />
                </View>
              )}
              <Cover on={onItsWay && !playerError} picture={picture} />
              {playerError && (
                <View style={[StyleSheet.absoluteFill, { backgroundColor: "#050507", alignItems: "center", justifyContent: "center", padding: 20 }]}>
                  <Text style={{ color: "#c9c9d4", fontFamily: fonts.body, fontSize: 13, textAlign: "center", lineHeight: 19 }}>This recording couldn't be loaded. It may still be finalizing — try again in a minute.</Text>
                </View>
              )}
            </View>
          ) : (
            <View style={{ width, height: videoH, alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 28, backgroundColor: "#111118" }}>
              {!room ? (
                <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 13 }}>This discussion isn't available.</Text>
              ) : (
                <>
                  {host && <Avatar url={host.avatar_url} name={host.username} size={56} />}
                  <Text style={{ color: "#e5e5ec", fontFamily: fonts.semi, fontSize: 16, textAlign: "center" }}>{hiddenFromMe ? "The host hasn't posted the recording yet" : deleted ? "The recording has been deleted" : "This discussion wasn't recorded"}</Text>
                  <Text style={{ color: "#8b8b94", fontFamily: fonts.body, fontSize: 13, lineHeight: 18, textAlign: "center" }}>
                    {hiddenFromMe ? "The discussion is still open." : deleted ? deletedNote(room.recording_deleted_at, room.ended_at) : hasTranscript ? "The host didn't stream it, but the stage transcript is here — and the discussion is open." : "The host didn't stream it, and no transcript was captured. The discussion is still open."}
                  </Text>
                </>
              )}
            </View>
          )}
        </Reanimated.View>

        {/* Everything under the video fades first as it goes. */}
        <Reanimated.View style={restStyle}>
        {/* The card's title, where the room's will be, until the room is read. */}
        {room === undefined && !!hint?.title && (
          <View style={{ paddingHorizontal: 20, paddingTop: 16 }}>
            <Text style={{ color: colors.text, fontFamily: fonts.title, fontSize: 22, lineHeight: 28, letterSpacing: -0.3 }}>{hint.title}</Text>
          </View>
        )}
        {room && (
          <View style={{ paddingHorizontal: 20, paddingTop: 16 }}>
            {/* The host's own recording, not up yet: only they see it, and
                this is where they put it up. */}
            {unposted && recorded && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 14, paddingVertical: 10, paddingLeft: 12, paddingRight: 10, borderRadius: 14, backgroundColor: "#15151b", borderWidth: StyleSheet.hairlineWidth, borderColor: "#2c2c34" }}>
                <Ionicons name="lock-closed" size={14} color="#c9c9d4" />
                <Text style={{ flex: 1, color: "#c9c9d4", fontFamily: fonts.body, fontSize: 13, lineHeight: 18 }}>
                  {room.recording_visibility === "private" ? "You kept this recording private: only you can see it." : "Only you can see this recording until you post it."}
                </Text>
                <Pressable onPress={openPost} accessibilityRole="button" style={({ pressed }) => ({ height: 34, paddingHorizontal: 16, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? "#ffc22e" : colors.yellow })}>
                  <Text style={{ color: colors.ink, fontFamily: fonts.bold, fontSize: 13 }}>Post it</Text>
                </Pressable>
              </View>
            )}
            <Text style={{ color: colors.text, fontFamily: fonts.title, fontSize: 22, lineHeight: 28, letterSpacing: -0.3 }}>{room.motion || "Discussion"}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 6, marginTop: 10 }}>
              {/* Views and when it went up come first, the way a video
                  says it; the exact day is what a screen reader hears. */}
              {when && (
                <Text style={metaText} accessibilityLabel={`${recorded && shownViews !== null ? `${fmtViews(shownViews)}, ` : ""}${new Date(when).toLocaleDateString([], { year: "numeric", month: "long", day: "numeric" })}`}>
                  {recorded && shownViews !== null ? `${fmtViews(shownViews)} · ` : ""}{fmtAgo(when)}
                </Text>
              )}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: recorded ? "#9a9aa6" : "#6b6b78" }} />
                <Text style={metaText}>{recorded || hiddenFromMe ? "Past discussion" : deleted ? "Recording deleted" : "Ended · no recording"}</Text>
              </View>
              {topic && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: topic.color, backgroundColor: "#15151b" }}>
                  <Ionicons name={topic.icon} size={12} color={topic.color} />
                  <Text style={{ color: "#c9c9d4", fontFamily: fonts.body, fontSize: 12 }}>{topic.label}</Text>
                </View>
              )}
              {durationLabel && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  {recorded && <Ionicons name="videocam-outline" size={13} color="#9a9aa6" />}
                  <Text style={metaText}>{recorded ? `Recorded · ${durationLabel}` : `Lasted ${durationLabel}`}</Text>
                </View>
              )}
              {expiry && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }} accessibilityLabel={`${expiry}. Recordings are deleted 30 days after the discussion ends.`}>
                  <Ionicons name="hourglass-outline" size={12} color="#9a9aa6" />
                  <Text style={metaText}>{expiry}</Text>
                </View>
              )}
              {!!room.viewer_count && <Text style={metaText}>{room.viewer_count} watched live</Text>}
            </View>

            {people.length > 0 && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
                {people.map((p) => {
                  const side = p.side ? p.side.toLowerCase() : null;
                  const role = p.role === "host" ? "Host" : p.role === "cohost" ? "Co-host" : side ? side.toUpperCase() : "Speaker";
                  return (
                    <Pressable key={p.id} onPress={() => router.push({ pathname: "/u/[username]", params: { username: p.username } })} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 5, paddingLeft: 6, paddingRight: 12, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: "#2c2c34", backgroundColor: pressed ? "#1f1f26" : "#15151b" })}>
                      <Avatar url={p.avatar_url} name={p.username} size={22} />
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                        <Text style={{ color: "#e5e5ec", fontFamily: fonts.body, fontSize: 13 }}>{nameOf(p)}</Text>
                        <VerifiedMark id={p.id} username={p.username} size={13} />
                      </View>
                      <Text style={{ color: side === "pro" ? "#4ade80" : side === "con" ? "#f87171" : "#8b8b94", fontFamily: fonts.semi, fontSize: 10, letterSpacing: 1 }}>{role.toUpperCase()}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}

            {/* What you can do with it, under who was in it: the meta
                reads as one block, these are the buttons. */}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 14, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth, borderColor: "#26262e" }}>
              {likes && <Btn icon={likes.liked ? "thumbs-up" : "thumbs-up-outline"} label={likes.count > 0 ? String(likes.count) : "Like"} on={likes.liked} disabled={likeBusy} onPress={() => void like()} />}
              <Btn icon="share-outline" label="Share" onPress={share} />
              {owns && <Btn icon="cut-outline" label="Clip this moment" onPress={() => { player.pause(); setEditor({ at: player.currentTime }); }} />}
              {/* The host changes what's posted: title, description, trim,
                  and whether it shows the audience. */}
              {recorded && !unposted && asHost && <Btn icon="pencil-outline" label="Edit" onPress={openPost} />}
              {/* And deletes it, posted or not, from where they'd look
                  for that: it asks first (the post sheet's question). */}
              {recorded && asHost && <Btn icon="trash-outline" label="Delete" onPress={openDelete} />}
            </View>

            {/* What the host said about it, under the buttons as under a video. */}
            {!!room.about?.trim() && <Description text={room.about.trim()} />}

            {checks.length > 0 && (
              <View onLayout={(e) => { checksY.current = e.nativeEvent.layout.y; }} style={{ marginTop: 18, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: "#2c2c34", backgroundColor: "#121217", overflow: "hidden" }}>
                <Pressable
                  onPress={() => setChecksOpen(!checksOpen)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: checksOpen }}
                  accessibilityLabel={checksOpen ? "Hide the fact checks" : "Show the fact checks"}
                  style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: checksOpen ? StyleSheet.hairlineWidth : 0, borderColor: "#2c2c34" }}
                >
                  <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
                    {label(`Fact checks · ${checks.length}`)}
                    {/* One dot a verdict, in the order they come. */}
                    <View style={{ flexDirection: "row", gap: 3 }}>
                      {checks.slice(0, 12).map((c) => <View key={c.id} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: VERDICT_COLOR[c.verdict] }} />)}
                    </View>
                  </View>
                  <Ionicons name={checksOpen ? "chevron-up" : "chevron-down"} size={16} color="#9a9aa6" />
                </Pressable>
                {checksOpen && (
                  <>
                    <ScrollView ref={checkBox} style={{ maxHeight: boxMax }} nestedScrollEnabled onLayout={(e) => setCheckBoxH(e.nativeEvent.layout.height)} contentContainerStyle={{ paddingVertical: 2 }}>
                      {checks.map((c) => (
                        <FactCheckRow
                          key={c.id}
                          check={c}
                          speaker={nameFor(c.speaker_id)}
                          time={fmtClock(videoOffset(c.offset_seconds))}
                          current={c.id === liveId}
                          onSeek={recorded && !playerError && playable(c.offset_seconds) ? () => seekTo(c.offset_seconds) : undefined}
                          onLayout={(y, h) => checkPos.current.set(c.id, { y, h })}
                        />
                      ))}
                    </ScrollView>
                    <Text style={{ color: "#7f7f89", fontFamily: fonts.body, fontSize: 11.5, lineHeight: 16, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: "#2c2c34" }}>{FACT_CHECK_NOTE}</Text>
                  </>
                )}
              </View>
            )}

            <View style={{ marginTop: checks.length > 0 ? 12 : 18, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: "#2c2c34", backgroundColor: "#121217", overflow: "hidden" }}>
              <Pressable
                onPress={() => setTranscriptOpen(!showTranscript)}
                accessibilityRole="button"
                accessibilityState={{ expanded: showTranscript }}
                accessibilityLabel={showTranscript ? "Hide the transcript" : "Show the transcript"}
                style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: showTranscript ? StyleSheet.hairlineWidth : 0, borderColor: "#2c2c34" }}
              >
                <View style={{ flex: 1 }}>{label(`Transcript${lines.length ? ` · ${lines.length}` : ""}`)}</View>
                <Ionicons name={showTranscript ? "chevron-up" : "chevron-down"} size={16} color="#9a9aa6" />
              </Pressable>
              {showTranscript && hasTranscript && (
                <View style={{ paddingHorizontal: 12, paddingTop: 10, paddingBottom: 4 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 9, height: 34, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: "#2c2c34", backgroundColor: "#17171d" }}>
                    <Ionicons name="search" size={13} color="#9a9aa6" />
                    <TextInput value={query} onChangeText={setQuery} placeholder="Search the transcript" placeholderTextColor="#7f7f89" accessibilityLabel="Search the transcript" autoCorrect={false} autoCapitalize="none" returnKeyType="search" style={{ flex: 1, color: "#e5e5ec", fontFamily: fonts.body, fontSize: 12.5, paddingVertical: 0 }} />
                    {!!query && <Pressable onPress={() => setQuery("")} hitSlop={8} accessibilityLabel="Clear the search"><Ionicons name="close-circle" size={14} color="#7f7f89" /></Pressable>}
                  </View>
                </View>
              )}
              {/* Shut, it is only its row, with or without lines behind it (Jordan, 2026-12-07: "transcript should be collapsed"). */}
              {!showTranscript ? null : !hasTranscript ? (
                <Text style={{ color: "#8b8b94", fontFamily: fonts.body, fontSize: 13, lineHeight: 19, textAlign: "center", paddingVertical: 22, paddingHorizontal: 18 }}>No transcript for this discussion.{"\n"}Transcripts are captured when speakers have live listening on.</Text>
              ) : filtered.length === 0 ? (
                <Text style={{ color: "#8b8b94", fontFamily: fonts.body, fontSize: 13, textAlign: "center", paddingVertical: 22 }}>Nothing matches “{query.trim()}”.</Text>
              ) : (
                <ScrollView
                  ref={boxRef}
                  style={{ maxHeight: boxMax }}
                  nestedScrollEnabled
                  onLayout={(e) => setBoxH(e.nativeEvent.layout.height)}
                  onScrollBeginDrag={scrolledByHand}
                  contentContainerStyle={{ paddingVertical: 4 }}
                >
                  {filtered.map((l) => {
                    const afterEnd = recorded && l.offset_seconds !== null && !playable(l.offset_seconds);
                    const canSeek = recorded && l.offset_seconds !== null && !playerError && !afterEnd;
                    const current = l.id === currentId;
                    const lineChecks = checksOnLine.get(l.id) ?? [];
                    return (
                      <Pressable
                        key={l.id}
                        onLayout={(e) => linePos.current.set(l.id, { y: e.nativeEvent.layout.y, h: e.nativeEvent.layout.height })}
                        onPress={canSeek ? () => seekTo(l.offset_seconds!) : undefined}
                        disabled={!canSeek}
                        accessibilityRole={canSeek ? "button" : undefined}
                        accessibilityHint={canSeek ? "Jumps to this moment" : undefined}
                        style={({ pressed }) => ({ flexDirection: "row", gap: 10, paddingVertical: 8, paddingHorizontal: 12, borderLeftWidth: 2, borderLeftColor: current ? "#3b6cf6" : "transparent", backgroundColor: pressed ? "#18181f" : "transparent" })}
                      >
                        <Avatar url={l.avatar_url} name={l.username} size={24} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginBottom: 2 }}>
                            <Text numberOfLines={1} style={{ flexShrink: 1, color: "#c9c9d4", fontFamily: fonts.semi, fontSize: 12 }}>{nameOf(l)}</Text>
                            {/* A line with no one behind it (a polished line's "Speaker") isn't looked up by name. */}
                            <VerifiedMark id={l.user_id} username={l.user_id ? l.username : null} size={12} />
                          </View>
                          {query.trim() ? (
                            <Marked text={l.content} query={query} style={{ color: "#e5e5ec", fontFamily: fonts.body, fontSize: 13.5, lineHeight: 20 }} />
                          ) : (
                            <MarkedLine text={l.content} checks={lineChecks} style={{ color: "#e5e5ec", fontFamily: fonts.body, fontSize: 13.5, lineHeight: 20 }} />
                          )}
                          {lineChecks.map((c) => <InlineCheck key={c.id} check={c} />)}
                        </View>
                        <Text style={{ color: "#7f7f89", fontFamily: fonts.body, fontSize: 11, paddingTop: 2, fontVariant: ["tabular-nums"] }}>
                          {afterEnd ? "–" : l.offset_seconds !== null ? fmtClock(videoOffset(l.offset_seconds)) : l.created_at ? new Date(l.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}
            </View>

            {clips.length > 0 && !deletedHere && (
              <View style={{ marginTop: 24 }}>
                <Text style={{ color: colors.text, fontFamily: fonts.title, fontSize: 17, marginBottom: 10 }}>Clips from this discussion</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
                  {clips.map((c) => <ClipTile key={c.id} clip={c} width={(width - 40 - 12) / 2} onPress={() => router.push({ pathname: "/clips/[id]", params: { id: c.id } })} />)}
                </View>
              </View>
            )}

            <View style={{ marginTop: 26 }}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Text style={{ color: colors.text, fontFamily: fonts.title, fontSize: 17 }}>Comments</Text>
                    {count > 0 && (
                      <View style={{ paddingHorizontal: 8, paddingVertical: 1, borderRadius: 999, backgroundColor: "#2a2a32" }}>
                        <Text style={{ color: "#e5e5ec", fontFamily: fonts.semi, fontSize: 12 }}>{count}</Text>
                      </View>
                    )}
                  </View>
                  {count === 0 && <Text style={{ color: "#8b8b94", fontFamily: fonts.body, fontSize: 12.5, marginTop: 3 }}>Nobody has weighed in yet — be the first.</Text>}
                </View>
              </View>
              <Pressable onPress={() => (uid ? setComposing(true) : router.push("/sign-in"))} style={({ pressed }) => ({ marginTop: 12, height: 44, borderRadius: 22, backgroundColor: pressed ? "#1f1f26" : "#17171c", borderWidth: 1, borderColor: "#26262e", flexDirection: "row", alignItems: "center", paddingHorizontal: 16 })}>
                <Text style={{ flex: 1, color: colors.muted, fontFamily: fonts.body, fontSize: 14 }}>{uid ? "Add a comment…" : "Sign in to comment"}</Text>
                <Ionicons name="chatbubble-outline" size={16} color={colors.muted} />
              </Pressable>
              {comments.length > 0 && (
                <View style={{ gap: 14, marginTop: 16 }}>
                  {comments.map((c) => (
                    <View key={c.id}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                        <Pressable onPress={() => router.push({ pathname: "/u/[username]", params: { username: c.author_username } })} hitSlop={4} style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                          <Avatar url={avatars.get(c.author_id ?? "") ?? null} name={c.author_username} size={24} />
                          <Text style={{ color: "#c3c3ce", fontFamily: fonts.semi, fontSize: 12 }}>@{c.author_username}</Text>
                          <VerifiedMark id={c.author_id} username={c.author_username} size={12} style={{ marginLeft: -3 }} />
                        </Pressable>
                        <Text style={{ color: "#7f7f89", fontFamily: fonts.body, fontSize: 11.5 }}>· {timeAgo(c.created_at)}</Text>
                      </View>
                      <View style={{ marginTop: 3 }}>
                        <RichText text={c.body} style={{ color: "#e6e6ee", fontFamily: fonts.body, fontSize: 13, lineHeight: 20 }} />
                      </View>
                      {c.image_url && <Img uri={c.image_url} style={{ marginTop: 6, borderRadius: 8, width: "100%", height: 200 }} recyclingKey={c.id} />}
                    </View>
                  ))}
                </View>
              )}

              {/* Where it lives besides here: a thread if the host made
                  one, and the host's way to make one if not. */}
              {room.discussion_listed && room.discussion_post_id ? (
                <Pressable onPress={openThread} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 16, opacity: pressed ? 0.7 : 1 })}>
                  <Ionicons name="chatbubbles-outline" size={14} color="#8b8b94" />
                  <Text style={{ color: "#8b8b94", fontFamily: fonts.body, fontSize: 12.5 }}>
                    Also a thread in <Text style={{ color: colors.text, fontFamily: fonts.semi }}>{room.discussion_community ?? "a community"}</Text>
                  </Text>
                </Pressable>
              ) : canHost ? (
                <Pressable onPress={openThreadPicker} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 16, opacity: pressed ? 0.7 : 1 })}>
                  <Ionicons name="add-circle-outline" size={14} color="#8b8b94" />
                  <Text style={{ color: "#8b8b94", fontFamily: fonts.body, fontSize: 12.5 }}>Make this a thread in a community</Text>
                </Pressable>
              ) : null}
            </View>

            {more.length > 0 && (
              <View style={{ marginTop: 28 }}>
                <Text style={{ color: colors.text, fontFamily: fonts.title, fontSize: 17 }}>More past discussions</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14, marginTop: 12 }}>
                  {more.map((m) => <ReplayCard key={m.id} room={m} width={(width - 40 - 14) / 2} onPress={() => openListedReplay(m, "replace")} />)}
                </View>
              </View>
            )}
          </View>
        )}
        </Reanimated.View>
      </Reanimated.ScrollView>
      {!away && <Reanimated.View pointerEvents="none" style={[barStyle, { position: "absolute", top: 0, left: 0, right: 0, height: BAR, paddingTop: insets.top, backgroundColor: colors.bg, alignItems: "center", justifyContent: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.hairline }]}>
        <Text numberOfLines={1} style={{ color: colors.text, fontFamily: fonts.title, fontSize: 17, paddingHorizontal: 60 }}>{room?.motion ?? hint?.title ?? ""}</Text>
      </Reanimated.View>}
      {/* Which community it goes to: the ones the host is in. */}
      <Modal visible={threadPick} transparent animationType="slide" onRequestClose={() => setThreadPick(false)}>
        <Pressable onPress={() => setThreadPick(false)} style={{ flex: 1 }} accessibilityLabel="Close" />
        <View style={{ maxHeight: "70%", backgroundColor: "#0b0b0d", borderTopLeftRadius: 18, borderTopRightRadius: 18, borderWidth: 1, borderBottomWidth: 0, borderColor: "#26262e", paddingBottom: insets.bottom + 10 }}>
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 }}>
            <Text style={{ color: colors.text, fontFamily: fonts.title, fontSize: 15 }}>Make this a thread</Text>
            <View style={{ flex: 1 }} />
            <Pressable onPress={() => setThreadPick(false)} hitSlop={8} accessibilityLabel="Close" style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="close" size={20} color={colors.muted} />
            </Pressable>
          </View>
          <Text style={{ color: "#8b8b94", fontFamily: fonts.body, fontSize: 12.5, paddingHorizontal: 16, paddingBottom: 10 }}>
            The comments stay here either way — a thread puts the discussion in a community too.
          </Text>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 12 }}>
            {myCommunities.length === 0 ? (
              <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 13, padding: 14 }}>You aren&apos;t in a community yet.</Text>
            ) : myCommunities.map((c) => (
              <Pressable key={c.id} onPress={() => void makeThread(c.id)} disabled={discussBusy} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 12, backgroundColor: pressed ? "#17171c" : "transparent", opacity: discussBusy ? 0.5 : 1 })}>
                <View style={{ width: 30, height: 30, borderRadius: 8, overflow: "hidden", backgroundColor: c.color, alignItems: "center", justifyContent: "center" }}>
                  {c.avatar_url ? <Img uri={c.avatar_url} style={{ width: 30, height: 30 }} /> : <Text style={{ color: "#fff", fontFamily: fonts.bold, fontSize: 14 }}>{c.name.charAt(0).toUpperCase()}</Text>}
                </View>
                <Text style={{ flex: 1, color: colors.text, fontFamily: fonts.body, fontSize: 14 }}>{c.name}</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.muted} />
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </Modal>
      {room && recorded && <ClipEditorSheet open={!!editor} player={player} from={clipWindow.start} duration={clipWindow.start + clipWindow.length} captureAt={editor?.at ?? 0} roomId={room.id} uid={uid} onClose={() => setEditor(null)} />}
      {/* Not only while there is a recording: deleted from this sheet,
          it is still on screen saying so, or on its way out. It only
          ever opens on one (Post it, Edit, Delete). */}
      {room && (
        <RecordingPostSheet
          open={!!postFrom}
          room={room}
          about={room.about ?? ""}
          from={postFrom ?? "page"}
          startAt={postDelete && postFrom !== "ended" ? "delete" : undefined}
          dry={!!sampleState}
          onClose={() => setPostFrom(null)}
          onView={postFrom === "ended" ? () => setPostFrom(null) : undefined}
          onDeleted={onDeleted}
          onSaved={(r) => {
            setRoom((cur) => (cur ? { ...cur, motion: r.motion, about: r.about, recording_visibility: r.visibility, recording_trim_start: r.trim_start, recording_trim_end: r.trim_end, recording_cam: r.cam } : cur));
            if (postFrom === "page") showToast(r.visibility === "posted" ? (unposted ? "Posted" : "Saved") : "Kept private");
          }}
        />
      )}
      <ComposerSheet
        open={composing}
        kind="comment"
        context={room?.motion ?? null}
        userId={uid}
        onClose={() => setComposing(false)}
        onSubmit={async ({ body, imageUrl }) => {
          if (!uid || !room) return "Sign in to comment.";
          try {
            let postId = room.discussion_post_id;
            if (!postId) {
              postId = await ensureDiscussion(supabase, room.id);
              const made = postId;
              setRoom((r) => (r ? { ...r, discussion_post_id: made } : r));
            }
            await createComment(supabase, { postId, parentId: null, authorId: uid, body, imageUrl });
            setRoom((r) => (r ? { ...r, discussion_comment_count: r.discussion_comment_count + 1 } : r));
            await loadComments(postId);
            return null;
          } catch (e) {
            return e instanceof Error ? e.message : "Couldn't post the comment — try again.";
          }
        }}
      />
      <Modal visible={fullscreen} animationType="fade" statusBarTranslucent supportedOrientations={["portrait", "landscape"]} onRequestClose={() => setFullscreen(false)}>
        <View style={{ flex: 1, backgroundColor: "#000" }}>
          <VideoView ref={fsRef} player={player} style={{ flex: 1 }} nativeControls={false} fullscreenOptions={{ enable: false }} allowsPictureInPicture allowsVideoFrameAnalysis={false} contentFit="contain" />
          <ReplayControls player={player} viewRef={fsRef} currentTime={currentTime} range={range} onSeek={() => setUserScrolled(false)} onFullscreen={() => setFullscreen(false)} fullscreen safeArea={insets} marks={marks} />
          {shownCheck && (
            /* Under the corner's tools (replayControls.tsx: 6 pt in from the safe area, 36 pt discs). */
            <View pointerEvents="box-none" style={{ position: "absolute", top: insets.top + 54, left: insets.left + 12, right: insets.right + 12 }}>
              <FactCheckCard key={shownCheck.id} check={shownCheck} speaker={nameFor(shownCheck.speaker_id)} onOpen={openChecks} onClose={() => setDismissed((d) => new Set(d).add(shownCheck.id))} wide />
            </View>
          )}
        </View>
      </Modal>
      {/* A down arrow, not a back one: the page goes down into the small
          video, as the pull does. Level with the player's corner tools. */}
      {!away && <FloatingBack top={insets.top + 6} icon="chevron-down" label={recorded ? "Shrink the video into the corner" : "Back"} onPress={recorded ? shrinkAway : undefined} />}
    </View>
  );
}
