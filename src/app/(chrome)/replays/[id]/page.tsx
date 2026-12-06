"use client";

/* /replays/<motion-slug>-<short8> — the replay's own front door.
   Renders DebateReplay directly: no 3D scene, no LiveKit, no live-room
   machinery in the bundle, so a replay link opens instantly instead of
   "entering the Agora" first. Ended rooms reached via /agora/<id> still
   render the replay there, so old links keep working. */

import { use, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase-browser";
import DebateReplay, { ReplaySkeleton } from "@/components/agora/DebateReplay";
import { parseRoomParam } from "@/lib/urls";

export default function ReplayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: rawParam } = use(params);
  const router = useRouter();
  const [supabase] = useState(() => createClient());
  const parsed = useMemo(() => parseRoomParam(rawParam), [rawParam]);
  /* A full id needs no lookup. A short one is resolved, and the answer is
     kept with the prefix it belongs to, so an older answer never shows. */
  const [resolved, setResolved] = useState<{ prefix: string; id: string } | null>(null);
  const roomId = parsed.uuid ?? (resolved && resolved.prefix === parsed.prefix ? resolved.id : null);

  useEffect(() => {
    if (parsed.uuid) return;
    const prefix = parsed.prefix;
    if (!prefix) { router.replace("/"); return; }
    let alive = true;
    supabase.rpc("resolve_room_prefix", { p_prefix: prefix }).then(({ data }) => {
      if (!alive) return;
      if (data) setResolved({ prefix, id: data as string });
      else router.replace("/");
    });
    return () => { alive = false; };
  }, [parsed, supabase, router]);

  return (
    <>
      <div className="replay-beside-sidebar">
        {roomId ? <DebateReplay roomId={roomId} /> : <ReplaySkeleton />}
      </div>
    </>
  );
}
