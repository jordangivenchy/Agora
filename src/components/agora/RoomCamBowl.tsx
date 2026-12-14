"use client";

/* The room cam's picture: the amphitheater itself (AgoraScene3D, the
   scene the live room draws) with the people who were in the audience at
   the moment the video is showing, and what they wrote in chat over
   their heads, the way the live room shows it (CrowdVoices).

   Loaded only when a recording has a cam to show (RoomCam.tsx): the 3D
   scene is the heaviest thing on the recording's page. It is drawn for a
   box of CAM_W × CAM_H and scaled with the video by its parent, so it is
   the same picture at every size of player.

   Seats, messages and emoji are worked out from the moment the video is
   at: four looks a second while it plays, one when it is moved. Played
   past, a message or an emoji goes up once; skipped over, it does not.

   The vantage comes down to the front rows while only they are filled
   (the scene's `closeUp`), and a line's writer is ringed (CrowdVoices):
   from above the whole bowl a handful of people were specks, and Jordan
   could not tell whose line was whose (2026-12-10). An emoji rises from
   its sender's seat, or from the stage for the people on it. */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import AgoraScene3D, { type SeatedPerson } from "./AgoraScene3D";
import CrowdVoices, { type LinesWithin } from "./CrowdVoices";
import { VoiceBus, type CrowdProbe } from "./crowdTalk";
import { notesBetween, playedBetween, presentAt, reactionFrom } from "./roomCamPlan";
import type { RoomCamData } from "@/lib/roomCamData";
import "@/app/agora/agora.css";

/** How often the cam looks at where the video is. */
const LOOK_MS = 250;
/** Chat lines up at once: the window is a fifth of the room's width. */
const SAY_AT_ONCE = 2;
const NOBODY: { key: string; people: SeatedPerson[] } = { key: "", people: [] };

export interface RoomCamBowlProps {
  roomId: string;
  data: RoomCamData;
  /** The moment of the call on screen, epoch ms; null while unknown. */
  now: () => number | null;
  /** The picture is moving. */
  running: boolean;
  /** Any change looks once more: the video was moved while paused. */
  stamp: number;
  /** Hears how many are in the seats, when it changes. */
  onCount?: (n: number) => void;
  /** Only part of the picture is seen (an upright clip): how far in from
      its edges a chat line stays (CrowdVoices `within`). */
  linesWithin?: LinesWithin;
  /** Seen from across the floor, not from above (the scene's
      `fromFloor`): an upright clip's band. */
  fromFloor?: boolean;
}

export default function RoomCamBowl({ roomId, data, now, running, stamp, onCount, linesWithin, fromFloor }: RoomCamBowlProps) {
  const [bus] = useState(() => new VoiceBus());
  const [probe] = useState<CrowdProbe>(() => ({ locate: null, moving: null }));
  const [seated, setSeated] = useState(NOBODY);
  const inAudience = useMemo(() => new Set(data.audience.map((p) => p.id)), [data]);
  const nowRef = useRef(now);
  const countRef = useRef(onCount);
  useLayoutEffect(() => {
    nowRef.current = now;
    countRef.current = onCount;
  }, [now, onCount]);

  useEffect(() => {
    let last: number | null = null;
    const look = () => {
      let t: number | null = null;
      try { t = nowRef.current(); } catch { /* an unknown moment: leave the picture as it is */ }
      if (t === null) return;
      /* Who is in: everyone arrived by now, less everyone gone by now.
         The two counts name the set (each is a prefix of one ordering),
         so a look that changes nothing costs one pass and no redraw. */
      let arrived = 0;
      let gone = 0;
      for (const p of data.audience) {
        if (p.from > t) break;
        arrived++;
        if (p.to !== null && p.to <= t) gone++;
      }
      const key = `${arrived}:${gone}`;
      const at = t;
      setSeated((had) =>
        had.key === key
          ? had
          : { key, people: presentAt(data.audience, at).map((p) => ({ id: p.id, username: data.names.get(p.id) ?? "", avatarUrl: null })) }
      );
      countRef.current?.(arrived - gone);
      for (const n of notesBetween(data.notes, last, t)) bus.say(n.id, data.names.get(n.id) ?? "", n.text);
      for (const r of playedBetween(data.reactions, last, t)) bus.react(reactionFrom(r.id, inAudience), r.e, r.n);
      last = t;
    };
    queueMicrotask(look);
    if (!running) return;
    const timer = window.setInterval(look, LOOK_MS);
    return () => window.clearInterval(timer);
  }, [data, inAudience, running, stamp, bus]);

  return (
    <>
      {/* Not the scene's `background` mode, cheap as it is: in it nobody
          has a place in the picture, and a chat line needs its writer's. */}
      <AgoraScene3D roomId={roomId} audience={seated.people} viewerCount={seated.people.length} view="audience" probe={probe} closeUp fromFloor={fromFloor} />
      <CrowdVoices bus={bus} probe={probe} most={SAY_AT_ONCE} within={linesWithin} />
    </>
  );
}
