"use client";

/* Inline replay player for a room's discussion post. Rooms point at
   their thread via debate_rooms.discussion_post_id, so the post detail
   can reverse-look-up the recording and embed the VOD player directly
   instead of leaving readers a bare /agora link. Renders nothing for
   ordinary posts (the lookup misses) or while the recording is still
   finalizing, so it's safe to mount on every open post. */

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import ReplayPlayer from "@/components/agora/ReplayPlayer";
import { readTrim, trimRange } from "@/lib/recordingTrim";

export default function ReplayEmbed({ postId }: { postId: string }) {
  const [supabase] = useState(() => createClient());
  /* The recording found for a post, kept with that post's id: another
     post shows nothing until its own lookup answers. */
  const [found, setFound] = useState<{ postId: string; roomId: string; url: string; range: { start: number; end: number } | null } | null>(null);
  const rec = found?.postId === postId ? found : null;

  useEffect(() => {
    let alive = true;
    supabase
      .from("debate_rooms")
      .select("id, recording_url, status, recording_visibility, recording_trim_start, recording_trim_end")
      .eq("discussion_post_id", postId)
      .maybeSingle()
      .then(({ data }) => {
        /* Only once its host has posted it, trimmed as they trimmed it. */
        if (alive && data?.recording_url && data.status === "ended" && (data.recording_visibility ?? "posted") === "posted") {
          setFound({ postId, roomId: data.id, url: data.recording_url, range: trimRange(readTrim(data.recording_trim_start, data.recording_trim_end)) });
        }
      });
    return () => { alive = false; };
  }, [postId, supabase]);

  if (!rec) return null;
  return (
    <div className="mt-2">
      {/* Just the video — no caption, no link (the thread IS the replay's
          home). Viewers can cut clips straight from the chrome's ✂. */}
      <ReplayPlayer
        src={rec.url}
        range={rec.range}
        clipRoomId={rec.roomId}
        style={{ border: "var(--edge-strong)", maxHeight: 480 }}
      />
    </div>
  );
}
