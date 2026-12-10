"use client";

/* What shows the instant a recording is opened, before its page has
   arrived (Jordan, 2026-12-09: "I want it to feel like YouTube when you
   open a video"). Without this file the site sat on the page you were
   leaving for half a second with nothing changing; with it Next has the
   recording page's shape ready ahead of the click, and from a card it
   already carries that card's picture and title (lib/urls
   knownRecording). It also starts the page's reading for it: React keeps
   the page itself back a moment once a loading state is showing, and
   that moment is spent fetching (startReplayRead). */

import { useEffect } from "react";
import { useParams } from "next/navigation";
import { ReplaySkeleton, startReplayRead } from "@/components/agora/DebateReplay";
import { knownRecording, parseRoomParam } from "@/lib/urls";

export default function ReplayLoading() {
  const params = useParams<{ id?: string }>();
  const known = knownRecording(typeof params?.id === "string" ? parseRoomParam(params.id).prefix : null);
  const knownId = known?.id ?? null;
  useEffect(() => {
    if (knownId) startReplayRead(knownId);
  }, [knownId]);
  return (
    <div className="replay-beside-sidebar">
      <ReplaySkeleton title={known?.motion?.trim() || null} poster={known?.thumbnail_url ?? null} />
    </div>
  );
}
