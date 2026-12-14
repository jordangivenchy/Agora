/* Host controls (components/agora/HostControls.tsx), the curation
   surface only hosts and co-hosts see, as a sheet with the site's four
   tabs, and one way up per room (stageModel.ts has the model; the Room
   tab switches it):

     The line (queue)
       Line     — raised hands in order: Bring up next / Dismiss
       Audience — searchable list: Profile / Remove
     Panel
       Requests — raised hands: Bring up / Dismiss
       Audience — searchable list: Invite / Make speaker / Profile / Remove
     Both
       Stage    — current speakers: Mute / To audience / (host) co-host
       Room     — the mode, lock requests, mute all, end, the thumbnail

   A room read without the mode shows both sets, as it did before.
   Moving someone on or off the stage goes through the database's
   functions, which check who is asking (seats.ts); realtime brings the
   result to everyone, and the call's permissions are made to match at
   once (stageSync.ts). */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Image, Modal, ScrollView, Text, TextInput, View, useWindowDimensions } from "react-native";
import { KeyboardLift } from "./sheetModal";
import { Pressable } from "./pressable";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { supabase } from "./supabase";
import { useSession } from "./session";
import { Avatar } from "./avatar";
import { host as seatHost } from "./seats";
import { pickImage, type PickedImage } from "./postImages";
import { uploadRoomThumbnail } from "./roomThumbnail";
import { ThumbCropModal } from "./thumbCrop";
import { advanceQueue, egress, endDiscussion, fetchOpenInvites, muteAllSpeakers, removeFromRoom, sendInvite, setAutoAdvance, setSeatMuted, watchRoomInvites, type OpenInvite, type RoomDetail } from "./roomData";
import { ROLE_LABEL, deriveStageRole, handsUp, inviteTimeLeft, isHostRole, onStage, seatName, seatUser, stageMode, stageRefusalText, type Seat, type StageMode, type StageRole } from "./stageModel";
import { syncStage } from "./stageSync";
import { colors, fonts } from "./theme";

type Tab = "requests" | "audience" | "stage" | "room";
const MIGRATION_HINT = "This needs the stage-roles migration applied to the database.";

function Act({ label, onPress, primary, danger, disabled, wide }: { label: string; onPress: () => void; primary?: boolean; danger?: boolean; disabled?: boolean; wide?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={{ paddingHorizontal: 10, height: 30, borderRadius: 8, alignItems: "center", justifyContent: "center", alignSelf: wide ? "stretch" : "auto", backgroundColor: primary ? (disabled ? colors.off : colors.yellow) : "#141418", borderWidth: 1, borderColor: primary ? (disabled ? colors.off : colors.yellow) : danger ? colors.red : "#2a2a33", opacity: disabled && !primary ? 0.45 : 1 }}>
      <Text style={{ color: primary ? (disabled ? colors.offInk : colors.ink) : danger ? "#ff9d92" : colors.text, fontFamily: fonts.semi, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}

/* `place`: their number in the line, shown where the raised hand would be. */
function Row({ seat, role, place, children }: { seat: Seat; role: StageRole; place?: number; children: React.ReactNode }) {
  const u = seatUser(seat);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 7, borderBottomWidth: 1, borderColor: "#17171c" }}>
      {place !== undefined ? (
        <Text accessibilityLabel={`Number ${place} in line`} style={{ width: 18, textAlign: "center", color: "#8a90a0", fontFamily: fonts.bold, fontSize: 12, fontVariant: ["tabular-nums"] }}>{place}</Text>
      ) : (
        seat.hand_raised_at && !onStage(role) && <Ionicons name="hand-left" size={13} color={colors.yellow} />
      )}
      <Avatar url={u?.avatar_url} name={seatName(seat)} size={28} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.text, fontFamily: fonts.semi, fontSize: 12.5 }}>{seatName(seat)}</Text>
        </View>
        <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 10.5 }}>{ROLE_LABEL[role]}</Text>
      </View>
      <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap", justifyContent: "flex-end", maxWidth: "58%" }}>{children}</View>
    </View>
  );
}

const Head = ({ t, first }: { t: string; first?: boolean }) => <Text style={{ color: "rgba(255,255,255,0.5)", fontFamily: fonts.semi, fontSize: 10, letterSpacing: 0.9, marginTop: first ? 2 : 14, marginBottom: 6 }}>{t.toUpperCase()}</Text>;
const Hint = ({ t }: { t: string }) => <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 11, lineHeight: 15, marginTop: 6 }}>{t}</Text>;

/* The line or a panel: two choices side by side, the one in use in yellow. */
const MODES: [StageMode, string][] = [["queue", "The line"], ["panel", "Panel"]];
function ModeOpt({ label, on, disabled, onPress }: { label: string; on: boolean; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={disabled || on} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: disabled && !on }} style={{ flex: 1, height: 34, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: "#141418", borderWidth: 1, borderColor: on ? colors.yellow : "#2a2a33" }}>
      <Text style={{ color: on ? colors.yellow : disabled ? colors.offInk : "#cfd3dc", fontFamily: fonts.bold, fontSize: 12.5 }}>{label}</Text>
    </Pressable>
  );
}

export function HostControlsSheet({ open, onClose, room, seats, meId, myRole, onChanged }: { open: boolean; onClose: () => void; room: RoomDetail; seats: Seat[]; meId: string; myRole: StageRole; onChanged: () => void }) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { session, pass } = useSession();
  const auth = { token: session?.access_token, pass };
  /* The newest pass and token, for what is asked later than this draw. */
  const authRef = useRef(auth);
  authRef.current = auth;
  const [tab, setTab] = useState<Tab>("requests");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const isPrimaryHost = meId === room.host_id;

  const active = useMemo(() => seats.filter((s) => !s.left_at && s.user_id !== meId), [seats, meId]);
  const withRole = useMemo(() => active.map((s) => ({ s, role: deriveStageRole(s, room.host_id) })), [active, room.host_id]);
  /* Everyone with a hand up, first to raise first: the line in a queue
     room, the requests in a panel room. */
  const requests = useMemo(() => handsUp(active, room), [active, room]);
  /* Which way up this room runs; null for a room read without the mode
     (both sets of controls, as before). */
  const mode = stageMode(room);
  const line = mode !== "panel";
  const panel = mode !== "queue";
  const audience = useMemo(() => {
    const q = search.trim().toLowerCase();
    return withRole.filter(({ role }) => role === "audience").filter(({ s }) => !q || (seatUser(s)?.username ?? "").toLowerCase().includes(q) || seatName(s).toLowerCase().includes(q));
  }, [withRole, search]);
  const stage = useMemo(() => withRole.filter(({ role }) => onStage(role)), [withRole]);

  /* `stage`: the action changed who is on the stage, so the call's
     permissions are made to match now (stageSync.ts): the person brought
     up can speak within a moment, and one sent back stops being heard,
     without waiting on their own phone to notice. */
  async function run(key: string, fn: () => PromiseLike<{ error: { message: string } | null }>, opts: { stage?: boolean } = {}) {
    setBusy(key);
    setNotice(null);
    try {
      const { error } = await fn();
      if (error) {
        /* A refusal the database spells out is said in the site's words
           (stageRefusalText); anything else that names the stage's
           columns is a database without them. */
        const said = stageRefusalText(error.message);
        setNotice(said !== error.message ? said : /stage_role|stage_invites|speaker_requests_locked/.test(error.message) ? MIGRATION_HINT : said);
      } else {
        if (opts.stage) void syncStage(authRef.current, room.id);
        onChanged();
      }
    } finally {
      setBusy(null);
    }
  }

  /* Invites that are still waiting for an answer (two minutes, then they
     lapse): their rows read "Invited" instead of offering another. */
  const [invites, setInvites] = useState<OpenInvite[]>([]);
  const [invitesReadAt, setInvitesReadAt] = useState(0);
  const loadInvites = useCallback(async () => {
    const list = await fetchOpenInvites(supabase, room.id);
    setInvites(list);
    setInvitesReadAt(Date.now());
  }, [room.id]);
  useEffect(() => {
    if (!open) return;
    void loadInvites();
    return watchRoomInvites(supabase, room.id, () => void loadInvites());
  }, [open, loadInvites, room.id]);
  /* When the next one lapses, look again. */
  useEffect(() => {
    if (!open || invites.length === 0) return;
    const soonest = Math.min(...invites.map((i) => inviteTimeLeft(i.created_at, invitesReadAt)));
    const t = setTimeout(() => void loadInvites(), Math.max(1000, soonest + 500));
    return () => clearTimeout(t);
  }, [open, invites, invitesReadAt, loadInvites]);
  const invited = useMemo(() => new Set(invites.map((i) => i.invitee_id)), [invites]);

  const invite = (s: Seat) =>
    run(`invite-${s.id}`, async () => {
      const sent = await sendInvite(supabase, room.id, meId, s.user_id);
      if (!sent.error) void loadInvites();
      return sent;
    });
  const makeSpeaker = (s: Seat) => run(`speaker-${s.id}`, () => seatHost.bringUp(supabase, room.id, s), { stage: true });
  const dismiss = (s: Seat) => run(`dismiss-${s.id}`, () => seatHost.dismiss(supabase, s.id));
  const setMuted = (s: Seat, muted: boolean) => run(`mute-${s.id}`, () => setSeatMuted(supabase, s.id, muted));
  const toAudience = (s: Seat) => run(`down-${s.id}`, () => seatHost.toAudience(supabase, room, s), { stage: true });
  const remove = (s: Seat) => run(`remove-${s.id}`, () => removeFromRoom(supabase, s.id), { stage: true });
  const setCohost = (s: Seat, make: boolean) => run(`cohost-${s.id}`, () => seatHost.setCohost(supabase, room.id, s, make));
  const toggleLock = () => run("lock", () => seatHost.lockRequests(supabase, room.id, !room.speaker_requests_locked));
  const setMode = (next: StageMode) => run("mode", () => seatHost.setMode(supabase, room.id, next));
  const bringUpNext = () => run("advance", () => advanceQueue(supabase, room.id), { stage: true });
  const toggleAuto = () => run("auto", () => setAutoAdvance(supabase, room.id, !room.queue_auto_advance));
  const muteAll = () => run("muteall", () => muteAllSpeakers(supabase, room.id));
  const end = () =>
    Alert.alert("End this discussion for everyone?", undefined, [
      { text: "Cancel", style: "cancel" },
      { text: "End discussion", style: "destructive", onPress: () => void run("end", () => endDiscussion(supabase, room.id)).then(() => { void egress(auth, room.id, { action: "stop_all" }); onClose(); }) },
    ]);
  const profile = (s: Seat) => {
    const u = seatUser(s);
    if (!u?.username) return;
    onClose();
    setTimeout(() => router.push({ pathname: "/u/[username]", params: { username: u.username! } }), 320);
  };

  /* The thumbnail: the 16:9 picture on the room's card, the host's own folder. */
  const [thumbUrl, setThumbUrl] = useState<string | null>(room.thumbnail_url);
  const [thumbBusy, setThumbBusy] = useState(false);
  const [thumbError, setThumbError] = useState<string | null>(null);
  useEffect(() => { setThumbUrl(room.thumbnail_url); }, [room.thumbnail_url]);
  /* A picked picture is fitted to the card's 16:9 first (thumbCrop.tsx), then goes up. */
  const [fitting, setFitting] = useState<PickedImage | null>(null);
  const changeThumbnail = async () => {
    setThumbError(null);
    try {
      const img = await pickImage();
      if (img) setFitting(img);
    } catch (e) {
      setThumbError(e instanceof Error && e.message ? e.message : "Couldn't pick a picture.");
    }
  };
  const uploadThumbnail = async (img: PickedImage) => {
    setFitting(null);
    setThumbError(null);
    try {
      setThumbBusy(true);
      const url = await uploadRoomThumbnail(room.host_id, room.id, img);
      setThumbUrl(`${url}?t=${Date.now()}`);
      onChanged();
    } catch (e) {
      setThumbError(e instanceof Error && e.message ? e.message : "Thumbnail update failed — try again.");
    } finally {
      setThumbBusy(false);
    }
  };

  /* A big room sends its new listeners to the broadcast, and the stream
     for that starts by itself, on the server (the site's
     lib/overflowBroadcast). There was a Start/Stop button for it here,
     which in a recorded room stopped the recording; now there is one
     line, shown only while it is happening. Asked of the site when the
     sheet opens and every half minute while it stays open: the count and
     the ceiling are the server's, and it answers only the room's owner. */
  const [bigRoom, setBigRoom] = useState(false);
  const roomLive = room.status === "live";
  useEffect(() => {
    if (!open || !roomLive || !isPrimaryHost) return;
    let gone = false;
    const ask = () => {
      void egress(authRef.current, room.id, { action: "status" }).then(({ ok, data }) => {
        if (gone || (!ok && data.error === "unreachable")) return;
        setBigRoom(ok && !!(data.overflow as { on?: unknown } | null | undefined)?.on);
      });
    };
    ask();
    const every = setInterval(ask, 30_000);
    return () => {
      gone = true;
      clearInterval(every);
    };
  }, [open, roomLive, isPrimaryHost, room.id]);

  const tabs: [Tab, string][] = [["requests", `${mode === "queue" ? "Line" : "Requests"}${requests.length ? ` · ${requests.length}` : ""}`], ["audience", "Audience"], ["stage", "Stage"], ["room", "Room"]];
  const off = busy !== null;
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <ThumbCropModal image={fitting} onCancel={() => setFitting(null)} onDone={(cut) => void uploadThumbnail(cut)} />
      <Pressable onPress={onClose} style={{ flex: 1 }} accessibilityLabel="Close" />
      <KeyboardLift>
        <View style={{ height: Math.round(height * 0.66), backgroundColor: "#0b0b0d", borderTopLeftRadius: 18, borderTopRightRadius: 18, borderWidth: 1, borderBottomWidth: 0, borderColor: "#26262e" }}>
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingTop: 12, gap: 6 }}>
            <Ionicons name="ribbon-outline" size={15} color={colors.gold} />
            <Text style={{ color: colors.text, fontFamily: fonts.title, fontSize: 14.5 }}>Host controls</Text>
            <View style={{ flex: 1 }} />
            <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Close" style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}><Ionicons name="close" size={20} color={colors.muted} /></Pressable>
          </View>
          <View style={{ flexDirection: "row", paddingHorizontal: 12, paddingTop: 6, gap: 4, borderBottomWidth: 1, borderColor: "#17171c" }}>
            {tabs.map(([key, label]) => (
              <Pressable key={key} onPress={() => setTab(key)} style={{ paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 2, borderColor: tab === key ? colors.yellow : "transparent" }}>
                <Text style={{ color: tab === key ? colors.text : colors.muted, fontFamily: fonts.semi, fontSize: 12.5 }}>{label}</Text>
              </Pressable>
            ))}
          </View>
          {isPrimaryHost && roomLive && bigRoom && (
            <Text accessibilityRole="text" style={{ color: "#cfd3dc", fontFamily: fonts.body, fontSize: 12, lineHeight: 17, paddingHorizontal: 14, paddingVertical: 9, borderBottomWidth: 1, borderColor: "#17171c" }}>Big room: new listeners join the broadcast, about 10 seconds behind.</Text>
          )}
          {notice && <Text style={{ color: "#fca5a5", fontFamily: fonts.body, fontSize: 11.5, paddingHorizontal: 14, paddingTop: 8 }}>{notice}</Text>}
          <ScrollView contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: insets.bottom + 16 }} keyboardShouldPersistTaps="handled">
            {tab === "requests" && (
              <View>
                {line && (
                  <View style={{ flexDirection: "row", gap: 6, paddingVertical: 10, flexWrap: "wrap" }}>
                    <Act label="Bring up next" primary disabled={off || requests.length === 0} onPress={bringUpNext} />
                    {isPrimaryHost && <Act label={`Auto-advance: ${room.queue_auto_advance ? "On" : "Off"}`} primary={!!room.queue_auto_advance} disabled={off} onPress={toggleAuto} />}
                  </View>
                )}
                {requests.length === 0 && <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 12.5, paddingVertical: 10 }}>{mode === "queue" ? "Nobody is in line." : "No raised hands."}</Text>}
                {requests.map((s, i) => (
                  <Row key={s.id} seat={s} role="audience" place={mode === "queue" ? i + 1 : undefined}>
                    {/* A panel: they asked, so bring them straight up. The
                        line has "Bring up next". A room read without the
                        mode keeps the older Invite. */}
                    {mode === "panel" && <Act label="Bring up" primary disabled={off} onPress={() => makeSpeaker(s)} />}
                    {mode === null && <Act label={invited.has(s.user_id) ? "Invited" : "Invite"} primary disabled={off || invited.has(s.user_id)} onPress={() => invite(s)} />}
                    <Act label="Dismiss" disabled={off} onPress={() => dismiss(s)} />
                  </Row>
                ))}
              </View>
            )}
            {tab === "audience" && (
              <View>
                <TextInput value={search} onChangeText={setSearch} placeholder="Search audience…" placeholderTextColor={colors.faint} style={{ marginTop: 10, height: 36, borderRadius: 8, paddingHorizontal: 10, backgroundColor: "#111114", borderWidth: 1, borderColor: "#2a2a33", color: colors.text, fontFamily: fonts.body, fontSize: 13 }} />
                {audience.length === 0 && <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 12.5, paddingVertical: 10 }}>Nobody here matches.</Text>}
                {audience.map(({ s }) => (
                  <Row key={s.id} seat={s} role="audience">
                    {/* Bringing someone of your choosing onto the stage is
                        what a panel is; the line has one way up. */}
                    {panel && <Act label={invited.has(s.user_id) ? "Invited" : "Invite"} primary disabled={off || invited.has(s.user_id)} onPress={() => invite(s)} />}
                    {panel && <Act label="Make speaker" disabled={off} onPress={() => makeSpeaker(s)} />}
                    <Act label="Profile" onPress={() => profile(s)} />
                    <Act label="Remove" danger disabled={off} onPress={() => remove(s)} />
                  </Row>
                ))}
              </View>
            )}
            {tab === "stage" && (
              <View>
                {stage.length === 0 && <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 12.5, paddingVertical: 10 }}>Stage is empty.</Text>}
                {stage.map(({ s, role }) => (
                  <Row key={s.id} seat={s} role={role}>
                    <Act label={s.mic_muted ? "Unmute" : "Mute"} disabled={off} onPress={() => setMuted(s, !s.mic_muted)} />
                    {/* Nobody but the owner changes the owner's own place. */}
                    {!isHostRole(role) && (isPrimaryHost || s.user_id !== room.host_id) && <Act label="To audience" disabled={off} onPress={() => toAudience(s)} />}
                    {isPrimaryHost && role === "speaker" && <Act label="Co-host" disabled={off} onPress={() => setCohost(s, true)} />}
                    {isPrimaryHost && role === "cohost" && <Act label="Demote" disabled={off} onPress={() => setCohost(s, false)} />}
                  </Row>
                ))}
              </View>
            )}
            {tab === "room" && (
              <View style={{ paddingTop: 10, gap: 8 }}>
                {mode && (
                  <View style={{ paddingBottom: 4 }}>
                    <Head first t="How people come up to speak" />
                    <View accessibilityRole="radiogroup" accessibilityLabel="How people come up to speak" style={{ flexDirection: "row", gap: 6 }}>
                      {MODES.map(([key, label]) => (
                        <ModeOpt key={key} label={label} on={mode === key} disabled={off} onPress={() => { if (mode !== key) void setMode(key); }} />
                      ))}
                    </View>
                    <Hint t={mode === "queue" ? "A raised hand joins the line. You bring the front of the line to the mic, one speaker at a time." : "A raised hand is a request. You bring anyone onto the stage, and several people can be up at once."} />
                  </View>
                )}
                <Act wide label={room.speaker_requests_locked ? "Unlock speaker requests" : "Lock speaker requests"} disabled={off} onPress={toggleLock} />
                <Act wide label="Mute all speakers" disabled={off} onPress={muteAll} />
                {isPrimaryHost && <Act wide label="End discussion" danger disabled={off} onPress={end} />}
                {isPrimaryHost && (
                  <View style={{ borderTopWidth: 1, borderColor: "#1f1f26", marginTop: 4 }}>
                    <Head t="Thumbnail" />
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                      {thumbUrl ? <Image source={{ uri: thumbUrl }} style={{ width: 64, height: 36, borderRadius: 6, borderWidth: 1, borderColor: "#2a2a33" }} /> : <View style={{ width: 64, height: 36, borderRadius: 6, borderWidth: 1, borderStyle: "dashed", borderColor: "#3a3a44" }} />}
                      <Act label={thumbBusy ? "Uploading…" : thumbUrl ? "Change" : "Add image"} disabled={thumbBusy} onPress={() => void changeThumbnail()} />
                    </View>
                    {thumbError && <Text style={{ color: "#fca5a5", fontFamily: fonts.body, fontSize: 11, marginTop: 5 }}>{thumbError}</Text>}
                    <Hint t="The picture on your room's card. You fit it to the card after picking it." />
                  </View>
                )}
                <Hint t={`${myRole === "host" ? "You are the host." : "You are a co-host."} Hosts are set when the discussion is created — co-hosts can be promoted from the Stage tab.`} />
              </View>
            )}
          </ScrollView>
        </View>
      </KeyboardLift>
    </Modal>
  );
}
