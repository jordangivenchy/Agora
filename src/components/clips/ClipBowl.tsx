"use client";

/* The amphitheater in an upright clip's band: the room cam's picture
   (RoomCamBowl: the real scene, the audience of the moment, their chat
   and emoji), drawn for the band's own box, so the whole amphitheater is
   in it as the room's audience sees it (bowlBand). Loaded apart from the
   frame: it carries the 3D scene. */

import { useMemo } from "react";
import RoomCamBowl, { type RoomCamBowlProps } from "@/components/agora/RoomCamBowl";
import { presentAt } from "@/components/agora/roomCamPlan";
import { sampleNotes } from "@/lib/clipVertical/script";
import { FRAME_H, BOWL_SHARE } from "@/lib/clipVertical/grid";
import { headInBand } from "./bowlBand";

/** Chat lines stay below this many pixels from the frame's top: TikTok's
    tabs and its "Story" pill sit above it. */
const CHAT_CLEAR = 260;
/** And this far in from the frame's sides, as all its words do. */
const SIDE_CLEAR = 60;
/** A line's top is this far above its writer's head: the stem and one
    line of words (vertical-clip.css). */
const LINE_ROOM = 45;
/** Nobody's id: the room cam sends such an emoji up from the stage. */
const FROM_THE_FLOOR = "clip-floor";
/** How far in from the band's edges a chat line stays. */
const LINES_WITHIN = { left: SIDE_CLEAR, right: SIDE_CLEAR, top: CHAT_CLEAR };

export default function ClipBowl({ width, height, data, ...cam }: RoomCamBowlProps & { width: number; height: number }) {
  /* Only the lines there is room for. A writer in the back rows has
     their head near the band's top, and their line would go up under
     the apps' tabs. (A line over someone near the side is moved in over
     the picture, its stem still on them: `linesWithin`.) The front of
     the room is who a clip's chat is from. */
  const shown = useMemo(() => {
    const seen = (id: string, at: number, room: number) => {
      const there = presentAt(data.audience, at);
      const nth = there.findIndex((p) => p.id === id);
      if (nth < 0) return null;
      const head = headInBand(there.length, nth, width, height);
      return !!head && head.x >= 30 && head.x <= width - 30 && head.y - room >= 0;
    };
    const notes = data.notes.filter((note) => seen(note.id, note.at, LINE_ROOM + CHAT_CLEAR) === true);
    /* An emoji rises from its sender's seat. From a seat in the top rows
       it would go straight off the band's top: theirs comes up from the
       floor instead, as the stage's do. */
    const reactions = data.reactions.map((r) => (seen(r.id, r.at, 80) === false ? { ...r, id: FROM_THE_FLOOR } : r));
    /* And of the lines a sample, not a feed (lib/clipVertical/script). */
    return { ...data, notes: sampleNotes(notes), reactions };
  }, [data, width, height]);
  return (
    <div className={`vc-scene${height > FRAME_H * BOWL_SHARE + 1 ? " vc-scene--tall" : ""}`} style={{ width, height }}>
      <RoomCamBowl {...cam} data={shown} linesWithin={LINES_WITHIN} />
    </div>
  );
}
