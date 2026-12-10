/* The recording and the clip inside a thread, as the site plays them
   there (community/ReplayEmbed, ClipEmbed): a room's discussion thread
   opens on its recording, and a post that shares a clip shows the clip,
   not a bare link (FEATURE-PARITY.md). The app has one video player for
   everything (replayDock.tsx), the way YouTube's app has: so here they
   are the picture at 16:9 with a play button and how long it runs, and a
   tap plays it on its watch page, which shrinks into the corner when you
   come back to the thread. */
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Pressable } from "./pressable";
import { Img } from "./img";
import { supabase } from "./supabase";
import { LengthPill } from "./replayCard";
import { openReplay } from "./replayOpen";
import type { ReplayStamps } from "./duration";
import { formatClipDuration } from "./clips";
import { isPosted } from "../../src/lib/recordingVisibility";
import { colors, fonts } from "./theme";

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

function Picture({ uri, label, onPress, children, below = false }: { uri: string | null; label: string; onPress: () => void; children?: React.ReactNode; below?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => ({ width: "100%", marginTop: below ? 0 : 10, marginBottom: below ? 14 : 0, borderRadius: 12, overflow: "hidden", aspectRatio: 16 / 9, backgroundColor: "#0b0b0d", borderWidth: StyleSheet.hairlineWidth, borderColor: "#2c2c34", alignItems: "center", justifyContent: "center", opacity: pressed ? 0.9 : 1 })}>
      {uri && <Img uri={uri} style={StyleSheet.absoluteFill} />}
      <View style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: "#0b0b0d", borderWidth: 1, borderColor: "#2a2a33", alignItems: "center", justifyContent: "center" }}>
        <Ionicons name="play" size={24} color="#fff" style={{ marginLeft: 3 }} />
      </View>
      {children}
    </Pressable>
  );
}

/** A room's discussion thread: its recording, once there is one to watch. Nothing for other posts. */
export function ReplayEmbed({ postId }: { postId: string }) {
  const [rec, setRec] = useState<(ReplayStamps & { postId: string; id: string; motion: string | null; thumb: string | null; recording_url: string | null }) | null>(null);
  useEffect(() => {
    let live = true;
    void supabase
      .from("debate_rooms")
      .select("id, motion, status, recording_url, recording_visibility, thumbnail_url, started_at, ended_at, recording_started_at, recording_ended_at, host:users!debate_rooms_host_id_fkey(avatar_url)")
      .eq("discussion_post_id", postId)
      .maybeSingle()
      .then(({ data }) => {
        const r = data as { id: string; motion: string | null; status: string; recording_url: string | null; recording_visibility?: string | null; thumbnail_url: string | null; started_at: string | null; ended_at: string | null; recording_started_at: string | null; recording_ended_at: string | null; host: { avatar_url: string | null } | { avatar_url: string | null }[] | null } | null;
        /* Only once its host has posted it (recording_visibility). */
        if (!live || !r || r.status !== "ended" || !r.recording_url || !isPosted(r.recording_visibility)) return;
        setRec({ ...r, postId, thumb: r.thumbnail_url || one(r.host)?.avatar_url || null });
      });
    return () => { live = false; };
  }, [postId]);
  if (!rec || rec.postId !== postId) return null;
  return (
    <Picture below uri={rec.thumb} label={`Play the recording: ${rec.motion || "Discussion"}`} onPress={() => openReplay({ id: rec.id, url: rec.recording_url, title: rec.motion, picture: rec.thumb })}>
      <LengthPill room={rec} inset={8} />
    </Picture>
  );
}

/** A clip shared in a post, in its thread: the picture, how long, its title. */
export function ClipEmbed({ clipId }: { clipId: string }) {
  const [clip, setClip] = useState<{ id: string; title: string; duration: string | null; thumb: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    void supabase
      .from("clips")
      .select("id, title, duration_seconds, room:debate_rooms(thumbnail_url, host:users!debate_rooms_host_id_fkey(avatar_url))")
      .eq("id", clipId)
      .maybeSingle()
      .then(({ data }) => {
        const c = data as { id: string; title: string; duration_seconds: number | null; room: { thumbnail_url: string | null; host: { avatar_url: string | null } | { avatar_url: string | null }[] | null } | { thumbnail_url: string | null; host: unknown }[] | null } | null;
        if (!live || !c) return;
        const room = one(c.room) as { thumbnail_url: string | null; host: { avatar_url: string | null } | { avatar_url: string | null }[] | null } | null;
        setClip({ id: c.id, title: c.title, duration: formatClipDuration(c.duration_seconds), thumb: room?.thumbnail_url || one(room?.host)?.avatar_url || null });
      });
    return () => { live = false; };
  }, [clipId]);
  const open = () => router.push({ pathname: "/clips/[id]", params: { id: clipId } });
  if (!clip || clip.id !== clipId) return null;
  return (
    <View>
      <Picture uri={clip.thumb} label={`Play the clip: ${clip.title || "Clip"}`} onPress={open}>
        {!!clip.duration && (
          <View pointerEvents="none" style={{ position: "absolute", right: 8, bottom: 8, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: "#0b0b0d" }}>
            <Text style={{ color: "#fff", fontFamily: fonts.semi, fontSize: 11, fontVariant: ["tabular-nums"] }}>{clip.duration}</Text>
          </View>
        )}
        <View pointerEvents="none" style={{ position: "absolute", left: 8, top: 8, flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: colors.yellow }}>
          <Ionicons name="cut-outline" size={11} color={colors.ink} />
          <Text style={{ color: colors.ink, fontFamily: fonts.bold, fontSize: 10.5 }}>Clip</Text>
        </View>
      </Picture>
      {!!clip.title && <Text numberOfLines={2} style={{ color: "#e5e5ec", fontFamily: fonts.semi, fontSize: 13, marginTop: 6 }}>{clip.title}</Text>}
    </View>
  );
}
