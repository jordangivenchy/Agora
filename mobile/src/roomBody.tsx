/* The room on a phone (app/agora/[id]/page.tsx): the top bar with the
   host, Follow, About and the room's menu; the tag line — live, the
   clock, the audience, the field, the community; the motion; then the
   room itself, as on the site (amphitheater.tsx): the site's own 3D scene
   — the bowl, the crowd in its seats, the line for the mic in the aisle —
   seen from the seats with the discussion strip and the dock of live
   pictures over it, or, from the switch under the stage, from the
   orchestra with the call layout over it (roomTiles.tsx: Discord's square
   grid, or multi-speaker). The hands and the audience are the host's
   sheet's, as on the site.
   A queue-matched duel has no amphitheater — its two speakers, face to
   face, are the whole room. Under both: the queue pill and the host's
   button, the cards, the control pill; the sheets hang off it. */
import { useEffect, useMemo, useRef, useState } from "react";
import { LayoutAnimation, Share, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Pressable } from "./pressable";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { supabase } from "./supabase";
import { useSession } from "./session";
import { Avatar } from "./avatar";
import { ActionSheet, type SheetAction } from "./actionSheet";
import { useUserMenu } from "./userMenu";
import { ReportSheet, type ReportTarget } from "./report";
import { host as seatHost } from "./seats";
import { fmtElapsed, frameNewsKey, roomHost, roomLink, setSeatMuted, type PendingInvite, type RoomDetail, type RoomFraming } from "./roomData";
import type { CallApi } from "./roomCall";
import { useGuests } from "./callPresence";
import { ROLE_LABEL, aisleLine, deriveStageRole, handsUp, isHostRole, onStage, outOfSeat, runsLine, seatName, seatUser, stageMode, stageRefusalText, type Seat, type StageRole } from "./stageModel";
import { syncStage } from "./stageSync";
import { showToast } from "./toast";
import { StageTiles, type StageTile } from "./roomTiles";
import { Amphitheater, type AmphiPerson, type AmphiStagePerson, type AmphiView } from "./amphitheater";
import { ReactionOverlay } from "./reactions";
import { CONTROLS_H, RoomControls, copyRoomLink, useSavedLayout } from "./roomControls";
import { RoomChatSheet, useRoomChat } from "./roomChat";
import { RoomAboutCard, RoomFrameSheet, setAboutOnChat, useAboutOnChat } from "./roomFrame";
import { HostControlsSheet } from "./hostControls";
import { CallSettingsSheet } from "./callSettings";
import { EndedCard, HostButton, InviteCard, MediaErrorCard, NoteRequestSheet, QueuePill } from "./roomCards";
import { BroadcastView } from "./broadcast";
import { topicOf } from "./topics";
import { colors, fonts } from "./theme";

export interface RoomBodyProps {
  room: RoomDetail;
  seats: Seat[];
  meId: string | null;
  myRole: StageRole;
  mySeat: Seat | null;
  call: CallApi;
  duel: boolean;
  communityName: string | null;
  handRaised: boolean;
  handBusy: boolean;
  onToggleHand: () => void;
  onStepDown: () => void;
  invite: PendingInvite | null;
  inviteBusy: boolean;
  onRespondInvite: (accept: boolean) => void;
  /** The invite's card, closed once it has said it can no longer be taken. */
  onCloseInvite: () => void;
  onLeave: () => void;
  onRefresh: () => void;
  following: boolean;
  followBusy: boolean;
  onToggleFollow: () => void;
  onFraming: (f: RoomFraming) => void;
  ended: boolean;
  onWatchReplay: () => void;
  onHome: () => void;
}

const rank = (r: StageRole) => (r === "host" ? 0 : r === "cohost" ? 1 : 2);

/* The scene's sky at the top of the frame (sceneTokens SKY.zenith, the
   amphitheater's own backdrop): the top bar sits on the same night. */
const SKY = "#05070f";
/* A sheet sliding away, before the next is asked for. */
const SHEET_SWAP_MS = 420;

export function RoomBody(p: RoomBodyProps) {
  const { room, seats, meId, myRole, call } = p;
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { openUserMenu } = useUserMenu();
  const { session, pass } = useSession();
  const auth = { token: session?.access_token, pass };
  const [layout, setLayout] = useSavedLayout();
  const [pinned, setPinned] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  /* When the newest chat line read was written: the list keeps only its
     newest lines, so its length can't count what is unread. */
  const [seenChat, setSeenChat] = useState<string | null>(null);
  const [frameOpen, setFrameOpen] = useState(false);
  const [hostOpen, setHostOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [topMenu, setTopMenu] = useState(false);
  const [report, setReport] = useState<ReportTarget | null>(null);
  const [tileSheet, setTileSheet] = useState<{ seat: Seat; role: StageRole } | null>(null);
  /* The amphitheater's vantage: the seats, or the speaker view. A duel has only its two pictures. */
  const [view, setView] = useState<AmphiView>("audience");
  const switchView = () => {
    LayoutAnimation.configureNext(LayoutAnimation.create(220, LayoutAnimation.Types.easeInEaseOut, LayoutAnimation.Properties.opacity));
    setView((v) => (v === "audience" ? "speaker" : "audience"));
  };
  const [areaH, setAreaH] = useState(0);
  /* The top bar's height: it floats over the top of the room, which runs
     behind it to the top of the screen. */
  const [headerH, setHeaderH] = useState(0);
  const messages = useRoomChat(room.id);
  const newestChat = messages.length ? messages[messages.length - 1].created_at : null;
  useEffect(() => { if (chatOpen && newestChat) setSeenChat(newestChat); }, [chatOpen, newestChat]);
  const chatBadge = chatOpen ? 0 : seenChat ? messages.filter((m) => m.created_at > seenChat).length : messages.length;

  /* The clock. */
  const from = room.started_at ?? room.created_at;
  const [elapsed, setElapsed] = useState(() => fmtElapsed(from));
  useEffect(() => {
    setElapsed(fmtElapsed(from));
    const t = setInterval(() => setElapsed(fmtElapsed(from)), 1000);
    return () => clearInterval(t);
  }, [from]);

  /* The frame moved since I last looked: the dot on About. */
  const frameKey = frameNewsKey(room.framing);
  const [seenFrame, setSeenFrame] = useState(frameKey);
  /* The description sits on top of the chat (the site's, 2026-12-10)
     while there is something to read, or the host still has to write it,
     and this phone hasn't hidden it. Seen there counts as seen. */
  const aboutOnChat = useAboutOnChat();
  const aboutText = room.framing?.about ?? "";
  const canWriteAbout = isHostRole(myRole);
  const aboutCard = aboutOnChat && (canWriteAbout || !!aboutText.trim());
  const frameSeen = frameOpen || (chatOpen && aboutCard);
  useEffect(() => { if (frameSeen) setSeenFrame(frameKey); }, [frameSeen, frameKey]);
  const frameNews = !frameSeen && frameKey !== seenFrame;
  /* From the card to the sheet and back: one sheet has to be down before
     the next comes up (actionSheet.tsx), and closing the sheet returns
     to the chat it was opened from. */
  const [frameFromChat, setFrameFromChat] = useState(false);
  const sheetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (sheetTimer.current) clearTimeout(sheetTimer.current); }, []);
  const after = (fn: () => void) => {
    if (sheetTimer.current) clearTimeout(sheetTimer.current);
    sheetTimer.current = setTimeout(() => { sheetTimer.current = null; fn(); }, SHEET_SWAP_MS);
  };
  const openFrameFromChat = () => {
    setChatOpen(false);
    setFrameFromChat(true);
    after(() => setFrameOpen(true));
  };
  const closeFrame = () => {
    setFrameOpen(false);
    if (!frameFromChat) return;
    setFrameFromChat(false);
    after(() => setChatOpen(true));
  };

  const hostUser = roomHost(room);
  const isHostViewer = !!meId && meId === room.host_id;
  const canManage = !!meId && isHostRole(myRole) && !p.duel;
  const topic = room.topic_key ? topicOf(room.topic_key) : null;

  const withRole = useMemo(() => seats.filter((s) => !s.left_at).map((s) => ({ s, role: deriveStageRole(s, room.host_id) })), [seats, room.host_id]);
  const stageSeats = useMemo(() => withRole.filter((x) => onStage(x.role)).sort((a, b) => rank(a.role) - rank(b.role) || a.s.joined_at.localeCompare(b.s.joined_at)), [withRole]);
  /* Who is listening now: everyone in the room who isn't on the stage or
     at the mic — a raised hand is still listening — and the people
     listening without an account, who hold no seat and are known only to
     the call. (viewer_count is everyone who has been in the room while it
     was live, the host and the speakers among them, so a host read as
     their own audience.) */
  const guests = useGuests(room.id);
  const audienceCount = withRole.filter((x) => !onStage(x.role) && x.s.user_id !== room.mic_user_id).length + guests;
  /* One way up per room (stageModel.ts). Everyone with a hand up, first
     to raise first: the host's count. In a room that runs a line they
     stand in the aisle, and that is the queue; in a panel room nobody
     does, and a raised hand stays in its seat as a request. */
  const requests = useMemo(() => handsUp(seats, room), [seats, room]);
  const queue = useMemo(() => aisleLine(seats, room), [seats, room]);
  const amMicHolder = !!meId && room.mic_user_id === meId;
  const myQueuePos = useMemo(() => { if (!meId) return null; const i = queue.findIndex((s) => s.user_id === meId); return i < 0 ? null : i + 1; }, [queue, meId]);
  const canRaise = !!meId && room.status === "live" && !isHostRole(myRole) && myRole !== "speaker";
  /* A speaker a host brought up (not a debater in their own seat, not a
     host) can go back to the audience by themselves, as the mic holder
     can step down from the mic. */
  const canStepDown = !!meId && room.status === "live" && myRole === "speaker" && p.mySeat?.role !== "debater" && !p.duel;
  /* A panel room has no line to stand in: a raised hand is a request,
     and the pill says where it went. */
  const handRequested = !!meId && p.handRaised && !amMicHolder && myQueuePos === null && !runsLine(room) && canRaise;

  /* Every on-stage person gets a tile — the live camera when they have one, the avatar plate otherwise; shares ride along. */
  const tiles = useMemo<StageTile[]>(() => {
    const out: StageTile[] = [];
    const cams = call.tiles.filter((t) => t.source === "camera");
    for (const { s, role } of stageSeats) {
      const u = seatUser(s);
      const cam = cams.find((t) => t.identity === s.user_id) ?? null;
      const local = s.user_id === meId;
      out.push({ key: `${s.user_id}:camera`, identity: s.user_id, username: seatName(s), handle: u?.username ?? null, avatarUrl: u?.avatar_url ?? null, local, source: "camera", micMuted: local ? !call.micOn : !!s.mic_muted, roleLabel: ROLE_LABEL[role], call: cam });
    }
    for (const t of cams) {
      if (out.some((o) => o.identity === t.identity)) continue;
      out.push({ key: t.key, identity: t.identity, username: t.local ? "You" : "Speaker", handle: null, avatarUrl: null, local: t.local, source: "camera", micMuted: false, roleLabel: "Speaker", call: t });
    }
    for (const t of call.tiles.filter((x) => x.source === "screen")) {
      const s = seats.find((x) => x.user_id === t.identity);
      out.push({ key: t.key, identity: t.identity, username: s ? seatName(s) : "Screen", handle: s ? seatUser(s)?.username ?? null : null, avatarUrl: null, local: t.local, source: "screen", micMuted: false, roleLabel: "Screen", call: t });
    }
    return out;
  }, [stageSeats, call.tiles, call.micOn, meId, seats]);

  /* ── The amphitheater's people ── */
  const asPerson = (s: Seat): AmphiPerson => ({ id: s.user_id, name: seatName(s), handle: seatUser(s)?.username ?? null, avatarUrl: seatUser(s)?.avatar_url ?? null });
  const seatedPeople = useMemo(
    /* The mic holder stands at the mic, and in a room that runs a line a
       raised hand waits in the aisle; they leave their seats. In a panel
       room a raised hand stays seated. */
    () => withRole.filter((x) => x.s.role === "spectator" && x.role === "audience" && !outOfSeat(x.s, room)).map((x) => asPerson(x.s)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [withRole, room.mic_user_id, room.stage_mode],
  );
  /* Who is in the seats now: the amphitheatre's crowd, as the site sizes
     it since 2026-12-10. viewer_count sized it until then, which sat the
     host, every speaker and everyone who had since left down in the
     audience as extra figures. */
  const seatedCount = seatedPeople.length + guests;
  const linePeople = useMemo(() => queue.map(asPerson), [queue]); // eslint-disable-line react-hooks/exhaustive-deps
  const micSeat = room.mic_user_id ? withRole.find((x) => x.s.user_id === room.mic_user_id)?.s ?? null : null;
  /* The discussion strip, as the site computes it (stagePanes/paneStrip):
     the two sides' debaters, or the first two on stage by rank, hold the
     stage's panes; the strip is everyone else on stage. The dock is every
     live picture. */
  const strip = useMemo<AmphiStagePerson[]>(() => {
    const overflow = stageSeats.filter((x) => x.s.role !== "debater");
    if (!stageSeats.some((x) => x.s.role === "debater" && x.s.stance === "PRO")) overflow.shift();
    if (!stageSeats.some((x) => x.s.role === "debater" && x.s.stance === "CON")) overflow.shift();
    return overflow.map((x) => ({ ...asPerson(x.s), role: x.role }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageSeats]);
  const dock = useMemo(() => tiles.filter((t) => !!t.call), [tiles]);

  const openPerson = (userId: string, username: string | null, displayName: string | null, isDebater: boolean) => {
    openUserMenu({ userId, username: username ?? "user", displayName }, {
      room: {
        roomId: room.id, isHost: false, targetIsDebater: isDebater, targetIsSpectator: !isDebater,
        audioMutedLocally: call.mutedLocally.has(userId), cameraHiddenLocally: call.hiddenCameras.has(userId),
        onToggleLocalMute: () => call.toggleLocalMute(userId), onToggleHideCamera: () => call.toggleHideCamera(userId),
      },
    });
  };
  const onPressTile = (t: StageTile) => {
    if (t.source === "screen" || t.local) return;
    const seat = seats.find((s) => s.user_id === t.identity);
    const role = seat ? deriveStageRole(seat, room.host_id) : "speaker";
    if (canManage && seat && role !== "host") setTileSheet({ seat, role });
    else openPerson(t.identity, t.handle, t.username, true);
  };
  /* A host's action on someone's tile. What the database refuses is said
     (in the site's words), not dropped; `stage`: it changed who is on
     the stage, so the call's permissions are made to match now
     (stageSync.ts). Either way the room is read again. */
  const hostAct = (fn: () => PromiseLike<{ error: { message: string } | null }>, opts: { stage?: boolean } = {}) => {
    void Promise.resolve(fn()).then(({ error }) => {
      if (error) showToast(stageRefusalText(error.message));
      else if (opts.stage) void syncStage(auth, room.id);
      p.onRefresh();
    }, () => undefined);
  };
  /* Only the room's owner makes or unmakes a co-host, or sends one back
     to the audience, and nobody but the owner changes the owner's own
     place: a co-host is not offered what the database would refuse them. */
  const ownersToMove = !!tileSheet && (tileSheet.role === "cohost" || tileSheet.seat.user_id === room.host_id);
  const tileActions: SheetAction[] = tileSheet ? [
    { label: tileSheet.seat.mic_muted ? "Unmute" : "Mute", onPress: () => hostAct(() => setSeatMuted(supabase, tileSheet.seat.id, !tileSheet.seat.mic_muted)) },
    ...(tileSheet.role === "speaker" && isHostViewer ? [{ label: "Make co-host", onPress: () => hostAct(() => seatHost.setCohost(supabase, room.id, tileSheet.seat, true)) }] : []),
    ...(tileSheet.role === "cohost" && isHostViewer ? [{ label: "Back to speaker", onPress: () => hostAct(() => seatHost.setCohost(supabase, room.id, tileSheet.seat, false)) }] : []),
    ...(!ownersToMove || isHostViewer ? [{ label: "Send to the audience", danger: true, onPress: () => hostAct(() => seatHost.toAudience(supabase, room, tileSheet.seat), { stage: true }) }] : []),
    { label: "More…", onPress: () => openPerson(tileSheet.seat.user_id, seatUser(tileSheet.seat)?.username ?? null, seatName(tileSheet.seat), true) },
  ] : [];

  const onPressStrip = (person: AmphiStagePerson) => {
    if (person.id === meId) return;
    const x = withRole.find((w) => w.s.user_id === person.id);
    if (canManage && x && person.role !== "host") setTileSheet({ seat: x.s, role: person.role });
    else openPerson(person.id, person.handle, person.name, true);
  };

  const shareRoom = () => void Share.share({ message: room.motion, url: roomLink(room) }).catch(() => undefined);
  const reportHost = () => setReport({ userId: room.host_id, username: hostUser?.username ?? "host", context: "room", roomId: room.id });
  const controlsBand = CONTROLS_H + 8 + insets.bottom;
  /* The amphitheater's stage clears the controls, and the pill and the host's button when they show. */
  const bandA = (!!meId && (amMicHolder || myQueuePos !== null || handRequested)) || canManage;
  const amphiInset = controlsBand + 8 + (bandA ? 42 : 0);
  const hlsAudience = !!call.hls;

  return (
    <View style={{ flex: 1, backgroundColor: SKY }}>
      {/* ── The room: the amphitheater and its two vantages, or a duel's two
          pictures — the whole screen, under the top bar. ── */}
      <View style={StyleSheet.absoluteFill} onLayout={(e) => setAreaH(Math.round(e.nativeEvent.layout.height))}>
        {areaH > 0 && headerH > 0 && (p.duel ? (
          <View style={{ position: "absolute", left: 10, top: headerH + 8 }}>
            {hlsAudience ? (
              <BroadcastView url={call.hls!.url} height={Math.round(((width - 20) * 9) / 16)} />
            ) : (
              <StageTiles tiles={tiles} speaking={call.speaking} layout="gallery" pinned={pinned} onPin={setPinned} width={width - 20} height={Math.max(160, areaH - headerH - amphiInset - 16)} onPressTile={onPressTile} />
            )}
          </View>
        ) : (
          <Amphitheater
            width={width}
            height={areaH}
            topInset={headerH}
            view={view}
            onSwitchView={switchView}
            speakerLayout={(area) =>
              hlsAudience ? (
                <View style={{ flex: 1, justifyContent: "center" }}>
                  <BroadcastView url={call.hls!.url} height={Math.round((area.width * 9) / 16)} />
                </View>
              ) : (
                <StageTiles tiles={tiles} speaking={call.speaking} layout={layout} pinned={pinned} onPin={setPinned} width={area.width} height={area.height} onPressTile={onPressTile} />
              )
            }
            bottomInset={amphiInset}
            roomId={room.id}
            audience={seatedPeople}
            viewerCount={seatedCount}
            queue={linePeople}
            micHolder={micSeat && runsLine(room) ? asPerson(micSeat) : null}
            micLive={!!room.mic_user_id && call.speaking.has(room.mic_user_id)}
            strip={strip}
            dock={dock}
            speaking={call.speaking}
            broadcast={hlsAudience ? <BroadcastView url={call.hls!.url} height={72} /> : undefined}
            onPressTile={onPressTile}
            onPressStrip={onPressStrip}
          />
        ))}
        <ReactionOverlay />
      </View>

      {/* ── Top bar: over the room's own sky — the scene runs behind it to the
          top of the screen, so there is no strip and no edge where the
          scene begins; the buttons one family of pills, the title first and
          the room's state in one line under it. ── */}
      <View
        pointerEvents="box-none"
        onLayout={(e) => setHeaderH(Math.round(e.nativeEvent.layout.height))}
        style={{ position: "absolute", top: 0, left: 0, right: 0, paddingTop: insets.top + 4, paddingHorizontal: 10, paddingBottom: 6 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.navigate("/"))} hitSlop={8} accessibilityLabel="Back" style={{ width: 34, height: 34, alignItems: "center", justifyContent: "center", marginLeft: -6 }}>
            <Ionicons name="chevron-back" size={24} color={colors.text} />
          </Pressable>
          <View style={{ flex: 1 }} />
          {hostUser?.username && (
            <Pressable onPress={() => router.push({ pathname: "/u/[username]", params: { username: hostUser.username! } })} accessibilityLabel="The host's profile" style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 30, paddingLeft: 3, paddingRight: 10, borderRadius: 999, backgroundColor: "#0e0e11", borderWidth: 1, borderColor: "#2a2a33", maxWidth: 150 }}>
              <Avatar url={hostUser.avatar_url} name={hostUser.display_name || hostUser.username} size={22} />
              <Text numberOfLines={1} style={{ color: colors.text, fontFamily: fonts.semi, fontSize: 11.5, flexShrink: 1 }}>{hostUser.display_name?.trim() || hostUser.username}</Text>
            </Pressable>
          )}
          {!isHostViewer && (
            <Pressable onPress={p.onToggleFollow} disabled={p.followBusy} style={{ height: 30, paddingHorizontal: 12, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: p.following ? "#0e0e11" : colors.yellow, borderWidth: 1, borderColor: p.following ? "#2a2a33" : colors.yellow, opacity: p.followBusy ? 0.6 : 1 }}>
              <Text style={{ color: p.following ? colors.text : colors.ink, fontFamily: fonts.bold, fontSize: 11.5 }}>{p.following ? "Following ✓" : "Follow"}</Text>
            </Pressable>
          )}
          <Pressable onPress={() => setFrameOpen(true)} accessibilityLabel="About this room" style={{ height: 30, paddingHorizontal: 11, borderRadius: 999, flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#0e0e11", borderWidth: 1, borderColor: "#2a2a33" }}>
            <Ionicons name="information-circle-outline" size={14} color={colors.text} />
            <Text style={{ color: colors.text, fontFamily: fonts.semi, fontSize: 11.5 }}>About</Text>
            {frameNews && <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.yellow }} />}
          </Pressable>
          <Pressable onPress={() => setTopMenu(true)} accessibilityLabel="Room options" style={{ width: 30, height: 30, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: "#0e0e11", borderWidth: 1, borderColor: "#2a2a33" }}>
            <Ionicons name="ellipsis-horizontal" size={16} color={colors.text} />
          </Pressable>
        </View>
        <Text numberOfLines={2} style={{ color: colors.text, fontFamily: fonts.title, fontSize: 15, lineHeight: 19, marginTop: 10 }}>{room.motion}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 5 }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: room.status === "live" ? colors.live : colors.faint }} />
          <Text numberOfLines={1} style={{ flex: 1, color: colors.muted, fontFamily: fonts.body, fontSize: 11 }}>
            <Text style={{ color: room.status === "live" ? colors.live : colors.muted, fontFamily: fonts.bold, letterSpacing: 0.6 }}>
              {room.status === "live" ? "LIVE" : room.status === "created" ? "STARTING SOON" : "DISCUSSION"}
            </Text>
            {` · ${elapsed} · ${audienceCount} in audience`}
            {topic ? ` · ${topic.label}` : ""}{p.communityName ? ` · ${p.communityName}` : ""}
            {call.live && !call.connected ? (call.reconnecting ? " · Reconnecting…" : " · Connecting…") : ""}
          </Text>
        </View>
      </View>

      {/* ── Band A: the pill and the host's button; the cards ── */}
      <View pointerEvents="box-none" style={{ position: "absolute", left: 10, right: 10, bottom: controlsBand + 8, gap: 8 }}>
        {p.ended && <EndedCard room={room} mine={isHostViewer} onWatch={p.onWatchReplay} onHome={p.onHome} />}
        {call.mediaError && <MediaErrorCard message={call.mediaError} settings={call.mediaErrorSettings} onDismiss={call.clearMediaError} />}
        {p.invite && <InviteCard inviterName={p.invite.inviterName} busy={p.inviteBusy} refused={p.invite.refused} onJoin={() => p.onRespondInvite(true)} onDecline={() => p.onRespondInvite(false)} onClose={p.onCloseInvite} />}
        <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" }}>
          {meId ? <QueuePill amMicHolder={amMicHolder} position={myQueuePos} requested={handRequested} /> : <View />}
          {canManage && <HostButton requests={requests.length} onPress={() => setHostOpen(true)} />}
        </View>
      </View>

      {!p.ended && (
        <RoomControls
          call={call}
          onStage={onStage(myRole)}
          canRaise={canRaise}
          handRaised={p.handRaised}
          handBusy={p.handBusy}
          requestsLocked={!!room.speaker_requests_locked && !p.handRaised}
          amMicHolder={amMicHolder}
          canStepDown={canStepDown}
          joinsLine={stageMode(room) === "queue"}
          onToggleHand={p.onToggleHand}
          onStepDown={p.onStepDown}
          onChat={() => setChatOpen(true)}
          chatBadge={chatBadge}
          onLeave={p.onLeave}
          onSettings={() => setSettingsOpen(true)}
          onCopyLink={() => void copyRoomLink(roomLink(room))}
          layout={layout}
          onLayout={setLayout}
          duel={p.duel}
        />
      )}

      {/* ── Sheets ── */}
      <RoomChatSheet
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        roomId={room.id}
        meId={meId}
        messages={messages}
        about={aboutCard ? <RoomAboutCard about={aboutText} canWrite={canWriteAbout} onOpen={openFrameFromChat} onHide={() => setAboutOnChat(false)} /> : null}
      />
      <RoomFrameSheet open={frameOpen} onClose={closeFrame} room={room} seats={seats} myRole={myRole} meId={meId} onChange={p.onFraming} />
      {canManage && meId && <HostControlsSheet open={hostOpen} onClose={() => setHostOpen(false)} room={room} seats={seats} meId={meId} myRole={myRole} onChanged={p.onRefresh} />}
      <CallSettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} call={call} />
      <NoteRequestSheet open={noteOpen} onClose={() => setNoteOpen(false)} room={room} />
      <ReportSheet target={report} onClose={() => setReport(null)} />
      <ActionSheet
        open={topMenu}
        title={room.motion}
        sub={hostUser ? `Hosted by ${hostUser.display_name?.trim() || `@${hostUser.username}`}` : undefined}
        subPerson={hostUser ? { id: room.host_id, username: hostUser.username } : null}
        onClose={() => setTopMenu(false)}
        actions={[
          { label: "Share room", onPress: shareRoom },
          { label: "Copy room link", onPress: () => void copyRoomLink(roomLink(room)) },
          { label: "Request a community note", onPress: () => setNoteOpen(true) },
          { label: "Report stream", onPress: reportHost, danger: true },
          { label: "Report something else", onPress: reportHost, danger: true },
        ]}
      />
      <ActionSheet open={!!tileSheet} title={tileSheet ? seatName(tileSheet.seat) : ""} titlePerson={tileSheet ? { id: tileSheet.seat.user_id, username: seatUser(tileSheet.seat)?.username } : null} sub={tileSheet ? ROLE_LABEL[tileSheet.role] : undefined} actions={tileActions} onClose={() => setTileSheet(null)} />

    </View>
  );
}
