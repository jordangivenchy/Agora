/* "Vertical video" on a clip's page: the site's button
   (components/clips/VerticalExportButton), with its words. A 1080 × 1920
   MP4 of the clip for TikTok, Reels and Shorts, made by the site
   (clips.ts: fetchVertical, makeVertical) once a clip, when someone signed
   in asks; after that the button is its download.

   Not drawn where one cannot be made (the site answers "unavailable").

   The download: the app holds nothing that can keep a file (no
   expo-file-system of its own, no expo-sharing), so the finished video is
   not put in the share sheet from here. The button opens the file's own
   address in the phone's browser, as the site's link does; the file is
   served as an attachment, so the browser offers to download it. */
import { useCallback, useEffect, useState } from "react";
import { Linking, Text } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Pressable } from "./pressable";
import { useSession } from "./session";
import { fetchVertical, makeVertical, type VerticalStanding } from "./clips";
import { showToast } from "./toast";
import { colors, fonts } from "./theme";

/** How often a film being made is asked after (the site's five seconds). */
const ASK_EVERY_MS = 5000;
/** Until the site has answered for this clip: no button. */
const NOT_KNOWN: VerticalStanding = { state: "unavailable" };

export interface VerticalExport {
  standing: VerticalStanding;
  /** The press has gone to the site and its answer is not back yet. */
  asking: boolean;
  /** The site's words when it would not start one. */
  problem: string | null;
  press: () => void;
}

/** A clip's vertical video, for the clip page: `clipId` null while there
    is nothing to make one from (no clip yet, or a recording this viewer
    cannot watch). */
export function useVerticalExport(clipId: string | null): VerticalExport {
  const { session, pass } = useSession();
  const token = session?.access_token ?? null;
  /* What was read, with the clip it was read for: an answer about one
     clip is never shown on another (a link opened while this page is up
     turns the page into that other clip's, and a late answer can arrive
     after it has). */
  const [got, setGot] = useState<{ id: string; standing: VerticalStanding; problem: string | null } | null>(null);
  const mine = got && got.id === clipId ? got : null;
  const standing: VerticalStanding = mine?.standing ?? NOT_KNOWN;
  const problem = mine?.problem ?? null;
  const [asking, setAsking] = useState(false);

  const look = useCallback(async () => {
    if (!clipId) return;
    const now = await fetchVertical({ token, pass }, clipId);
    if (now) setGot((was) => ({ id: clipId, standing: now, problem: was && was.id === clipId ? was.problem : null }));
  }, [clipId, token, pass]);

  useEffect(() => {
    void look();
  }, [look]);
  const making = standing.state === "making";
  useEffect(() => {
    if (!making) return;
    const timer = setInterval(() => void look(), ASK_EVERY_MS);
    return () => clearInterval(timer);
  }, [making, look]);

  const press = () => {
    if (!clipId || asking || making) return;
    if (standing.state === "ready") {
      void Linking.openURL(standing.url).catch(() => showToast("Couldn't do that."));
      return;
    }
    setAsking(true);
    setGot({ id: clipId, standing, problem: null });
    void makeVertical({ token, pass }, clipId).then((res) => {
      setGot((was) => {
        const before = was && was.id === clipId ? was.standing : NOT_KNOWN;
        return "problem" in res ? { id: clipId, standing: before, problem: res.problem } : { id: clipId, standing: res.standing, problem: null };
      });
      setAsking(false);
    });
  };

  return { standing, asking, problem, press };
}

/** The button itself: one of the clip page's pills. Solid fills; while it
    waits it is the quiet fill with dimmer words, not a faded one. */
export function VerticalExportButton({ from }: { from: VerticalExport }) {
  const { standing, asking, press } = from;
  if (standing.state === "unavailable") return null;
  const ready = standing.state === "ready";
  const making = standing.state === "making";
  const waiting = asking || making;
  const label = ready
    ? "Download vertical video"
    : making
      ? "Making the vertical video…"
      : asking
        ? "Starting…"
        : standing.state === "failed"
          ? "Vertical video didn't finish. Try again"
          : "Vertical video";
  const ink = waiting ? colors.muted : "#eeeef5";
  return (
    <Pressable
      onPress={press}
      disabled={waiting}
      accessibilityRole={ready ? "link" : "button"}
      accessibilityState={{ disabled: waiting, busy: waiting }}
      accessibilityHint={ready ? "1080 × 1920, for TikTok, Reels and Shorts" : "A 1080 × 1920 video of this clip, for TikTok, Reels and Shorts. It takes about as long as the clip, plus a minute."}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, backgroundColor: waiting ? colors.off : "#26262e" }}
    >
      <Ionicons name={ready ? "download-outline" : "videocam-outline"} size={13} color={ink} />
      <Text style={{ color: ink, fontFamily: fonts.semi, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}
