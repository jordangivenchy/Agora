"use client";

/* The amphitheater in an upright clip's band: the room cam's picture
   (RoomCamBowl: the real scene, the audience of the moment, their chat
   and emoji), enlarged so the crowd starts at the band's top edge and
   the floor fills its foot (bowlCrop). Loaded apart from the frame: it
   carries the 3D scene. */

import { useMemo, useState } from "react";
import RoomCamBowl, { type RoomCamBowlProps } from "@/components/agora/RoomCamBowl";
import { presentAt } from "@/components/agora/roomCamPlan";
import { sampleNotes } from "@/lib/clipVertical/script";
import { SCENE_H, SCENE_W, bowlCrop, headInBand } from "./bowlCrop";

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

export default function ClipBowl({ width, height, onCount, data, ...cam }: RoomCamBowlProps & { width: number; height: number }) {
  const [seated, setSeated] = useState(0);
  /* Only the lines there is room for. A writer in the back rows has
     their head near the band's top, and their line would go up under
     the apps' tabs; one at the far end of a row is off the band's side.
     (A line over someone near the side is moved in over the picture,
     its stem still on them: `linesWithin`.) The front of the room is
     who a clip's chat is from. */
  const shown = useMemo(() => {
    const seen = (id: string, at: number, room: number) => {
      const there = presentAt(data.audience, at);
      const nth = there.findIndex((p) => p.id === id);
      if (nth < 0) return null;
      const head = headInBand(there.length, nth, width, height);
      return !!head && head.x >= 30 && head.x <= width - 30 && head.y - room >= 0;
    };
    const notes = data.notes.filter((note) => seen(note.id, note.at, LINE_ROOM + CHAT_CLEAR) === true);
    /* An emoji rises from its sender's seat. A sender whose seat is off
       the band would send it up where nobody sees it: theirs comes up
       from the floor instead, as the stage's do. */
    const reactions = data.reactions.map((r) => (seen(r.id, r.at, 80) === false ? { ...r, id: FROM_THE_FLOOR } : r));
    /* And of the lines a sample, not a feed (lib/clipVertical/script). */
    return { ...data, notes: sampleNotes(notes), reactions };
  }, [data, width, height]);
  const crop = useMemo(() => bowlCrop(seated, width, height), [seated, width, height]);
  /* The band's edges, in the scene's own pixels. */
  const linesWithin = useMemo(
    () => ({
      left: (SIDE_CLEAR - crop.left) / crop.scale,
      right: SCENE_W - (width - SIDE_CLEAR - crop.left) / crop.scale,
      top: (CHAT_CLEAR - crop.top) / crop.scale,
    }),
    [crop, width]
  );
  const heard = (n: number) => {
    setSeated(n);
    onCount?.(n);
  };
  return (
    <div
      className="vc-scene"
      style={{
        width: SCENE_W,
        height: SCENE_H,
        transform: `translate(${crop.left}px, ${crop.top}px) scale(${crop.scale})`,
        /* Words over the crowd keep one size, however much the picture is enlarged. */
        ["--vc-scale" as string]: crop.scale,
      }}
    >
      <RoomCamBowl {...cam} data={shown} onCount={heard} linesWithin={linesWithin} fromFloor />
    </div>
  );
}
