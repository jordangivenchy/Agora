/* What a room is drawn as: the amphitheater (every room, and the
   default), or a table for a roundtable (TableScene3D). A prototype
   behind lib/features ROUNDTABLE; docs/roundtable.md has what is
   undecided.

   It comes from the room's format (debate_rooms.format: open, oxford,
   1v1, panel, and now roundtable), the column room cards already print
   as a chip. Every room so far is "open". A roundtable is a format, so
   it is saved there and not in a column of its own: any other format is
   an amphitheater. One rule for the website and, when it draws a table,
   the phone app (Metro watches this folder). */

import type { DebateFormat } from "@/types/database";
import { TABLE } from "./tableLayout";

export type RoomScene = "amphitheater" | "roundtable";

/** The choice in the "Start a room" form, and the format each saves. */
export const SCENES: { id: RoomScene; label: string; about: string; format: DebateFormat }[] = [
  { id: "amphitheater", label: "Amphitheater", about: "A stage and a mic, for any number of speakers.", format: "open" },
  { id: "roundtable", label: "Roundtable", about: "Two to eight people at a table. The picture follows whoever is talking.", format: "roundtable" },
];

/** What a room of this format is drawn as. Anything but a roundtable is an amphitheater. */
export function sceneOf(room: { format?: string | null } | null | undefined): RoomScene {
  return room?.format === "roundtable" ? "roundtable" : "amphitheater";
}

/** Is the table what this room draws right now?

    Only with the switch on, in a room saved as a roundtable. Never a
    1v1 from the queue: those are two voices and no room at all, by the
    existing rule. One person at the table (a host waiting for guests)
    is still a roundtable; past eight on stage there is no table that
    seats them, and the room is drawn as the amphitheater it also is. */
export function tableUp({ on, scene, duel, onStage }: { on: boolean; scene: RoomScene; duel: boolean; onStage: number }): boolean {
  return on && scene === "roundtable" && !duel && onStage >= 1 && onStage <= TABLE.most;
}
