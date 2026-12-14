/* After the live, for its host: what happens to the recording. The
   site's screen (components/agora/RecordingPostScreen) as the app's
   sheets. "Room ended. Post the recording?" comes up wherever closing
   the stage leaves the host (RecordingPostHost, over the whole app:
   closing the stage from the phone sends them home, so there is no ended
   room to stand in); Post it goes on to a title, a description and a
   trim; Keep it private and Decide later leave it theirs alone. The same
   sheet opens from the past discussion's page (`from="page"`), to post
   it later or change what's posted.

   Until it's posted only the host can watch it (recording_visibility,
   20261208b_post_recording); either way it's deleted 30 days after the
   room ended. Before this sheet, a live hosted from the app ended with a
   recording nobody else would ever see: every recording starts
   'pending', and only the site asked.

   The trim cuts nothing: it's where the posted recording starts and ends
   (recording_trim_start / _end, src/lib/recordingTrim), the files stay
   whole, and the players play just that part (replayDock.tsx).

   The host can also delete it, there and then, without waiting for the
   30 days: "Delete it" under the question, "Delete recording" at the
   foot of the details, or Delete on the recording's page, which opens
   this sheet straight on its question (`startAt="delete"`). Each asks
   first, "Delete this recording?", and says it can't be undone
   (replay.ts's deleteRecording; the site's lib/recordingDelete).

   A recording filmed with room for the audience's cam (the site's
   roomCamPlan) also has a "Show the audience" switch in the details:
   whether the recording shows that cam, for everyone (recording_cam).
   The site draws the cam beside the video on a wide screen; the app
   doesn't draw it, so here it is only the switch. */
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, ScrollView, Text, TextInput, View, useWindowDimensions, type GestureResponderEvent } from "react-native";
import { useEvent } from "expo";
import { router, usePathname } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { VideoView, useVideoPlayer } from "expo-video";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { useSession } from "./session";
import { Pressable } from "./pressable";
import { Img } from "./img";
import { CardSwitch, KeyboardLift, SheetModal } from "./sheetModal";
import { Box, CloseButton, DIM, ErrorBox, FIELD, FOCUS_EDGE, Grabber, INK, LABEL, LINE, MUTED, Note, SHEET_STYLE, SheetHeader, TEXT, Toggle, YellowButton } from "./sheetParts";
import { BODY_MIN, NAME_MIN, cleanTextError } from "./cleanText";
import { ABOUT_MAX, FRAME_MAX_LINES, frameLength, frameLines, onStageClosed, setRoomFrame } from "./roomData";
import { deleteRecording } from "./replay";
import { useReplayDock } from "./replayDock";
import { colors, fonts } from "./theme";
import { MIN_KEEP, clampHandles, keptLength, playlistState, readTrim, toTrim } from "../../src/lib/recordingTrim";
import { RETENTION_DAYS } from "../../src/lib/recordingExpiry";
import { layoutSince } from "../../src/components/agora/roomCamPlan";

const TITLE_MAX = 300;
/* How often, and for how long, to look again at a playlist the recorder
   hasn't let go of yet (it finishes a few seconds after the stream). */
const POLL_MS = 4000;
const POLL_TRIES = 45;

export type Visibility = "pending" | "posted" | "private";

export interface PostableRoom {
  id: string;
  motion: string;
  recording_url?: string | null;
  thumbnail_url?: string | null;
  ended_at?: string | null;
  recording_expires_at?: string | null;
  recording_visibility?: string | null;
  recording_trim_start?: number | null;
  recording_trim_end?: number | null;
  /** For "Show the audience": when it was filmed (only a recording
      filmed with room for the audience's cam has the switch), and the
      host's choice so far (absent reads as on). */
  recording_started_at?: string | null;
  recording_cam?: boolean | null;
}

export interface PostResult {
  motion: string;
  about: string;
  visibility: Visibility;
  trim_start: number | null;
  trim_end: number | null;
  /** The recording shows the audience (recording_cam). */
  cam: boolean;
}

/** 75 → "1:15", 3725 → "1:02:05". */
function fmt(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** "December 15": when the recording is deleted. */
function deleteDay(room: PostableRoom): string | null {
  const at = room.recording_expires_at
    ? Date.parse(room.recording_expires_at)
    : room.ended_at
      ? Date.parse(room.ended_at) + RETENTION_DAYS * 86_400_000
      : NaN;
  if (!Number.isFinite(at)) return null;
  return new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric" });
}

type Seen = { url: string | null; state: "checking" | "saving" | "ready" | "stuck"; duration: number };

/** Whether the recording is finished and how long it is, from its
    playlist: looked at again until the recorder lets go of it. The phone
    reads the playlist where it is (the site goes through its own
    address, for the browser's sake), past any cached copy. */
function useRecording(url: string | null): { state: Seen["state"]; duration: number } {
  const [seen, setSeen] = useState<Seen>({ url, state: "checking", duration: 0 });
  useEffect(() => {
    if (!url) return;
    let alive = true;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const look = async () => {
      tries += 1;
      try {
        const res = await fetch(url, { cache: "no-store", headers: { "Cache-Control": "no-cache" } });
        const p = res.ok ? playlistState(await res.text()) : null;
        if (!alive) return;
        if (p?.final && p.duration > 0) {
          setSeen({ url, state: "ready", duration: p.duration });
          return;
        }
      } catch {
        if (!alive) return;
      }
      if (tries >= POLL_TRIES) {
        setSeen({ url, state: "stuck", duration: 0 });
        return;
      }
      setSeen((cur) => (cur.url === url && cur.state === "saving" ? cur : { url, state: "saving", duration: 0 }));
      timer = setTimeout(() => { void look(); }, POLL_MS);
    };
    void look();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [url]);
  return seen.url === url ? seen : { state: "checking", duration: 0 };
}

const HANDLE_W = 22;

/** Where the posted recording starts and ends: two handles on a bar the
    length of the recording, the part kept between them. Dragging one
    shows that moment in the video above. A long recording is a few
    seconds to the point here, so the exact spot is the video's own
    (scrub to it, then Start here / End here). */
function TrimBar({ duration, handles, now, onChange, onDrag }: {
  duration: number;
  handles: { start: number; end: number };
  now: number;
  onChange: (next: { start: number; end: number }, moved: "start" | "end") => void;
  /** A finger has a handle (true) or let go: the sheet holds still meanwhile. */
  onDrag: (on: boolean, moved: "start" | "end") => void;
}) {
  const [w, setW] = useState(0);
  const x = (t: number) => (w > 0 ? Math.max(0, Math.min(1, t / duration)) * w : 0);
  const grab = useRef<{ t: number; x: number } | null>(null);
  const move = (which: "start" | "end", t: number) =>
    onChange(clampHandles(which === "start" ? t : handles.start, which === "end" ? t : handles.end, duration, which), which);
  const handle = (which: "start" | "end") => {
    const at = handles[which];
    const letGo = () => {
      if (!grab.current) return;
      grab.current = null;
      onDrag(false, which);
    };
    return (
      <View
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(e: GestureResponderEvent) => {
          grab.current = { t: at, x: e.nativeEvent.pageX };
          onDrag(true, which);
        }}
        onResponderMove={(e: GestureResponderEvent) => {
          const g = grab.current;
          if (!g || w <= 0) return;
          move(which, g.t + ((e.nativeEvent.pageX - g.x) / w) * duration);
        }}
        onResponderRelease={letGo}
        onResponderTerminate={letGo}
        hitSlop={{ top: 6, bottom: 6, left: 12, right: 12 }}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={which === "start" ? "Where it starts" : "Where it ends"}
        accessibilityValue={{ text: fmt(at) }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(e) => move(which, at + (e.nativeEvent.actionName === "increment" ? 1 : -1))}
        style={{ position: "absolute", top: 2, left: x(at), width: HANDLE_W, height: 40, borderRadius: 7, backgroundColor: colors.yellow, alignItems: "center", justifyContent: "center" }}
      >
        <View style={{ width: 2, height: 16, borderRadius: 1, backgroundColor: INK }} />
      </View>
    );
  };
  /* The bar is as wide as the track less one handle: a handle's middle
     sits on its moment, and neither hangs off an end. */
  const mid = HANDLE_W / 2;
  return (
    <View onLayout={(e) => setW(Math.max(0, e.nativeEvent.layout.width - HANDLE_W))} style={{ height: 44 }}>
      <View pointerEvents="none" style={{ position: "absolute", left: mid, right: mid, top: 14, bottom: 14, borderRadius: 3, backgroundColor: "#1f1f26", overflow: "hidden" }}>
        <View style={{ position: "absolute", top: 0, bottom: 0, left: x(handles.start), width: Math.max(0, x(handles.end) - x(handles.start)), backgroundColor: "#4a4a55", borderTopWidth: 2, borderBottomWidth: 2, borderColor: colors.yellow }} />
      </View>
      <View pointerEvents="none" style={{ position: "absolute", top: 8, bottom: 8, left: mid + x(now) - 1, width: 2, borderRadius: 1, backgroundColor: "#fff" }} />
      {handle("start")}
      {handle("end")}
    </View>
  );
}

/* Deleting: the one thing here that can't be taken back. Red words on
   the same solid button, never a red box (the site's .rps-btn.danger). */
const DANGER = "#ff8a80";

/* The sheets' plain buttons: solid, as the rest of the app's. */
function Plain({ label, disabled, onPress, small, danger }: { label: string; disabled?: boolean; onPress: () => void; small?: boolean; danger?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => ({ height: small ? 34 : 50, paddingHorizontal: small ? 14 : 18, borderRadius: 25, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? "#2c2c34" : "#24242b", opacity: disabled ? 0.5 : 1 })}
    >
      <Text style={{ color: danger ? DANGER : TEXT, fontFamily: fonts.semi, fontSize: small ? 13 : 15 }}>{label}</Text>
    </Pressable>
  );
}

/* `danger`: grey like the links beside it, red under the finger (the
   site's turns red under the pointer). */
function LinkButton({ label, disabled, onPress, danger }: { label: string; disabled?: boolean; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} hitSlop={8} accessibilityRole="button" style={({ pressed }) => ({ alignSelf: "center", paddingVertical: 6, paddingHorizontal: 8, opacity: disabled ? 0.5 : pressed && !danger ? 0.7 : 1 })}>
      {({ pressed }) => <Text style={{ color: danger && pressed ? DANGER : "#9a9aa6", fontFamily: fonts.semi, fontSize: 13.5 }}>{label}</Text>}
    </Pressable>
  );
}

function LabelRow({ label, hint, over }: { label: string; hint?: string; over?: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 10, marginBottom: 8 }}>
      <Text style={{ color: LABEL, fontFamily: fonts.semi, fontSize: 14 }}>{label}</Text>
      {!!hint && <Text numberOfLines={1} style={{ flexShrink: 1, color: over ? "#ff8a80" : DIM, fontFamily: fonts.body, fontSize: 12, fontVariant: ["tabular-nums"] }}>{hint}</Text>}
    </View>
  );
}

type Step = "ask" | "details" | "posted" | "private" | "delete" | "deleted";

function Sheet({ room, about, from, startAt, dry, onClose, onSaved, onView, onDeleted }: {
  room: PostableRoom;
  about: string;
  from: "ended" | "page";
  startAt?: "delete";
  dry: boolean;
  onClose: () => void;
  onSaved?: (result: PostResult) => void;
  onView?: () => void;
  onDeleted?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { session, pass } = useSession();
  const visibility: Visibility = room.recording_visibility === "posted" || room.recording_visibility === "private" ? room.recording_visibility : "pending";
  const [step, setStep] = useState<Step>(startAt === "delete" ? "delete" : from === "ended" ? "ask" : "details");
  /* Where Delete was pressed, for Cancel to go back to: a step of this
     sheet, or the page it was opened from. */
  const [deleteFrom, setDeleteFrom] = useState<"ask" | "details" | "page">(startAt === "delete" ? "page" : "ask");
  const [title, setTitle] = useState(room.motion);
  const [draft, setDraft] = useState(about);
  const [busy, setBusy] = useState<Visibility | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedTrim, setSavedTrim] = useState<{ start: number | null; end: number | null } | null>(null);
  const [focus, setFocus] = useState<"title" | "about" | null>(null);

  const url = room.recording_url ?? null;
  const rec = useRecording(url);
  const ready = rec.state === "ready";
  const duration = rec.duration;
  /* The handles: where the saved trim puts them, or the whole recording,
     until they're moved. */
  const [moved, setMoved] = useState<{ start: number; end: number } | null>(null);
  const saved = readTrim(room.recording_trim_start, room.recording_trim_end);
  const handles = ready ? moved ?? clampHandles(saved?.start ?? 0, saved?.end ?? duration, duration) : null;
  const movedNow = useRef(moved);
  movedNow.current = moved;

  /* "Show the audience": whether the recording shows the audience's cam,
     the host's choice. Only a recording filmed with room for the cam has
     one to show, and the site's rule for that goes by when it began
     (roomCamPlan's layoutSince, as its post screen asks). A made-up
     state has the switch on any recording, to look at it. */
  const filmedAt = room.recording_started_at ?? null;
  const hasCam = dry || (!!filmedAt && layoutSince(Date.parse(filmedAt)) === "left");
  const camWas = room.recording_cam !== false;
  const [camOn, setCamOn] = useState(camWas);

  /* The sheet's own player, with the system's controls: the app's one
     (the replay under this sheet, or the small video) waits meanwhile. */
  const dock = useReplayDock();
  useEffect(() => {
    const main = dock.player;
    main.pause();
    /* One still loading as this opens starts itself when it's ready. */
    const sub = main.addListener("playingChange", ({ isPlaying }) => { if (isPlaying) main.pause(); });
    return () => sub.remove();
  }, [dock.player]);
  const player = useVideoPlayer(ready && step === "details" ? url : null, (p) => { p.loop = false; p.timeUpdateEventInterval = 0.25; });
  const { currentTime: now } = useEvent(player, "timeUpdate", { currentTime: 0, currentLiveTimestamp: null, currentOffsetFromLive: null, bufferedPosition: 0 });
  const [dragging, setDragging] = useState(false);
  /* A handle under a finger: the video shows that moment, paused, the
     way the replay's own seek bar scrubs (replayControls.tsx). */
  const onDrag = useCallback((on: boolean, which: "start" | "end") => {
    setDragging(on);
    if (on) {
      player.pause();
      player.seekTolerance = { toleranceBefore: 0.5, toleranceAfter: 0.5 };
      player.scrubbingModeOptions = { scrubbingModeEnabled: true };
      return;
    }
    /* The last seek lands exactly. */
    player.seekTolerance = { toleranceBefore: 0, toleranceAfter: 0 };
    player.scrubbingModeOptions = { scrubbingModeEnabled: false };
    if (movedNow.current) player.currentTime = movedNow.current[which];
  }, [player]);

  const aboutLength = frameLength(draft.trim());
  const aboutTooLong = aboutLength > ABOUT_MAX;
  const aboutTooTall = frameLines(draft) > FRAME_MAX_LINES;
  const titleIssue = title.trim() ? cleanTextError(title, NAME_MIN) : null;

  const save = async (next: Visibility) => {
    if (busy) return;
    const motion = title.trim();
    const text = draft.trim();
    if (!motion) { setError("Give it a title."); return; }
    if (titleIssue) { setError(titleIssue); return; }
    const aboutIssue = text ? cleanTextError(text, BODY_MIN) : null;
    if (aboutIssue) { setError(aboutIssue); return; }
    if (aboutTooLong || aboutTooTall) return;
    setBusy(next);
    setError(null);
    let newAbout = dry ? text : about;
    if (!dry && text !== about.trim()) {
      const r = await setRoomFrame(supabase, room.id, text);
      if (r.error !== undefined) {
        setBusy(null);
        setError(r.error || "Couldn't save the description. Try again.");
        return;
      }
      newAbout = r.framing?.about ?? text;
    }
    const trim = handles ? toTrim(handles.start, handles.end, duration) : saved ?? { start: null, end: null };
    const patch: Record<string, unknown> = { recording_visibility: next, recording_trim_start: trim.start, recording_trim_end: trim.end };
    if (motion !== room.motion) patch.motion = motion;
    /* Only when the host changed it: a recording with no cam, or left as
       it was, never names the column. */
    const camNext = hasCam ? camOn : camWas;
    if (camNext !== camWas) patch.recording_cam = camNext;
    if (!dry) {
      const { data: row, error: err } = await supabase.from("debate_rooms").update(patch).eq("id", room.id).select("id").maybeSingle();
      if (err || !row) {
        setBusy(null);
        setError(err?.message.replace(/^.*?:\s*/, "") || "Couldn't save. Only the host can post the recording.");
        return;
      }
    }
    setBusy(null);
    onSaved?.({ motion, about: newAbout, visibility: next, trim_start: trim.start, trim_end: trim.end, cam: camNext });
    if (from === "ended") {
      setSavedTrim(trim);
      setStep(next === "posted" ? "posted" : "private");
    } else onClose();
  };

  /* From the question: keep it, as it is, to themselves. */
  const keepPrivate = async () => {
    if (busy) return;
    setBusy("private");
    setError(null);
    if (!dry) {
      const { data: row, error: err } = await supabase.from("debate_rooms").update({ recording_visibility: "private" }).eq("id", room.id).select("id").maybeSingle();
      if (err || !row) { setBusy(null); setError("Couldn't save that. Try again."); return; }
    }
    setBusy(null);
    onSaved?.({ motion: room.motion, about, visibility: "private", trim_start: room.recording_trim_start ?? null, trim_end: room.recording_trim_end ?? null, cam: camWas });
    setStep("private");
  };

  const askDelete = (at: "ask" | "details") => {
    if (busy) return;
    Keyboard.dismiss();
    setError(null);
    setDeleteFrom(at);
    setStep("delete");
  };
  const cancelDelete = () => {
    if (busy) return;
    setError(null);
    if (deleteFrom === "page") onClose();
    else setStep(deleteFrom);
  };
  /* For good, and at once: the video, its transcript, fact checks and
     clips (the site does it: replay.ts's deleteRecording). A made-up
     state asks the site for nothing, and only shows what follows. */
  const remove = async () => {
    if (busy) return;
    setBusy("delete");
    setError(null);
    if (!dry) {
      const r = await deleteRecording({ token: session?.access_token, pass }, room.id);
      if (!r.ok) {
        setBusy(null);
        setError(r.error);
        return;
      }
    }
    onDeleted?.();
    /* From its page there is nothing left to edit: the sheet goes (its
       buttons held still while it does), and the page says it's deleted.
       After the live, the sheet says so. */
    if (from === "page") {
      onClose();
      return;
    }
    setBusy(null);
    setStep("deleted");
  };

  const day = deleteDay(room);
  const foot = { paddingBottom: insets.bottom + 16 };

  const ask = () => (
    <View style={[SHEET_STYLE, foot]}>
      <Grabber />
      <SheetHeader title="Room ended" sub="Post the recording?" onClose={onClose} />
      <View style={{ paddingHorizontal: 20, gap: 14 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 10, borderRadius: 14, backgroundColor: FIELD }}>
          <View style={{ width: 96, aspectRatio: 16 / 9, borderRadius: 8, overflow: "hidden", backgroundColor: "#000", alignItems: "center", justifyContent: "center" }}>
            {room.thumbnail_url ? <Img uri={room.thumbnail_url} style={{ width: "100%", height: "100%" }} /> : <Ionicons name="videocam-outline" size={18} color="#8b8b94" />}
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text numberOfLines={2} style={{ color: TEXT, fontFamily: fonts.semi, fontSize: 14.5, lineHeight: 19 }}>{room.motion}</Text>
            <Text style={{ color: MUTED, fontFamily: fonts.body, fontSize: 12.5 }}>
              {ready ? `Recorded · ${fmt(duration)}` : rec.state === "stuck" ? "Recorded" : "Saving the recording…"}
            </Text>
          </View>
        </View>
        <Text style={{ color: DIM, fontFamily: fonts.body, fontSize: 13, lineHeight: 19 }}>
          Only you can see it until you post it. Either way it&apos;s deleted {RETENTION_DAYS} days after the room ended{day ? `, on ${day}` : ""}.
        </Text>
        {!!error && <ErrorBox>{error}</ErrorBox>}
        <View style={{ gap: 10 }}>
          <YellowButton label="Post it" disabled={!!busy} onPress={() => { setError(null); setStep("details"); }} />
          <Plain label={busy === "private" ? "Saving…" : "Keep it private"} disabled={!!busy} onPress={() => { void keepPrivate(); }} />
        </View>
        {/* Under the two choices: put it off, or delete it. */}
        <View style={{ flexDirection: "row", justifyContent: "center", gap: 14 }}>
          <LinkButton label="Decide later" disabled={!!busy} onPress={onClose} />
          <LinkButton danger label="Delete it" disabled={!!busy} onPress={() => askDelete("ask")} />
        </View>
      </View>
    </View>
  );

  /* The question before a recording is deleted. Its head is the sheets'
     own (sheetParts' SheetHeader), with the question free to take a
     second line on a narrow phone and not be cut short. */
  const confirmDelete = () => (
    <View style={[SHEET_STYLE, foot]}>
      <Grabber />
      <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12, paddingTop: 10, paddingHorizontal: 20, paddingBottom: 14 }}>
        <Text accessibilityRole="header" style={{ flex: 1, color: TEXT, fontFamily: fonts.title, fontSize: 24, letterSpacing: -0.4 }}>Delete this recording?</Text>
        <CloseButton onPress={cancelDelete} />
      </View>
      <View style={{ paddingHorizontal: 20, gap: 14 }}>
        <Text style={{ color: "#c9c9d2", fontFamily: fonts.body, fontSize: 14, lineHeight: 20 }}>
          The video is deleted for good, with its transcript, fact checks and clips. The discussion and its comments stay. This can&apos;t be undone.
        </Text>
        {!!error && <ErrorBox>{error}</ErrorBox>}
        <View style={{ gap: 10 }}>
          <Plain danger label={busy === "delete" ? "Deleting…" : "Delete recording"} disabled={!!busy} onPress={() => { void remove(); }} />
          <Plain label="Cancel" disabled={!!busy} onPress={cancelDelete} />
        </View>
      </View>
    </View>
  );

  const done = (which: "posted" | "private" | "deleted") => {
    const kept = savedTrim && duration > 0 && (savedTrim.start !== null || savedTrim.end !== null) ? keptLength(savedTrim, duration) : null;
    return (
      <View style={[SHEET_STYLE, foot]}>
        <Grabber />
        <SheetHeader title={which === "posted" ? "Posted" : which === "private" ? "Kept private" : "Recording deleted"} onClose={onClose} />
        <View style={{ paddingHorizontal: 20, gap: 16 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: FIELD, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name={which === "private" ? "lock-closed" : "checkmark"} size={which === "private" ? 18 : 22} color="#fff" />
            </View>
            <Text style={{ flex: 1, color: "#c9c9d2", fontFamily: fonts.body, fontSize: 14, lineHeight: 20 }}>
              {which === "deleted"
                ? "The discussion and its comments are still there."
                : which === "posted"
                  ? `People can watch it now${kept !== null ? `, trimmed to ${fmt(kept)}` : ""}.`
                  : `Only you can watch it. You can post it from its page${day ? ` until it's deleted on ${day}` : " any time before it's deleted"}.`}
            </Text>
          </View>
          <View style={{ gap: 10 }}>
            {/* Nothing left to view of one that was deleted. */}
            {onView && which !== "deleted" && <YellowButton label="View it" disabled={false} onPress={onView} />}
            <Plain label="Done" onPress={onClose} />
          </View>
        </View>
      </View>
    );
  };

  const details = () => {
    const posted = from === "page" && visibility === "posted";
    const kept = handles ? keptLength(toTrim(handles.start, handles.end, duration), duration) : null;
    const trimmed = handles ? handles.start > 0.5 || handles.end < duration - 0.5 : false;
    const back = from === "ended" ? () => { setError(null); setStep("ask"); } : onClose;
    const videoW = width - 40;
    const field = (on: boolean) => ({ paddingHorizontal: 14, paddingTop: 13, paddingBottom: 13, borderRadius: 14, backgroundColor: FIELD, borderWidth: 1, borderColor: on ? FOCUS_EDGE : "transparent", color: TEXT, fontFamily: fonts.body, fontSize: 15.5, lineHeight: 21, textAlignVertical: "top" as const });
    return (
      /* The keyboard lifts the sheet's floor and the sheet gives up height
         to fit, its head and its button staying on screen (KeyboardLift,
         as newRoomSheet.tsx). */
      <KeyboardLift cover pointerEvents="box-none" style={{ flex: 1 }}>
      <View style={[SHEET_STYLE, { flex: 1, marginTop: insets.top + 10 }]}>
        <Grabber />
        <SheetHeader title={posted ? "Edit the recording" : "Post the recording"} onClose={busy ? () => undefined : back} />
        <ScrollView scrollEnabled={!dragging} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 2, paddingBottom: 18, gap: 18 }}>
          {!!error && <ErrorBox>{error}</ErrorBox>}
          <View style={{ width: videoW, height: Math.round((videoW * 9) / 16), borderRadius: 14, overflow: "hidden", backgroundColor: "#000", alignItems: "center", justifyContent: "center" }}>
            {ready ? (
              <VideoView player={player} style={{ width: "100%", height: "100%" }} nativeControls allowsPictureInPicture={false} allowsVideoFrameAnalysis={false} fullscreenOptions={{ enable: false }} contentFit="contain" />
            ) : (
              <View style={{ alignItems: "center", gap: 6, paddingHorizontal: 24 }}>
                {rec.state !== "stuck" && <ActivityIndicator color="#9a9aa6" />}
                <Text style={{ color: "#e5e5ec", fontFamily: fonts.semi, fontSize: 14, textAlign: "center" }}>
                  {rec.state === "stuck" ? "The recording is taking a while to finish" : "Saving the recording…"}
                </Text>
                <Text style={{ color: "#8b8b94", fontFamily: fonts.body, fontSize: 12.5, lineHeight: 18, textAlign: "center" }}>
                  {rec.state === "stuck" ? "You can post it now and trim it later from its page." : "It finishes a few seconds after the stream stops."}
                </Text>
              </View>
            )}
          </View>

          {handles && (
            <View>
              <LabelRow
                label="Trim"
                hint={trimmed && kept !== null ? `${fmt(handles.start)} to ${fmt(handles.end)} · keeps ${fmt(kept)} of ${fmt(duration)}` : `All ${fmt(duration)} · drag the ends to trim`}
              />
              <TrimBar
                duration={duration}
                handles={handles}
                now={now}
                onChange={(next, which) => { setMoved(next); player.currentTime = next[which]; }}
                onDrag={onDrag}
              />
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 }}>
                <Plain small label="Start here" disabled={now >= duration - MIN_KEEP} onPress={() => setMoved(clampHandles(now, handles.end, duration, "start"))} />
                <Plain small label="End here" disabled={now <= MIN_KEEP} onPress={() => setMoved(clampHandles(handles.start, now, duration, "end"))} />
                {trimmed && <LinkButton label="Reset" onPress={() => setMoved({ start: 0, end: duration })} />}
              </View>
            </View>
          )}

          {/* Whether the recording shows the audience: a switch with its
              line under it, as the sheets' other switches are. */}
          {hasCam && (
            <Box>
              <Toggle label="Show the audience" value={camOn} onChange={(v) => { if (!busy) setCamOn(v); }} />
              {/* The site's words, with "On a computer": a phone, here and on
                  the site, has no room beside the video and never draws it. */}
              <Note>
                {camOn
                  ? "On a computer, the amphitheater sits beside the video, with the people who watched and what they wrote in chat."
                  : "Off: the space beside the video stays empty for everyone."}
              </Note>
            </Box>
          )}

          <View>
            <LabelRow label="Title" hint={`${title.length}/${TITLE_MAX}`} />
            <TextInput
              value={title}
              onChangeText={(t) => { setTitle(t.slice(0, TITLE_MAX)); if (error) setError(null); }}
              onFocus={() => setFocus("title")}
              onBlur={() => setFocus(null)}
              placeholder="What was the discussion about?"
              placeholderTextColor={DIM}
              multiline
              submitBehavior="blurAndSubmit"
              returnKeyType="done"
              maxLength={TITLE_MAX}
              accessibilityLabel="Title"
              style={[field(focus === "title"), { minHeight: 50 }]}
            />
            {!!titleIssue && <Text style={{ color: "#ff8a80", fontFamily: fonts.body, fontSize: 12, marginTop: 6 }}>{titleIssue}</Text>}
          </View>

          <View>
            <LabelRow
              label="Description"
              hint={`${aboutLength}/${ABOUT_MAX}${aboutTooTall && !aboutTooLong ? ` · ${FRAME_MAX_LINES} lines at most` : ""}`}
              over={aboutTooLong || aboutTooTall}
            />
            <TextInput
              value={draft}
              onChangeText={(t) => { setDraft(t); if (error) setError(null); }}
              onFocus={() => setFocus("about")}
              onBlur={() => setFocus(null)}
              placeholder="What came up, and what's worth watching for?"
              placeholderTextColor={DIM}
              multiline
              accessibilityLabel="Description"
              style={[field(focus === "about"), { minHeight: 104 }]}
            />
          </View>
        </ScrollView>
        <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 12, gap: 6, borderTopWidth: 1, borderTopColor: LINE }}>
          <YellowButton
            label={busy === "posted" ? (posted ? "Saving…" : "Posting…") : posted ? "Save" : "Post"}
            disabled={!!busy || !title.trim() || !!titleIssue || aboutTooLong || aboutTooTall}
            onPress={() => { void save("posted"); }}
          />
          {/* From its page: take it down again, or delete it. */}
          {from === "page" && (
            <View style={{ flexDirection: "row", justifyContent: "center", gap: 14 }}>
              {visibility !== "private" && (
                <LinkButton label={busy === "private" ? "Saving…" : posted ? "Make it private" : "Keep it private"} disabled={!!busy} onPress={() => { void save("private"); }} />
              )}
              <LinkButton danger label="Delete recording" disabled={!!busy} onPress={() => askDelete("details")} />
            </View>
          )}
        </View>
      </View>
      </KeyboardLift>
    );
  };

  /* One sheet for every step: the one going dissolves as the next rises
     in its place, the scrim never leaving (CardSwitch). */
  return <CardSwitch kind="bottom" current={step} render={(k) => (k === "ask" ? ask() : k === "details" ? details() : k === "delete" ? confirmDelete() : done(k))} />;
}

/** What happens to a recording, for its host: over the app after the
    live (`from="ended"`), or from the past discussion's page. */
export function RecordingPostSheet({ open, room, about, from, startAt, dry = false, onClose, onSaved, onView, onDeleted, onGone }: {
  open: boolean;
  room: PostableRoom | null;
  /** The description as it stands (the room's framing.about). */
  about: string;
  from: "ended" | "page";
  /** "delete": open straight on "Delete this recording?" (Delete on the
      recording's page); Cancel there closes the sheet. Read as it opens. */
  startAt?: "delete";
  /** A made-up state being looked at (the replay page's ?sample=):
      everything works and nothing is saved or deleted. */
  dry?: boolean;
  /** Leaving without (another) answer: Decide later, the ×, Done. */
  onClose: () => void;
  /** After it's posted, kept private, or changed. */
  onSaved?: (result: PostResult) => void;
  /** After the live, once decided: open the past discussion. */
  onView?: () => void;
  /** The host deleted the recording. From its page the sheet closes
      itself too (onClose follows): there is nothing left to edit. */
  onDeleted?: () => void;
  onGone?: () => void;
}) {
  return (
    <SheetModal open={open && !!room} onClose={onClose} onGone={onGone} scrim="rgba(0,0,0,0.78)">
      {room && <Sheet room={room} about={about} from={from} startAt={startAt} dry={dry} onClose={onClose} onSaved={onSaved} onView={onView} onDeleted={onDeleted} />}
    </SheetModal>
  );
}

type EndedRoom = PostableRoom & { host_id: string; status: string; framing: { about?: string | null } | null };

/* recording_started_at says whether it was filmed with room for the
   audience's cam ("Show the audience"). The choice itself isn't read:
   it starts on, and nothing has changed it on a recording nobody has
   decided about yet. */
async function fetchEnded(db: SupabaseClient, roomId: string): Promise<EndedRoom | null> {
  const { data } = await db
    .from("debate_rooms")
    .select("id, motion, host_id, status, recording_url, thumbnail_url, ended_at, recording_expires_at, recording_visibility, recording_trim_start, recording_trim_end, recording_started_at, framing")
    .eq("id", roomId)
    .maybeSingle();
  return (data as unknown as EndedRoom | null) ?? null;
}

/** Over the whole app (app/_layout.tsx): the host closed a stage from
    this phone (roomData's endDiscussion says so), and if the room was
    recorded and nothing has been decided yet, they're asked here,
    wherever closing it left them. */
export function RecordingPostHost() {
  const { session } = useSession();
  const uid = session?.user.id ?? null;
  const pathname = usePathname();
  const [room, setRoom] = useState<EndedRoom | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!uid) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = onStageClosed((roomId) => {
      void fetchEnded(supabase, roomId).then((r) => {
        if (!r || r.host_id !== uid || !r.recording_url || (r.recording_visibility ?? "posted") !== "pending") return;
        /* A beat, for the "Close the stage?" alert and the trip home to
           finish: iOS won't put a sheet up over one that is still going. */
        timer = setTimeout(() => { setRoom(r); setOpen(true); }, 500);
      }, () => undefined);
    });
    return () => { off(); if (timer) clearTimeout(timer); };
  }, [uid]);
  const id = room?.id ?? null;
  const view = () => {
    if (!id) return;
    setOpen(false);
    /* Still standing in the ended room (End discussion from the host's
       panel): the past discussion takes its place. */
    const go = pathname.startsWith("/room/") ? router.replace : router.push;
    setTimeout(() => go({ pathname: "/replay/[id]", params: { id } }), 220);
  };
  return (
    <RecordingPostSheet
      open={open}
      room={room}
      about={room?.framing?.about ?? ""}
      from="ended"
      onClose={() => setOpen(false)}
      onSaved={(r) => setRoom((cur) => (cur ? { ...cur, motion: r.motion, recording_visibility: r.visibility, recording_trim_start: r.trim_start, recording_trim_end: r.trim_end, recording_cam: r.cam, framing: { ...(cur.framing ?? {}), about: r.about } } : cur))}
      onView={view}
      onGone={() => setRoom(null)}
    />
  );
}
