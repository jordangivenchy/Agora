"use client";

/* What a recording's room cam is drawn from, for the two places that
   show one: the recording's own page (DebateReplay) and the host's
   preview on the post screen (RecordingPostScreen). Which way the
   recording was filmed, and who was in the audience and what they wrote
   (lib/roomCamData), read once the caller says it is wanted. */

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { layoutSince, type StageLayout } from "./roomCamPlan";
import { readRoomCam, type RoomCamData } from "@/lib/roomCamData";

/** ?sample=audience(&n=40&chat=2&emoji=3) on a dev server: a made-up
    audience on any recording, as if it had been filmed with room for the
    cam. n=0 is a recording nobody sat in. Null anywhere else. */
function sampleAsked(): URLSearchParams | null {
  if (process.env.NODE_ENV === "production" || typeof window === "undefined") return null;
  const q = new URLSearchParams(window.location.search);
  return q.getAll("sample").includes("audience") ? q : null;
}

/** How the recording that began at `startedAt` was filmed: with a column
    for the cam ("left") or without one. */
export function camLayoutFor(startedAt: string | null | undefined): StageLayout {
  if (!startedAt) return "centred";
  return sampleAsked() ? "left" : layoutSince(Date.parse(startedAt));
}

export interface RoomCamRead {
  /** Null: it could not be read, or this recording has no cam. */
  data: RoomCamData | null;
  layout: StageLayout;
}

/** Null until it has been read, and while `enabled` is off. */
export function useRoomCam(
  supabase: SupabaseClient,
  roomId: string,
  { hostId, startedAt, endedAt, enabled }: { hostId: string | null; startedAt: string | null; endedAt: string | null; enabled: boolean }
): RoomCamRead | null {
  const [read, setRead] = useState<(RoomCamRead & { key: string }) | null>(null);
  const key = enabled && startedAt ? `${roomId}|${startedAt}|${endedAt ?? ""}` : null;
  useEffect(() => {
    if (!key || !startedAt) return;
    let alive = true;
    const from = Date.parse(startedAt);
    const to = endedAt ? Date.parse(endedAt) : null;
    const sample = sampleAsked();
    const layout = camLayoutFor(startedAt);
    const asked: Promise<RoomCamData | null> = sample
      ? import("@/lib/roomCamSample").then((m) =>
          m.sampleRoomCam(from, to ? (to - from) / 1000 : 600, sample.get("n") ? Math.max(0, Number(sample.get("n")) || 0) : 18, Number(sample.get("chat")) || undefined, Number(sample.get("emoji")) || undefined)
        )
      : layout === "left"
        ? readRoomCam(supabase, roomId, hostId, from, to)
        : Promise.resolve(null);
    void asked
      .catch(() => null)
      .then((data) => {
        if (alive) setRead({ key, data, layout });
      });
    return () => { alive = false; };
  }, [key, startedAt, endedAt, hostId, roomId, supabase]);
  return key && read?.key === key ? read : null;
}
