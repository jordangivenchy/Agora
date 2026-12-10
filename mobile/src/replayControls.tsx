/* The replay's own controls over the inline video — the site's player
   (components/agora/ReplayPlayer) on a phone. Tap the picture for them:
   10 s back, play/pause and 10 s forward in the middle; speed
   (remembered, like the site's), AirPlay and picture in picture in the
   top right corner, across from the page's Back; the seek bar along the
   bottom edge, with the time over its left end and sound on/off and full
   screen over its right. While playing they fade after a few seconds.

   A double tap on the left or right half of the picture goes 10 s back
   or forward, as on YouTube, with the controls up or not; every further
   tap on that side while the count shows adds 10 s more. So a single tap
   waits a moment to see whether a second one follows before it shows or
   hides the controls.

   The three in the middle are glass, and glass is never faded (glass.tsx,
   `present`): under the layer's fade the discs were there when the replay
   opened and bare icons on every tap after. So nothing above them fades.
   The dim, the corner, the bottom and the discs' icons do; the discs'
   material is turned on a frame after they mount and off as the rest
   goes.

   The seek bar is there even while the controls are away, unseen: a drag
   along the foot of the video scrubs at once and brings them up, as on
   YouTube, and a tap there is a tap on the picture. Before, the bar left
   with the rest, so a drag there only brought the buttons up (Jordan,
   2026-12-07: "I can't scrub through it smoothly … the play and skip
   forward buttons are glitching and showing up"). While the finger is
   on it the picture follows (the player paused, in expo-video's
   scrubbing mode, the way Apple recommends), the page under it can't
   scroll or be pulled away (`onScrub`), and where it lands is read from
   the bar itself, never from the dot or the line under the finger.

   A recording its host trimmed (`range`) is, to these controls, only the
   part kept: the bar is that part from end to end, the times count from
   its start, and a skip never leaves it. The player keeps to it by
   itself (replayDock.tsx). */
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ActivityIndicator, Platform, Text, View, type GestureResponderEvent } from "react-native";
import Reanimated, { Easing, cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { Pressable } from "./pressable";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { useEvent } from "expo";
import { VideoAirPlayButton, type VideoPlayer, type VideoView } from "expo-video";
import { colors, fonts } from "./theme";
import { Glass, glassAvailable } from "./glass";
import { playWindow } from "../../src/lib/recordingTrim";

/* A tap on speed steps through these, from normal up and round again. */
const RATES = [1, 1.25, 1.5, 1.75, 2, 0.5, 0.75];
const RATE_KEY = "agora:replay-rate";
const HIDE_AFTER_MS = 3000;
/* How long they take to come and to go; the glass keeps the same time. */
const IN_MS = 140;
/* React Native's Animated.timing curve, kept as it was. */
const EASE = Easing.inOut(Easing.ease);
const OUT_MS = 260;
/* The skip, by button or by double tap. */
const SKIP_S = 10;
/* Two taps closer than this are a double tap. */
const DOUBLE_MS = 280;
/* How long the count of a double-tap skip stays up after the last tap. */
const JUMP_MS = 650;
/* The least time a seek's target stays on the clock and the dot. */
const LAND_MS = 1500;
/* A stop to load shorter than this isn't said with a spinner (a skip
   inside what has loaded stops the player for a blink too), and once it
   is up the spinner stays through a blink the other way. */
const SPIN_AFTER_MS = 250;
const SPIN_KEEP_MS = 150;

function clock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60).toString().padStart(2, "0");
  return h > 0 ? `${h}:${m.toString().padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function ReplayControls({ player, viewRef, currentTime, range, onSeek, onScrub, onFullscreen, fullscreen, safeArea, marks }: {
  player: VideoPlayer;
  viewRef: RefObject<VideoView | null>;
  /** Seconds, from the screen's own timeUpdate listener. */
  currentTime: number;
  /** The part of the recording that plays, in video seconds (a trimmed
      recording: trimRange in src/lib/recordingTrim). None is all of it. */
  range?: { start: number; end: number } | null;
  /** A seek from these controls (the transcript follows again). */
  onSeek?: () => void;
  /** A finger is dragging along the seek bar (true) or has let go: the
      page holds still meanwhile, so the drag is never taken for a scroll
      or a pull down. */
  onScrub?: (on: boolean) => void;
  /** Full screen: the screen shows the same player and these controls
      over a black screen of its own. */
  onFullscreen: () => void;
  /** These are the full-screen ones: the button comes back out of it. */
  fullscreen?: boolean;
  /** Full screen only: the phone's own edges, to keep the corner, the
      time and the seek bar clear of them in either orientation. */
  safeArea?: { top: number; bottom: number; left: number; right: number };
  /** Moments marked on the seek bar (the fact checks), in video seconds. */
  marks?: Array<{ at: number; color: string }>;
}) {
  const { isPlaying } = useEvent(player, "playingChange", { isPlaying: player.playing });
  const { status } = useEvent(player, "statusChange", { status: player.status });
  const duration = status === "readyToPlay" || player.duration > 0 ? player.duration : 0;
  /* What the bar covers: `from` to `from + span`, video seconds. All of
     the recording unless it was trimmed. */
  const win = playWindow(range, duration);
  const from = win.start;
  const span = duration > 0 ? win.length : 0;

  /* Showing and fading. */
  const [shown, setShown] = useState(true);
  /* Fading out: still on screen, the glass already on its way. */
  const [leaving, setLeaving] = useState(false);
  /* On screen and laid out: the glass can be turned on. */
  const [ready, setReady] = useState(false);
  /* The fades are Reanimated's, at the phone's 120 Hz (sheetModal.tsx has why). */
  const fade = useSharedValue(1);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hidden = useCallback(() => { setShown(false); setLeaving(false); }, []);
  /* Away, fading (a tap used to take them off at once, the glass with them). */
  const hide = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    setLeaving(true);
    fade.value = withTiming(0, { duration: OUT_MS, easing: EASE }, (finished) => { if (finished) runOnJS(hidden)(); });
  }, [fade, hidden]);
  const show = useCallback((keep = false) => {
    setShown(true);
    setLeaving(false);
    fade.value = withTiming(1, { duration: IN_MS, easing: EASE });
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (!keep) {
      hideTimer.current = setTimeout(() => {
        if (player.playing) hide();
      }, HIDE_AFTER_MS);
    }
  }, [fade, player, hide]);
  useEffect(() => { show(!isPlaying); }, [isPlaying, show]);
  useEffect(() => {
    if (!shown) return;
    const frame = requestAnimationFrame(() => setReady(true));
    return () => { cancelAnimationFrame(frame); setReady(false); };
  }, [shown]);
  /* A single tap acts a moment late (it may be half of a double), when
     `shown` may have moved on: it reads the latest. */
  const shownNow = useRef(shown);
  useEffect(() => { shownNow.current = shown; }, [shown]);

  /* Speed, remembered on this phone. */
  const [rate, setRate] = useState(1);
  useEffect(() => {
    AsyncStorage.getItem(RATE_KEY).then((v) => {
      const r = Number(v);
      if (RATES.includes(r)) { player.playbackRate = r; setRate(r); }
    }, () => undefined);
  }, [player]);
  const nextRate = () => {
    const r = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
    /* On iOS a rate is also "play": a paused replay stays paused. */
    const wasPlaying = player.playing;
    player.playbackRate = r;
    if (!wasPlaying) player.pause();
    setRate(r);
    void AsyncStorage.setItem(RATE_KEY, String(r)).catch(() => undefined);
    show();
  };

  /* Seeking: tap or drag along the bar; the time shows where you are. */
  const [barW, setBarW] = useState(1);
  const [scrub, setScrub] = useState<number | null>(null);
  const scrubAt = useRef<number | null>(null);
  /* Where a seek from here is going, shown until the player's own time
     gets there: the dot and the time sprang back to where they had been
     until the next time update, half a second later. While it shows, so
     does play or pause as it was (a seek stops the player while it
     loads). */
  const [landing, setLanding] = useState<{ at: number; playing: boolean } | null>(null);
  /* It has shown its least time. It still stays while the player is
     loading the place: a far jump in a long recording takes longer than
     that, and the player's own time meanwhile is wherever the drag last
     had it (the clock fell back to 28:40 on the way to 35:20). */
  const [landDue, setLandDue] = useState(false);
  const landTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const land = (to: number, playing: boolean) => {
    setLanding({ at: to, playing });
    setLandDue(false);
    if (landTimer.current) clearTimeout(landTimer.current);
    landTimer.current = setTimeout(() => setLandDue(true), LAND_MS);
  };
  useEffect(() => {
    if (!landing) return;
    if (isPlaying === landing.playing && Math.abs(currentTime - landing.at) < 1.5) setLanding(null);
    else if (landDue && status !== "loading") setLanding(null);
  }, [landing, landDue, status, currentTime, isPlaying]);
  /* Read from the bar itself: its line and dot take no touches, so the
     finger's place is never measured from the dot under it (which threw
     a drag that began on the dot back to the start). */
  const at = (e: GestureResponderEvent) => from + Math.max(0, Math.min(1, e.nativeEvent.locationX / barW)) * span;
  const [playingBefore, setPlayingBefore] = useState(false);
  const shownTime = scrub ?? landing?.at ?? currentTime;
  /* Stopped because more of the recording has to load (a seek, a slow
     connection), not because it was paused: the middle button says so
     with a spinner, where it used to offer Play. */
  const stalled = status === "loading" && !isPlaying && scrub === null;
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (stalled === waiting) return;
    const t = setTimeout(() => setWaiting(stalled), stalled ? SPIN_AFTER_MS : SPIN_KEEP_MS);
    return () => clearTimeout(t);
  }, [stalled, waiting]);
  /* Until the spinner is up the button keeps the face it had: the player
     says "not playing" from the moment it stops to load. */
  const playingNow = scrub !== null ? playingBefore : landing ? landing.playing : isPlaying;
  const [playingWas, setPlayingWas] = useState(playingNow);
  useEffect(() => { if (!stalled) setPlayingWas(playingNow); }, [stalled, playingNow]);
  const showsPlaying = stalled && !landing ? playingWas : playingNow;
  const pct = span > 0 ? Math.max(0, Math.min(1, (shownTime - from) / span)) : 0;

  /* A skip, kept inside what plays. Untrimmed, it is the player's own
     seekBy, as it always was. */
  const skipBy = (by: number) => {
    const to = Math.max(from, Math.min(span > 0 ? from + span : Infinity, player.currentTime + by));
    land(to, player.playing);
    if (range) player.currentTime = to;
    else player.seekBy(by);
  };
  const skip = (by: number) => {
    skipBy(by);
    onSeek?.();
    show();
  };
  const toggle = () => { if (player.playing) player.pause(); else player.play(); show(); };
  /* Sound on or off; how loud is the phone's own buttons. */
  const { muted } = useEvent(player, "mutedChange", { muted: player.muted });
  const toggleMute = () => { player.muted = !player.muted; show(); };

  /* Taps on the picture: one shows or hides the controls, two on a side skip. */
  const [areaW, setAreaW] = useState(1);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTap = useRef<{ at: number; side: -1 | 1 } | null>(null);
  const [jump, setJump] = useState<{ side: -1 | 1; total: number } | null>(null);
  const jumpUntil = useRef(0);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpFade = useSharedValue(0);
  const jumpGone = useCallback(() => setJump(null), []);
  const jumpStyle = useAnimatedStyle(() => ({ opacity: jumpFade.value }));
  useEffect(() => () => {
    for (const t of [hideTimer, tapTimer, jumpTimer, landTimer]) if (t.current) clearTimeout(t.current);
  }, []);
  const showOrHide = () => {
    if (!shownNow.current) show();
    else if (player.playing) hide();
    else show(true);
  };
  const jumpBy = (side: -1 | 1, total: number) => {
    skipBy(side * SKIP_S);
    onSeek?.();
    /* Up already: they stay a few seconds more. Hidden: only the count shows. */
    if (shownNow.current) show();
    setJump({ side, total });
    jumpUntil.current = Date.now() + JUMP_MS;
    cancelAnimation(jumpFade);
    jumpFade.value = 1;
    if (jumpTimer.current) clearTimeout(jumpTimer.current);
    jumpTimer.current = setTimeout(() => {
      jumpFade.value = withTiming(0, { duration: 200, easing: EASE }, (finished) => { if (finished) runOnJS(jumpGone)(); });
    }, JUMP_MS);
  };
  const onPicture = (e: GestureResponderEvent) => {
    const side: -1 | 1 = e.nativeEvent.pageX < areaW / 2 ? -1 : 1;
    const now = Date.now();
    const running = jump !== null && jump.side === side && now < jumpUntil.current;
    const last = lastTap.current;
    if (running || (last && last.side === side && now - last.at < DOUBLE_MS)) {
      if (tapTimer.current) { clearTimeout(tapTimer.current); tapTimer.current = null; }
      lastTap.current = null;
      jumpBy(side, running ? jump.total + SKIP_S : SKIP_S);
      return;
    }
    lastTap.current = { at: now, side };
    if (tapTimer.current) clearTimeout(tapTimer.current);
    tapTimer.current = setTimeout(() => { tapTimer.current = null; lastTap.current = null; showOrHide(); }, DOUBLE_MS);
  };

  /* The seek bar's touches. With the controls up, a touch seeks there and
     a drag scrubs. With them away, a drag sideways scrubs (and brings
     them up); a tap is the picture's, and a drag up or down the page's
     (a scroll, or the pull down that shrinks the video away). */
  const touch = useRef<{ x: number; y: number; away: boolean } | null>(null);
  const scrubbing = useRef(false);
  const resume = useRef(false);
  const scrubTo = (t: number) => {
    scrubAt.current = t;
    setScrub(t);
    player.currentTime = t;
  };
  const startScrub = (t: number) => {
    if (!(span > 0)) return;
    scrubbing.current = true;
    onScrub?.(true);
    resume.current = player.playing;
    setPlayingBefore(player.playing);
    /* Apple's way to scrub (expo-video's scrubbing mode): paused, each
       seek starting once the last has drawn, a frame near enough. */
    player.pause();
    player.seekTolerance = { toleranceBefore: 0.5, toleranceAfter: 0.5 };
    player.scrubbingModeOptions = { scrubbingModeEnabled: true };
    scrubTo(t);
    show(true);
  };
  const endScrub = (t: number | null) => {
    if (!scrubbing.current) return;
    scrubbing.current = false;
    onScrub?.(false);
    /* The last seek lands exactly. */
    player.seekTolerance = { toleranceBefore: 0, toleranceAfter: 0 };
    player.scrubbingModeOptions = { scrubbingModeEnabled: false };
    const to = t ?? scrubAt.current;
    scrubAt.current = null;
    if (to !== null) {
      player.currentTime = to;
      land(to, resume.current);
    }
    setScrub(null);
    onSeek?.();
    if (resume.current) player.play();
    show(!resume.current);
  };
  const barGrant = (e: GestureResponderEvent) => {
    const away = !shownNow.current;
    touch.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, away };
    if (!away) startScrub(at(e));
  };
  const barMove = (e: GestureResponderEvent) => {
    const from = touch.current;
    if (!from) return;
    if (scrubbing.current) { scrubTo(at(e)); return; }
    const dx = Math.abs(e.nativeEvent.pageX - from.x);
    const dy = Math.abs(e.nativeEvent.pageY - from.y);
    if (dx > 8 && dx > dy) startScrub(at(e));
    else if (dy > 8) touch.current = null;
  };
  const barRelease = (e: GestureResponderEvent) => {
    const from = touch.current;
    touch.current = null;
    if (scrubbing.current) { endScrub(at(e)); return; }
    if (from?.away) onPicture(e);
  };
  const barTerminate = () => {
    touch.current = null;
    endScrub(null);
  };
  /* Gone mid-scrub (into or out of full screen): the player and the page as they were. */
  const onScrubRef = useRef(onScrub);
  onScrubRef.current = onScrub;
  useEffect(() => () => {
    if (!scrubbing.current) return;
    scrubbing.current = false;
    player.seekTolerance = { toleranceBefore: 0, toleranceAfter: 0 };
    player.scrubbingModeOptions = { scrubbingModeEnabled: false };
    onScrubRef.current?.(false);
  }, [player]);

  const round = (size: number) => ({ width: size, height: size, borderRadius: size / 2, alignItems: "center" as const, justifyContent: "center" as const });
  const fill = { position: "absolute" as const, left: 0, right: 0, top: 0, bottom: 0 };
  /* The fade is on the discs' icons where there is glass (which has its
     own way in and out), and on the discs themselves where there isn't. */
  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade.value }));
  const discsFade = useAnimatedStyle(() => ({ opacity: glassAvailable ? 1 : fade.value }));
  const iconFade = useAnimatedStyle(() => ({ opacity: glassAvailable ? fade.value : 1 }));
  const glass = { clear: true, interactive: true, present: ready && !leaving, presentSeconds: (leaving ? OUT_MS : IN_MS) / 1000 };
  const edge = { top: safeArea?.top ?? 0, bottom: safeArea?.bottom ?? 0, left: safeArea?.left ?? 0, right: safeArea?.right ?? 0 };
  /* The corner's and the bar's buttons: small discs of the same black
     glass as the middle ones, coming and going the same way (the
     material switched, the icon faded). A function, not a component, so
     a re-render never makes a new piece of glass. */
  const tool = (label: string, onPress: (() => void) | null, icon: ReactNode, width = 36) => {
    const disc = (
      <Glass fallback="transparent" {...glass} style={{ width, height: 36, borderRadius: 18, overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
        <Reanimated.View style={[{ alignItems: "center", justifyContent: "center" }, iconFade]}>{icon}</Reanimated.View>
      </Glass>
    );
    /* A button of the system's own inside (AirPlay) takes its press and its name itself. */
    if (!onPress) return <View key={label} style={{ width, height: 36 }}>{disc}</View>;
    return <Pressable key={label} onPress={onPress} hitSlop={4} accessibilityLabel={label} style={{ width, height: 36, borderRadius: 18 }}>{disc}</Pressable>;
  };

  return (
    <Pressable
      onPress={onPicture}
      onLayout={(e) => setAreaW(Math.max(1, e.nativeEvent.layout.width))}
      style={fill}
      accessibilityLabel={shown ? "Hide the controls" : "Show the controls"}
    >
      <View pointerEvents="box-none" style={{ flex: 1, justifyContent: "flex-end" }}>
        {shown && (<>
          <Reanimated.View pointerEvents="none" style={[fill, { backgroundColor: "rgba(0,0,0,0.38)" }, fadeStyle]} />
          {/* Back, play and forward sit on the middle of the picture. */}
          <Reanimated.View pointerEvents="box-none" style={[fill, { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 34 }, discsFade]}>
            <Pressable onPress={() => skip(-SKIP_S)} hitSlop={10} accessibilityLabel="Back 10 seconds" style={round(44)}>
              <Glass fallback="transparent" {...glass} style={[round(44), { overflow: "hidden" }]}>
                <Reanimated.View style={[round(44), iconFade]}>
                  <Ionicons name="play-back" size={24} color="#fff" />
                  <Text style={{ position: "absolute", bottom: 4, color: "#fff", fontFamily: fonts.semi, fontSize: 9 }}>10</Text>
                </Reanimated.View>
              </Glass>
            </Pressable>
            <Pressable onPress={toggle} accessibilityLabel={showsPlaying ? "Pause" : "Play"} style={round(58)}>
              <Glass fallback="#0e0e11" fallbackStyle={{ borderWidth: 1, borderColor: "#2a2a33" }} {...glass} style={[round(58), { overflow: "hidden" }]}>
                <Reanimated.View style={[round(58), iconFade]}>
                  {waiting
                    ? <ActivityIndicator color="#fff" />
                    : <Ionicons name={showsPlaying ? "pause" : "play"} size={26} color="#fff" style={{ marginLeft: showsPlaying ? 0 : 3 }} />}
                </Reanimated.View>
              </Glass>
            </Pressable>
            <Pressable onPress={() => skip(SKIP_S)} hitSlop={10} accessibilityLabel="Forward 10 seconds" style={round(44)}>
              <Glass fallback="transparent" {...glass} style={[round(44), { overflow: "hidden" }]}>
                <Reanimated.View style={[round(44), iconFade]}>
                  <Ionicons name="play-forward" size={24} color="#fff" />
                  <Text style={{ position: "absolute", bottom: 4, color: "#fff", fontFamily: fonts.semi, fontSize: 9 }}>10</Text>
                </Reanimated.View>
              </Glass>
            </Pressable>
          </Reanimated.View>
          {/* The tools, in the top right corner: the same height and the
              same distance from the edge as the page's Back on the left. */}
          <Reanimated.View pointerEvents="box-none" style={[{ position: "absolute", top: 6 + edge.top, right: 12 + edge.right, flexDirection: "row", alignItems: "center", gap: 8 }, discsFade]}>
            {tool(`Playback speed, ${rate} times. Tap for the next speed`, nextRate, (
              <Text style={{ color: rate === 1 ? "#fff" : colors.yellow, fontFamily: fonts.bold, fontSize: 13, fontVariant: ["tabular-nums"] }}>{rate}×</Text>
            ), 48)}
            {/* AirPlay's button is the system's own: it takes the press itself. */}
            {Platform.OS === "ios" && tool("AirPlay", null, <VideoAirPlayButton tint="#ffffff" activeTint={colors.yellow} style={{ width: 26, height: 26 }} />)}
            {tool("Picture in picture", () => { void viewRef.current?.startPictureInPicture().catch(() => undefined); }, <Ionicons name="albums-outline" size={19} color="#fff" />)}
          </Reanimated.View>
        </>)}
        {/* Over the bar: the time on the left, sound and full screen on
            the right; the bar along the bottom. The buttons' right edge
            lines up with the corner's. */}
        <View pointerEvents="box-none" style={{ paddingLeft: 12 + edge.left, paddingRight: 12 + edge.right, paddingBottom: 2 + edge.bottom }}>
          {shown && (
            <View pointerEvents="box-none" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Reanimated.Text style={[{ flex: 1, color: "#fff", fontFamily: fonts.semi, fontSize: 12, fontVariant: ["tabular-nums"] }, fadeStyle]}>
                {clock(shownTime - from)} <Text style={{ color: "#b9b9c4" }}>/ {clock(span)}</Text>
              </Reanimated.Text>
              <Reanimated.View pointerEvents="box-none" style={[{ flexDirection: "row", gap: 8 }, discsFade]}>
                {tool(muted ? "Turn the sound on" : "Turn the sound off", toggleMute, <Ionicons name={muted ? "volume-mute" : "volume-high"} size={19} color="#fff" />)}
                {tool(fullscreen ? "Leave full screen" : "Full screen", onFullscreen, <Ionicons name={fullscreen ? "contract" : "expand"} size={19} color="#fff" />)}
              </Reanimated.View>
            </View>
          )}
          {/* Always there to take a drag. The fade is on what it draws,
              never on it: iOS passes over a view at no opacity when it
              looks for what a finger touched. Away, it reaches a little
              higher, where the time and buttons were. */}
          <View
            onLayout={(e) => setBarW(Math.max(1, e.nativeEvent.layout.width))}
            hitSlop={shown ? undefined : { top: 14 }}
            onStartShouldSetResponder={() => true}
            onMoveShouldSetResponder={() => true}
            onResponderTerminationRequest={() => !scrubbing.current}
            onResponderGrant={barGrant}
            onResponderMove={barMove}
            onResponderRelease={barRelease}
            onResponderTerminate={barTerminate}
            accessibilityRole="adjustable"
            accessibilityLabel="Seek"
            accessibilityValue={{ min: 0, max: Math.floor(span), now: Math.floor(Math.max(0, shownTime - from)) }}
            style={{ height: 22 }}
          >
            <Reanimated.View pointerEvents="none" style={[fill, { justifyContent: "center" }, fadeStyle]}>
              <View style={{ height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.28)" }}>
                <View style={{ width: `${pct * 100}%`, height: 3, borderRadius: 2, backgroundColor: colors.yellow }} />
                {span > 0 && marks?.map((m, i) =>
                  m.at >= from && m.at <= from + span ? (
                    <View key={i} style={{ position: "absolute", left: ((m.at - from) / span) * barW - 1.5, top: -2.5, width: 3, height: 8, borderRadius: 1.5, backgroundColor: m.color }} />
                  ) : null
                )}
              </View>
              {/* The dot, larger under a finger. */}
              <View style={{ position: "absolute", left: pct * barW - (scrub !== null ? 8 : 6), width: scrub !== null ? 16 : 12, height: scrub !== null ? 16 : 12, borderRadius: 8, backgroundColor: colors.yellow }} />
            </Reanimated.View>
          </View>
        </View>
      </View>
      {/* A double tap's count, on its side, clear of the middle buttons. */}
      {jump && (
        <Reanimated.View pointerEvents="none" style={[fill, { flexDirection: "row", alignItems: "center", justifyContent: jump.side < 0 ? "flex-start" : "flex-end", paddingHorizontal: 16 + (jump.side < 0 ? edge.left : edge.right) }, jumpStyle]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, height: 32, paddingHorizontal: 11, borderRadius: 16, backgroundColor: "#0e0e11", borderWidth: 1, borderColor: "#2a2a33" }}>
            {jump.side < 0 && <Ionicons name="play-back" size={13} color="#fff" />}
            <Text style={{ color: "#fff", fontFamily: fonts.semi, fontSize: 12.5, fontVariant: ["tabular-nums"] }}>{jump.total} s</Text>
            {jump.side > 0 && <Ionicons name="play-forward" size={13} color="#fff" />}
          </View>
        </Reanimated.View>
      )}
    </Pressable>
  );
}
