/* About this room (components/agora/RoomFrame.tsx): what the call is
   about, written by the host. Changes ride on the room row, so realtime
   brings them to everyone.

   Two faces, as on the site since 2026-12-10. A card on top of the chat
   keeps it in view, three lines of it, read-only; the sheet opens on the
   About button, or on the card, for writing it (the host) and for
   reading all of it. The card's x hides it, remembered on this phone;
   the sheet's switch brings it back. */
import { useEffect, useState, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Modal, ScrollView, Text, TextInput, View, useWindowDimensions } from "react-native";
import { KeyboardLift } from "./sheetModal";
import { Pressable } from "./pressable";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { supabase } from "./supabase";
import { RichText } from "./richText";
import { BODY_MIN, cleanTextError } from "./cleanText";
import { ABOUT_MAX, FRAME_MAX_LINES, frameLength, frameLines, setRoomFrame, type RoomDetail, type RoomFraming } from "./roomData";
import { isHostRole, seatName, seatUser, type Seat, type StageRole } from "./stageModel";
import { colors, fonts } from "./theme";
import { Toggle } from "./sheetParts";

/* Whether the card shows on top of the chat: this phone's choice, on
   until someone hides it (the site keeps the same in the browser). */
const DOCK_KEY = "agora:room:aboutOnChat";
let docked = true;
let dockRead = false;
const dockSubs = new Set<() => void>();
function subscribeDock(fn: () => void): () => void {
  dockSubs.add(fn);
  if (!dockRead) {
    dockRead = true;
    AsyncStorage.getItem(DOCK_KEY).then((v) => {
      if (v !== "0" || !docked) return;
      docked = false;
      dockSubs.forEach((f) => f());
    }, () => undefined);
  }
  return () => {
    dockSubs.delete(fn);
  };
}
const readDock = () => docked;
export function setAboutOnChat(on: boolean): void {
  if (docked === on) return;
  docked = on;
  dockRead = true;
  dockSubs.forEach((f) => f());
  AsyncStorage.setItem(DOCK_KEY, on ? "1" : "0").catch(() => undefined);
}
export function useAboutOnChat(): boolean {
  return useSyncExternalStore(subscribeDock, readDock, readDock);
}

/** The card on top of the chat. A press anywhere on it opens the sheet. */
export function RoomAboutCard({ about, canWrite, onOpen, onHide }: { about: string; canWrite: boolean; onOpen: () => void; onHide: () => void }) {
  return (
    <View accessibilityLabel="About this room" style={{ borderBottomWidth: 1, borderColor: "#1f1f26" }}>
      <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 14, paddingRight: 6, paddingTop: 6 }}>
        <Text style={{ flex: 1, color: "#9aa0ac", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase" }}>About this room</Text>
        <Pressable onPress={onOpen} hitSlop={6} accessibilityLabel={canWrite ? "Edit" : "Read it all"} style={{ width: 30, height: 28, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name={canWrite ? "pencil" : "expand-outline"} size={13} color={colors.muted} />
        </Pressable>
        <Pressable onPress={onHide} hitSlop={6} accessibilityLabel="Hide the card" style={{ width: 30, height: 28, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="close" size={16} color={colors.muted} />
        </Pressable>
      </View>
      <Pressable onPress={onOpen} accessibilityLabel={canWrite ? "Edit" : "Read it all"} style={{ paddingHorizontal: 14, paddingBottom: 10 }}>
        {about.trim() ? (
          <RichText text={about} numberOfLines={3} style={{ color: "#e7e9ee", fontFamily: fonts.body, fontSize: 13, lineHeight: 19 }} />
        ) : (
          <Text style={{ color: "#9aa0ac", fontFamily: fonts.body, fontSize: 13, lineHeight: 19 }}>Say what this room is about.</Text>
        )}
      </Pressable>
    </View>
  );
}

function timeAgo(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export function RoomFrameSheet({ open, onClose, room, seats, myRole, onChange }: {
  open: boolean; onClose: () => void; room: RoomDetail; seats: Seat[]; myRole: StageRole; meId: string | null; onChange: (framing: RoomFraming) => void;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const framing = room.framing ?? null;
  const canWrite = isHostRole(myRole);
  const onChat = useAboutOnChat();
  const [aboutDraft, setAboutDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) { setAboutDraft(null); setError(null); }
  }, [open]);

  const serverAbout = framing?.about ?? "";
  const about = aboutDraft ?? serverAbout;
  const aboutDirty = about.trim() !== serverAbout.trim();
  const aboutLen = frameLength(about);
  const aboutLinesN = frameLines(about);
  const aboutOver = aboutLen > ABOUT_MAX || aboutLinesN > FRAME_MAX_LINES;
  const writerSeat = framing?.about_by ? seats.find((s) => s.user_id === framing.about_by) : null;
  const writer = writerSeat ? seatName(writerSeat) : "the host";

  const saveAbout = async () => {
    if (aboutOver || busy) return;
    const issue = cleanTextError(about, BODY_MIN);
    if (issue) { setError(issue); return; }
    setBusy(true);
    setError(null);
    const r = await setRoomFrame(supabase, room.id, about.trim());
    setBusy(false);
    if (r.error) { setError(r.error); return; }
    if (r.framing) onChange(r.framing);
    setAboutDraft(null);
  };

  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable onPress={onClose} style={{ flex: 1 }} accessibilityLabel="Close" />
      <KeyboardLift>
        <View style={{ maxHeight: Math.round(height * 0.8), backgroundColor: "#0b0b0d", borderTopLeftRadius: 18, borderTopRightRadius: 18, borderWidth: 1, borderBottomWidth: 0, borderColor: "#26262e" }}>
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 }}>
            <Ionicons name="information-circle-outline" size={16} color={colors.gold} />
            <Text style={{ color: colors.text, fontFamily: fonts.title, fontSize: 15, marginLeft: 6 }}>About this room</Text>
            <View style={{ flex: 1 }} />
            <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Close" style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="close" size={20} color={colors.muted} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 16 }} keyboardShouldPersistTaps="handled">
            {canWrite ? (
              <View>
                <TextInput
                  value={about}
                  onChangeText={setAboutDraft}
                  multiline
                  placeholder="What's this room about?"
                  placeholderTextColor={colors.faint}
                  style={{ minHeight: 88, maxHeight: 200, borderRadius: 10, borderWidth: 1, borderColor: aboutOver ? colors.red : "#2a2a33", backgroundColor: "#111114", color: colors.text, fontFamily: fonts.body, fontSize: 13.5, lineHeight: 19, padding: 10, textAlignVertical: "top" }}
                />
                <View style={{ flexDirection: "row", alignItems: "center", marginTop: 6 }}>
                  <Text style={{ color: aboutOver ? colors.red : colors.faint, fontFamily: fonts.body, fontSize: 11 }}>
                    {aboutLen}/{ABOUT_MAX} · {aboutLinesN}/{FRAME_MAX_LINES} lines{aboutLen > ABOUT_MAX ? " · too long" : aboutLinesN > FRAME_MAX_LINES ? " · too many lines" : framing?.about_at ? ` · updated ${timeAgo(framing.about_at)}` : ""}
                  </Text>
                  <View style={{ flex: 1 }} />
                  <Pressable onPress={() => void saveAbout()} disabled={!aboutDirty || aboutOver || busy} style={{ paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, backgroundColor: !aboutDirty || aboutOver || busy ? colors.off : colors.yellow }}>
                    <Text style={{ color: !aboutDirty || aboutOver || busy ? colors.offInk : colors.ink, fontFamily: fonts.bold, fontSize: 12.5 }}>{busy ? "Saving…" : "Save"}</Text>
                  </Pressable>
                </View>
              </View>
            ) : serverAbout.trim() ? (
              <View>
                <RichText text={serverAbout} style={{ color: "#e6e6ee", fontFamily: fonts.body, fontSize: 13.5, lineHeight: 20 }} />
                <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 11, marginTop: 6 }}>
                  Written by {writer}{framing?.about_at ? ` · ${timeAgo(framing.about_at)}` : ""}
                </Text>
              </View>
            ) : (
              <Text style={{ color: colors.faint, fontFamily: fonts.body, fontSize: 12.5 }}>The host hasn&apos;t written anything yet.</Text>
            )}
            {error && <Text style={{ color: "#fca5a5", fontFamily: fonts.body, fontSize: 12, marginTop: 12 }}>{error}</Text>}
            {/* The card's x hides it on top of the chat; this brings it back. */}
            <View style={{ marginTop: 14, paddingTop: 4, borderTopWidth: 1, borderColor: "#1f1f26" }}>
              <Toggle label="Show it on top of chat" value={onChat} onChange={setAboutOnChat} />
            </View>
          </ScrollView>
        </View>
      </KeyboardLift>
    </Modal>
  );
}
