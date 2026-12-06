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
   goes. */
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Animated, Platform, Text, View, type GestureResponderEvent } from "react-native";
import { Pressable } from "./pressable";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { useEvent } from "expo";
import { VideoAirPlayButton, type VideoPlayer, type VideoView } from "expo-video";
import { colors, fonts } from "./theme";
import { Glass, glassAvailable } from "./glass";

/* A tap on speed steps through these, from normal up and round again. */
const RATES = [1, 1.25, 1.5, 1.75, 2, 0.5, 0.75];
const RATE_KEY = "agora:replay-rate";
const HIDE_AFTER_MS = 3000;
/* How long they take to come and to go; the glass keeps the same time. */
const IN_MS = 140;
const OUT_MS = 260;
/* The skip, by button or by double tap. */
const SKIP_S = 10;
/* Two taps closer than this are a double tap. */
const DOUBLE_MS = 280;
/* How long the count of a double-tap skip stays up after the last tap. */
const JUMP_MS = 650;

function clock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60).toString().padStart(2, "0");
  return h > 0 ? `${h}:${m.toString().padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function ReplayControls({ player, viewRef, currentTime, onSeek, onFullscreen, fullscreen, safeArea, marks }: {
  player: VideoPlayer;
  viewRef: RefObject<VideoView | null>;
  /** Seconds, from the screen's own timeUpdate listener. */
  currentTime: number;
  /** A seek from these controls (the transcript follows again). */
  onSeek?: () => void;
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

  /* Showing and fading. */
  const [shown, setShown] = useState(true);
  /* Fading out: still on screen, the glass already on its way. */
  const [leaving, setLeaving] = useState(false);
  /* On screen and laid out: the glass can be turned on. */
  const [ready, setReady] = useState(false);
  const fade = useRef(new Animated.Value(1)).current;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((keep = false) => {
    setShown(true);
    setLeaving(false);
    Animated.timing(fade, { toValue: 1, duration: IN_MS, useNativeDriver: true }).start();
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (!keep) {
      hideTimer.current = setTimeout(() => {
        if (!player.playing) return;
        setLeaving(true);
        Animated.timing(fade, { toValue: 0, duration: OUT_MS, useNativeDriver: true }).start(({ finished }) => { if (finished) { setShown(false); setLeaving(false); } });
      }, HIDE_AFTER_MS);
    }
  }, [fade, player]);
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
  const at = (e: GestureResponderEvent) => Math.max(0, Math.min(1, e.nativeEvent.locationX / barW)) * duration;
  const shownTime = scrub ?? currentTime;
  const pct = duration > 0 ? Math.min(1, shownTime / duration) : 0;

  const skip = (by: number) => { player.seekBy(by); onSeek?.(); show(); };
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
  const jumpFade = useRef(new Animated.Value(0)).current;
  useEffect(() => () => {
    for (const t of [hideTimer, tapTimer, jumpTimer]) if (t.current) clearTimeout(t.current);
  }, []);
  const showOrHide = () => {
    if (!shownNow.current) show();
    else if (player.playing) setShown(false);
    else show(true);
  };
  const jumpBy = (side: -1 | 1, total: number) => {
    player.seekBy(side * SKIP_S);
    onSeek?.();
    /* Up already: they stay a few seconds more. Hidden: only the count shows. */
    if (shownNow.current) show();
    setJump({ side, total });
    jumpUntil.current = Date.now() + JUMP_MS;
    jumpFade.stopAnimation();
    jumpFade.setValue(1);
    if (jumpTimer.current) clearTimeout(jumpTimer.current);
    jumpTimer.current = setTimeout(() => {
      Animated.timing(jumpFade, { toValue: 0, duration: 200, useNativeDriver: true }).start(({ finished }) => { if (finished) setJump(null); });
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

  const round = (size: number) => ({ width: size, height: size, borderRadius: size / 2, alignItems: "center" as const, justifyContent: "center" as const });
  const fill = { position: "absolute" as const, left: 0, right: 0, top: 0, bottom: 0 };
  /* The fade is on the discs' icons where there is glass (which has its
     own way in and out), and on the discs themselves where there isn't. */
  const discsFade = glassAvailable ? 1 : fade;
  const iconFade = glassAvailable ? fade : 1;
  const glass = { clear: true, interactive: true, present: ready && !leaving, presentSeconds: (leaving ? OUT_MS : IN_MS) / 1000 };
  const edge = { top: safeArea?.top ?? 0, bottom: safeArea?.bottom ?? 0, left: safeArea?.left ?? 0, right: safeArea?.right ?? 0 };
  /* The corner's and the bar's buttons: small discs of the same black
     glass as the middle ones, coming and going the same way (the
     material switched, the icon faded). A function, not a component, so
     a re-render never makes a new piece of glass. */
  const tool = (label: string, onPress: (() => void) | null, icon: ReactNode, width = 36) => {
    const disc = (
      <Glass fallback="transparent" {...glass} style={{ width, height: 36, borderRadius: 18, overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
        <Animated.View style={{ opacity: iconFade, alignItems: "center", justifyContent: "center" }}>{icon}</Animated.View>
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
      {shown && (
        <View pointerEvents="box-none" style={{ flex: 1, justifyContent: "flex-end" }}>
          <Animated.View pointerEvents="none" style={[fill, { opacity: fade, backgroundColor: "rgba(0,0,0,0.38)" }]} />
          {/* Back, play and forward sit on the middle of the picture. */}
          <Animated.View pointerEvents="box-none" style={[fill, { opacity: discsFade, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 34 }]}>
            <Pressable onPress={() => skip(-SKIP_S)} hitSlop={10} accessibilityLabel="Back 10 seconds" style={round(44)}>
              <Glass fallback="transparent" {...glass} style={[round(44), { overflow: "hidden" }]}>
                <Animated.View style={[round(44), { opacity: iconFade }]}>
                  <Ionicons name="play-back" size={24} color="#fff" />
                  <Text style={{ position: "absolute", bottom: 4, color: "#fff", fontFamily: fonts.semi, fontSize: 9 }}>10</Text>
                </Animated.View>
              </Glass>
            </Pressable>
            <Pressable onPress={toggle} accessibilityLabel={isPlaying ? "Pause" : "Play"} style={round(58)}>
              <Glass fallback="#0e0e11" fallbackStyle={{ borderWidth: 1, borderColor: "#2a2a33" }} {...glass} style={[round(58), { overflow: "hidden" }]}>
                <Animated.View style={[round(58), { opacity: iconFade }]}>
                  <Ionicons name={isPlaying ? "pause" : "play"} size={26} color="#fff" style={{ marginLeft: isPlaying ? 0 : 3 }} />
                </Animated.View>
              </Glass>
            </Pressable>
            <Pressable onPress={() => skip(SKIP_S)} hitSlop={10} accessibilityLabel="Forward 10 seconds" style={round(44)}>
              <Glass fallback="transparent" {...glass} style={[round(44), { overflow: "hidden" }]}>
                <Animated.View style={[round(44), { opacity: iconFade }]}>
                  <Ionicons name="play-forward" size={24} color="#fff" />
                  <Text style={{ position: "absolute", bottom: 4, color: "#fff", fontFamily: fonts.semi, fontSize: 9 }}>10</Text>
                </Animated.View>
              </Glass>
            </Pressable>
          </Animated.View>
          {/* The tools, in the top right corner: the same height and the
              same distance from the edge as the page's Back on the left. */}
          <Animated.View pointerEvents="box-none" style={{ position: "absolute", top: 6 + edge.top, right: 12 + edge.right, opacity: discsFade, flexDirection: "row", alignItems: "center", gap: 8 }}>
            {tool(`Playback speed, ${rate} times. Tap for the next speed`, nextRate, (
              <Text style={{ color: rate === 1 ? "#fff" : colors.yellow, fontFamily: fonts.bold, fontSize: 13, fontVariant: ["tabular-nums"] }}>{rate}×</Text>
            ), 48)}
            {/* AirPlay's button is the system's own: it takes the press itself. */}
            {Platform.OS === "ios" && tool("AirPlay", null, <VideoAirPlayButton tint="#ffffff" activeTint={colors.yellow} style={{ width: 26, height: 26 }} />)}
            {tool("Picture in picture", () => { void viewRef.current?.startPictureInPicture().catch(() => undefined); }, <Ionicons name="albums-outline" size={19} color="#fff" />)}
          </Animated.View>
          {/* Over the bar: the time on the left, sound and full screen on
              the right; the bar along the bottom. The buttons' right edge
              lines up with the corner's. */}
          <View pointerEvents="box-none" style={{ paddingLeft: 12 + edge.left, paddingRight: 12 + edge.right, paddingBottom: 2 + edge.bottom }}>
            <View pointerEvents="box-none" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Animated.Text style={{ flex: 1, opacity: fade, color: "#fff", fontFamily: fonts.semi, fontSize: 12, fontVariant: ["tabular-nums"] }}>
                {clock(shownTime)} <Text style={{ color: "#b9b9c4" }}>/ {clock(duration)}</Text>
              </Animated.Text>
              <Animated.View pointerEvents="box-none" style={{ opacity: discsFade, flexDirection: "row", gap: 8 }}>
                {tool(muted ? "Turn the sound on" : "Turn the sound off", toggleMute, <Ionicons name={muted ? "volume-mute" : "volume-high"} size={19} color="#fff" />)}
                {tool(fullscreen ? "Leave full screen" : "Full screen", onFullscreen, <Ionicons name={fullscreen ? "contract" : "expand"} size={19} color="#fff" />)}
              </Animated.View>
            </View>
            <Animated.View style={{ opacity: fade }}>
            <View
              onLayout={(e) => setBarW(Math.max(1, e.nativeEvent.layout.width))}
              onStartShouldSetResponder={() => true}
              onMoveShouldSetResponder={() => true}
              onResponderGrant={(e) => { if (hideTimer.current) clearTimeout(hideTimer.current); setScrub(at(e)); }}
              onResponderMove={(e) => setScrub(at(e))}
              onResponderRelease={(e) => { player.currentTime = at(e); setScrub(null); onSeek?.(); show(); }}
              onResponderTerminate={() => setScrub(null)}
              accessibilityRole="adjustable"
              accessibilityLabel="Seek"
              accessibilityValue={{ min: 0, max: Math.floor(duration), now: Math.floor(shownTime) }}
              style={{ height: 22, justifyContent: "center" }}
            >
              <View style={{ height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.28)" }}>
                <View style={{ width: `${pct * 100}%`, height: 3, borderRadius: 2, backgroundColor: colors.yellow }} />
                {duration > 0 && marks?.map((m, i) =>
                  m.at >= 0 && m.at <= duration ? (
                    <View key={i} pointerEvents="none" style={{ position: "absolute", left: (m.at / duration) * barW - 1.5, top: -2.5, width: 3, height: 8, borderRadius: 1.5, backgroundColor: m.color }} />
                  ) : null
                )}
              </View>
              <View style={{ position: "absolute", left: pct * barW - 6, width: 12, height: 12, borderRadius: 6, backgroundColor: colors.yellow }} />
            </View>
            </Animated.View>
          </View>
        </View>
      )}
      {/* A double tap's count, on its side, clear of the middle buttons. */}
      {jump && (
        <Animated.View pointerEvents="none" style={[fill, { opacity: jumpFade, flexDirection: "row", alignItems: "center", justifyContent: jump.side < 0 ? "flex-start" : "flex-end", paddingHorizontal: 16 + (jump.side < 0 ? edge.left : edge.right) }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, height: 32, paddingHorizontal: 11, borderRadius: 16, backgroundColor: "#0e0e11", borderWidth: 1, borderColor: "#2a2a33" }}>
            {jump.side < 0 && <Ionicons name="play-back" size={13} color="#fff" />}
            <Text style={{ color: "#fff", fontFamily: fonts.semi, fontSize: 12.5, fontVariant: ["tabular-nums"] }}>{jump.total} s</Text>
            {jump.side > 0 && <Ionicons name="play-forward" size={13} color="#fff" />}
          </View>
        </Animated.View>
      )}
    </Pressable>
  );
}
