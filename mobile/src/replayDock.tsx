/* One past discussion playing at a time, and the small video it shrinks
   into, the way YouTube's does (Jordan, 2026-12-06: "exactly like
   youtube … small video in the bottom right"). Leave a replay's page any
   way at all — its down arrow, a pull down from the top (pullToLeave.ts),
   the phone's own Back — and the video goes on in a little window in the
   bottom right corner while you carry on through the app.

   The window, as YouTube's (matched to Jordan's screenshot of it): play/
   pause in its top left and × in its top right, up while it is paused or
   just after a tap; a tap with them up opens the replay again. Drag it to
   any corner, fling it off the side to close it. It sits above
   the tab bar on the tabs (above the call's bar too, when there is one),
   above a thread's or a chat's reply box, and steps aside on the replay
   it is playing, for the Create menu, behind the doors (beta, sign-in),
   and while the keyboard is up.

   So the player is the app's, not the page's: app/replay/[id].tsx claims
   it for its room as it opens, and only × (or a live room, or signing
   out) stops it. Opening the room it is playing carries on without a
   break. A clip's page pauses it while the clip plays.

   A recording its host trimmed (DockItem.range) plays only the part they
   kept, and it is the player that keeps to it, here, not the replay's
   page: the video goes on in the corner after the page has gone. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Keyboard, PanResponder, Platform, View, useWindowDimensions } from "react-native";
import Reanimated, { Easing, cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { router, usePathname, useSegments } from "expo-router";
import { useEvent } from "expo";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { VideoView, useVideoPlayer, type VideoPlayer } from "expo-video";
import { Pressable } from "./pressable";
import { tabBarTop } from "./tabBar";
import { useCall } from "./callSession";
import { useCreateMenuOpen } from "./create";
import { colors } from "./theme";
import { playWindow } from "../../src/lib/recordingTrim";

export interface DockItem {
  /** The room. */
  id: string;
  url: string;
  title: string;
  host: string | null;
  /** The part that plays, in video seconds: the host's trim (trimRange in
      src/lib/recordingTrim; an end at or before the start plays on to
      the recording's end). None plays all of it. */
  range?: { start: number; end: number } | null;
}

const sameRange = (a: DockItem["range"], b: DockItem["range"]) => (a?.start ?? null) === (b?.start ?? null) && (a?.end ?? null) === (b?.end ?? null);

/** Which corner the small video sits in. */
export interface Corner { right: boolean; bottom: boolean }

interface Dock {
  player: VideoPlayer;
  /** What the player has, as of this render. */
  now: DockItem | null;
  /** The same, read at the moment (for handlers and effects). */
  current: () => DockItem | null;
  /** Play this room, from `at` seconds when it is a change of room. The room it already has goes on as it was. */
  claim: (item: DockItem, at?: number) => void;
  stop: () => void;
  corner: Corner;
  setCorner: (c: Corner) => void;
  /** The replay page shrank its own video into the corner (app/replay/[id].tsx): the small one appears there as it is, without growing in. */
  handOff: () => void;
  /** When that last happened. */
  handedAt: () => number;
  /** The replay page's video is on its way to the corner: the small one stays hidden until it hands off (never two at once). */
  arriving: boolean;
  setArriving: (on: boolean) => void;
}

const DockCtx = createContext<Dock | null>(null);

export function useReplayDock(): Dock {
  const dock = useContext(DockCtx);
  if (!dock) throw new Error("useReplayDock outside ReplayDockProvider");
  return dock;
}

export function ReplayDockProvider({ children }: { children: ReactNode }) {
  const player = useVideoPlayer(null, (p) => { p.loop = false; p.timeUpdateEventInterval = 0.5; });
  const [now, setNow] = useState<DockItem | null>(null);
  const [corner, setCorner] = useState<Corner>({ right: true, bottom: true });
  const nowRef = useRef<DockItem | null>(null);
  const set = useCallback((item: DockItem | null) => { nowRef.current = item; setNow(item); }, []);

  const claim = useCallback((item: DockItem, at?: number) => {
    const cur = nowRef.current;
    if (cur?.id === item.id) {
      if (cur.title !== item.title || cur.host !== item.host || cur.url !== item.url || !sameRange(cur.range, item.range)) set({ ...item });
      return;
    }
    set(item);
    /* A trimmed recording opens where the part kept starts, and `at` counts only inside it. */
    const win = playWindow(item.range, 0);
    const from = at !== undefined && at > win.start && (win.end === null || at < win.end) ? at : win.start;
    void player.replaceAsync(item.url).then(() => {
      if (nowRef.current?.id !== item.id) return;
      /* A seek waits until the new recording can take one. */
      if (from > 1 || (from > 0 && from === win.start)) {
        if (player.status === "readyToPlay") player.currentTime = from;
        else {
          const sub = player.addListener("statusChange", ({ status }) => {
            if (status === "readyToPlay" && nowRef.current?.id === item.id) player.currentTime = from;
            if (status !== "loading" && status !== "idle") sub.remove();
          });
        }
      }
      player.play();
    }, () => undefined);
  }, [player, set]);

  const stop = useCallback(() => {
    if (!nowRef.current) return;
    set(null);
    player.pause();
    void player.replaceAsync(null).catch(() => undefined);
  }, [player, set]);

  /* Keeping to a trimmed recording's part: never what's before its start
     (a seek from outside lands on it), a stop at its end, and Play from
     the end starts it over, as the site's player does with a range. The
     player says where it is twice a second, so the stop is timed from the
     last report before the end and not left to the first one after it. */
  const nowId = now?.id ?? null;
  const rStart = now?.range ? Math.max(0, now.range.start) : 0;
  const rEnd = now?.range && now.range.end > rStart ? now.range.end : null;
  useEffect(() => {
    if (!nowId || (rStart <= 0 && rEnd === null)) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    /* Play from the end has asked for the start: until that seek lands
       the player still reports the end, which must not stop it again. */
    let restartUntil = 0;
    const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
    const mine = () => nowRef.current?.id === nowId;
    const stopAtEnd = () => {
      timer = null;
      if (mine() && rEnd !== null && player.playing && player.currentTime >= rEnd - 0.25) player.pause();
    };
    const onTime = player.addListener("timeUpdate", ({ currentTime: t }) => {
      if (!mine()) return;
      if (t < rStart - 0.25) { player.currentTime = rStart; return; }
      if (rEnd === null) return;
      if (restartUntil) {
        if (t < rEnd - 0.5 || Date.now() > restartUntil) restartUntil = 0;
        else return;
      }
      if (t > rEnd + 0.75) { if (player.playing) player.pause(); player.currentTime = rEnd; return; }
      if (!player.playing) return;
      const left = (rEnd - t) / (player.playbackRate || 1);
      if (left <= 0) player.pause();
      else if (left < 0.75) { clear(); timer = setTimeout(stopAtEnd, left * 1000); }
    });
    const onPlay = player.addListener("playingChange", ({ isPlaying }) => {
      if (!mine()) return;
      if (!isPlaying) { clear(); return; }
      if (rEnd !== null && player.currentTime >= rEnd - 0.3) {
        restartUntil = Date.now() + 2000;
        player.currentTime = rStart;
      }
    });
    return () => { clear(); onTime.remove(); onPlay.remove(); };
  }, [player, nowId, rStart, rEnd]);

  const current = useCallback(() => nowRef.current, []);
  const handed = useRef(0);
  const [arriving, setArrivingState] = useState(false);
  const arriveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /* Never stuck hidden: an arrival that doesn't hand off within 1.5 s is called off. */
  const setArriving = useCallback((on: boolean) => {
    if (arriveTimer.current) clearTimeout(arriveTimer.current);
    setArrivingState(on);
    if (on) arriveTimer.current = setTimeout(() => setArrivingState(false), 1500);
  }, []);
  const handOff = useCallback(() => { handed.current = Date.now(); setArriving(false); }, [setArriving]);
  const handedAt = useCallback(() => handed.current, []);
  const dock = useMemo<Dock>(() => ({ player, now, current, claim, stop, corner, setCorner, handOff, handedAt, arriving, setArriving }), [player, now, current, claim, stop, corner, handOff, handedAt, arriving, setArriving]);
  return <DockCtx.Provider value={dock}>{children}</DockCtx.Provider>;
}

/* Where the small video never shows: a live room and a clip have their
   own sound, and the doors come before the app. */
const NO_VIDEO = ["/room/", "/clips/", "/beta", "/sign-in", "/auth", "/welcome", "/agree", "/forgot-password"];
/* Pages with a reply box along the foot: the video rides above it. */
const FOOT_BOX = ["/posts/", "/messages/"];
const FOOT_BOX_HEIGHT = 64;
/* The call's bar above the tabs (miniPlayer.tsx), with its gap. */
const CALL_BAR_HEIGHT = 62;
const MARGIN = 8;

function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const show = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hide = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const a = Keyboard.addListener(show, () => setUp(true));
    const b = Keyboard.addListener(hide, () => setUp(false));
    return () => { a.remove(); b.remove(); };
  }, []);
  return up;
}

/** Whether the small video shows on this page. */
export function useDockShown(): boolean {
  const { now, arriving } = useReplayDock();
  const pathname = usePathname();
  const keyboard = useKeyboardUp();
  const menu = useCreateMenuOpen();
  if (!now || keyboard || menu || arriving) return false;
  if (pathname === `/replay/${now.id}`) return false;
  return !NO_VIDEO.some((p) => pathname.startsWith(p));
}

/** The small video's size on this screen. */
function useVideoSize(): { w: number; h: number } {
  const { width } = useWindowDimensions();
  const w = Math.round(Math.min(width * 0.46, 230));
  return { w, h: Math.round((w * 9) / 16) };
}

/** How far the queue's pill (bottom right of the tabs) moves up to clear the small video. */
export function useQueueLift(): number {
  const shown = useDockShown();
  const { corner } = useReplayDock();
  const { h } = useVideoSize();
  return shown && corner.bottom && corner.right ? h + 12 : 0;
}

/** Whether the small video shows on a page, by its route name in the root stack ("clips/[id]", "(tabs)"…). */
export function dockShowsOn(routeName: string | undefined): boolean {
  if (!routeName || routeName === "(tabs)") return true;
  return !NO_VIDEO.some((p) => `/${routeName}`.startsWith(p));
}

type Spot = { x: number; y: number; w: number; h: number };

/** Where the small video sits on a page, given that page's route name in
    the root stack (none means the tabs). The replay page shrinks its video
    to exactly here, so the small one takes over without a jump
    (app/replay/[id].tsx). */
export function useDockTargetFor(): (routeName: string | undefined) => Spot {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { active } = useCall();
  const { corner } = useReplayDock();
  const { w, h } = useVideoSize();
  return useCallback((routeName: string | undefined) => {
    const tabs = !routeName || routeName === "(tabs)";
    const box = !tabs && FOOT_BOX.some((p) => `/${routeName}`.startsWith(p));
    const floor = tabs ? tabBarTop(insets.bottom) + (active ? CALL_BAR_HEIGHT : 0) + 10 : insets.bottom + 8 + (box ? FOOT_BOX_HEIGHT : 0);
    return { x: corner.right ? width - w - MARGIN : MARGIN, y: corner.bottom ? height - floor - h : insets.top + 56, w, h };
  }, [width, height, insets.bottom, insets.top, active, corner.right, corner.bottom, w, h]);
}

/* From the screen's foot to where the video's foot may go on this page. */
function useFloor(): number {
  const insets = useSafeAreaInsets();
  const segments = useSegments();
  const pathname = usePathname();
  const { active } = useCall();
  if (segments[0] === "(tabs)") return tabBarTop(insets.bottom) + (active ? CALL_BAR_HEIGHT : 0) + 10;
  return insets.bottom + 8 + (FOOT_BOX.some((p) => pathname.startsWith(p)) ? FOOT_BOX_HEIGHT : 0);
}

/** What the rest of the app does to the player: a live room or signing out stops it, a clip pauses it. */
export function DockRules() {
  const { now, player, stop } = useReplayDock();
  const pathname = usePathname();
  useEffect(() => {
    if (!now) return;
    if (pathname.startsWith("/room/") || ["/beta", "/sign-in", "/welcome", "/agree", "/auth"].some((p) => pathname.startsWith(p))) stop();
    else if (pathname.startsWith("/clips/")) player.pause();
  }, [pathname, now, player, stop]);
  return null;
}

/** The small video, over everything (app/_layout.tsx). */
export function ReplayMini() {
  const dock = useReplayDock();
  const shown = useDockShown();
  if (!shown || !dock.now) return null;
  /* Keyed by room: a new room comes in fresh. */
  return <Floating key={dock.now.id} dock={dock} item={dock.now} />;
}

const HIDE_BUTTONS_MS = 3000;

function Floating({ dock, item }: { dock: Dock; item: DockItem }) {
  const { player, corner, setCorner } = dock;
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const floor = useFloor();
  const { w, h } = useVideoSize();

  /* The corner's place on this page: under a page's own header at the
     top, above the bar or the reply box at the foot. */
  const spot = useCallback((c: Corner) => ({
    x: c.right ? width - w - MARGIN : MARGIN,
    y: c.bottom ? height - floor - h : insets.top + 56,
  }), [width, height, w, h, floor, insets.top]);

  /* Its motion is Reanimated's, at the phone's 120 Hz (sheetModal.tsx has
     why). The springs are React Native's old ones, carried over:
     friction/tension f/t is damping (f − 8)·3 + 25, stiffness (t − 30)·3.62 + 194. */
  const px = useSharedValue(spot(corner).x);
  const py = useSharedValue(spot(corner).y);
  /* It grows into its corner, scale not fade: the glass in it can't sit in
     anything faded (glass.tsx). Unless the replay page has just shrunk its
     own video to this very spot (handOff): then it is simply there. */
  const [handed] = useState(() => Date.now() - dock.handedAt() < 1500);
  const grow = useSharedValue(handed ? 1 : 0.6);
  useEffect(() => { if (!handed) grow.value = withSpring(1, { damping: 22, stiffness: 411.2, mass: 1 }); }, [grow, handed]);

  /* A new page moves the floor (the tab bar, a reply box): it follows. */
  const dragging = useRef(false);
  const target = spot(corner);
  useEffect(() => {
    if (dragging.current) return;
    const follow = { damping: 28, stiffness: 338.8, mass: 1 };
    px.value = withSpring(target.x, follow);
    py.value = withSpring(target.y, follow);
  }, [px, py, target.x, target.y]); // eslint-disable-line react-hooks/exhaustive-deps

  const gone = useRef(false);
  const stop = dock.stop;
  const land = useCallback((vx: number, vy: number) => {
    const x = px.value, y = py.value;
    const cx = x + w / 2;
    /* Thrown or dragged off a side: closed, as YouTube's is. */
    const thrown = cx + vx * 150;
    if (thrown < 0 || thrown > width) {
      gone.current = true;
      px.value = withTiming(thrown < 0 ? -w - 30 : width + 30, { duration: 170, easing: Easing.inOut(Easing.ease) }, () => { runOnJS(stop)(); });
      return;
    }
    const c = { right: thrown > width / 2, bottom: y + h / 2 + vy * 150 > height / 2 };
    setCorner(c);
    const to = spot(c);
    px.value = withSpring(to.x, { damping: 25, stiffness: 338.8, mass: 1, velocity: vx });
    py.value = withSpring(to.y, { damping: 25, stiffness: 338.8, mass: 1, velocity: vy });
  }, [w, h, width, height, px, py, spot, setCorner, stop]);

  /* Where the drag began; the window follows the finger from there. */
  const from = useRef({ x: 0, y: 0 });
  const pan = useMemo(() => PanResponder.create({
    /* Taps go to the video and its buttons; a drag of a few points is the window's. */
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponderCapture: (_e, g) => !gone.current && (Math.abs(g.dx) > 6 || Math.abs(g.dy) > 6),
    onPanResponderGrant: () => { dragging.current = true; cancelAnimation(px); cancelAnimation(py); from.current = { x: px.value, y: py.value }; },
    onPanResponderMove: (_e, g) => { px.value = from.current.x + g.dx; py.value = from.current.y + g.dy; },
    onPanResponderRelease: (_e, g) => { dragging.current = false; land(g.vx, g.vy); },
    onPanResponderTerminate: () => { dragging.current = false; land(0, 0); },
    onPanResponderTerminationRequest: () => false,
  }), [px, py, land]);
  const place = useAnimatedStyle(() => ({ transform: [{ translateX: px.value }, { translateY: py.value }, { scale: grow.value }] }));

  /* Its two buttons, as on YouTube's: play/pause in the top left, × in the
     top right, plain dark discs over the picture (nothing dims it). They
     are up while it is paused, and for a few seconds after a tap while it
     plays; a tap on the picture with them up opens the replay again. */
  const { isPlaying } = useEvent(player, "playingChange", { isPlaying: player.playing });
  const [poked, setPoked] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keepButtons = useCallback(() => {
    setPoked(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setPoked(false), HIDE_BUTTONS_MS);
  }, []);
  useEffect(() => () => { if (hideTimer.current) clearTimeout(hideTimer.current); }, []);
  const buttons = poked || !isPlaying;
  /* The page grows back out of this very spot (app/replay/[id].tsx, `grow`). */
  const open = () => router.push({ pathname: "/replay/[id]", params: { id: item.id, grow: "1" } });
  const tapVideo = () => {
    if (buttons) open();
    else keepButtons();
  };

  const { currentTime } = useEvent(player, "timeUpdate", { currentTime: player.currentTime, currentLiveTimestamp: null, currentOffsetFromLive: null, bufferedPosition: 0 });
  /* The line along its foot covers what plays: a trimmed recording's kept part. */
  const win = playWindow(item.range, player.duration);
  const pct = player.duration > 0 && win.length > 0 ? Math.max(0, Math.min(1, (currentTime - win.start) / win.length)) : 0;
  const disc = (size: number) => ({ width: size, height: size, borderRadius: size / 2, alignItems: "center" as const, justifyContent: "center" as const, backgroundColor: "rgba(0,0,0,0.55)" });

  return (
    <Reanimated.View
      {...pan.panHandlers}
      style={[{
        position: "absolute", left: 0, top: 0, width: w, height: h,
        borderRadius: 12, backgroundColor: "#000",
        shadowColor: "#000", shadowOpacity: 0.55, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 10,
      }, place]}
    >
      <View style={{ flex: 1, borderRadius: 12, overflow: "hidden" }}>
        <VideoView player={player} style={{ flex: 1 }} nativeControls={false} contentFit="cover" allowsPictureInPicture={false} allowsVideoFrameAnalysis={false} fullscreenOptions={{ enable: false }} />
        <Pressable onPress={tapVideo} accessibilityLabel={`${item.title}. Open the replay`} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}>
          {buttons && (
            <>
              <Pressable onPress={() => { if (player.playing) player.pause(); else player.play(); keepButtons(); }} hitSlop={8} accessibilityLabel={isPlaying ? "Pause" : "Play"} style={[disc(32), { position: "absolute", left: 9, top: 7 }]}>
                <Ionicons name={isPlaying ? "pause" : "play"} size={17} color="#fff" style={{ marginLeft: isPlaying ? 0 : 2 }} />
              </Pressable>
              <Pressable onPress={dock.stop} hitSlop={8} accessibilityLabel="Close the video" style={[disc(32), { position: "absolute", right: 9, top: 7 }]}>
                <Ionicons name="close" size={19} color="#fff" />
              </Pressable>
            </>
          )}
        </Pressable>
        <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 3, backgroundColor: "rgba(255,255,255,0.22)" }}>
          <View style={{ width: `${pct * 100}%`, height: 3, backgroundColor: colors.yellow }} />
        </View>
      </View>
    </Reanimated.View>
  );
}
