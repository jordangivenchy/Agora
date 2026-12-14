"use client";

/* The Agora amphitheater view: the 3D scene (AgoraScene3D) with the HTML
   stage rail overlaid — speaker panels, emblem, and the future
   speaker-view toggle. The 2D data logic (who's on stage, who's seated)
   lives in the page; this component just lays it out. */

import { useEffect } from "react";
import { Icon } from "@/components/icons";
import dynamic from "next/dynamic";
import AgoraScene3D, { type AgoraView } from "./AgoraScene3D";
import type { TablePerson } from "./TableScene3D";
import type { Shot } from "./tableCam";

/* The roundtable's scene, fetched only by a room that is one (the
   format is behind lib/features ROUNDTABLE). */
const TableScene3D = dynamic(() => import("./TableScene3D"), { ssr: false });
import type { CrowdProbe } from "./crowdTalk";
import { useUserMenu } from "../userMenuContext";

export interface StagePerson {
  id: string;
  /** Raw handle — user-menu plumbing, not for display. */
  username: string;
  /** Display name (falls back to the handle upstream). */
  name: string;
  avatarUrl: string | null;
  speaking: boolean;
  stageRole?: "host" | "cohost" | "speaker" | "audience";
}

export interface SeatedPerson {
  id: string;
  /** Raw handle — user-menu plumbing, not for display. */
  username: string;
  /** Display name (falls back to the handle upstream). */
  name: string;
  avatarUrl: string | null;
}

interface Props {
  /** No 3D scene — a static backdrop under the DOM stage (phones). */
  flat?: boolean;
  roomId: string;
  proSpeakers: StagePerson[];
  conSpeakers: StagePerson[];
  /* Non-debater stage: hosts, co-hosts, and promoted speakers, arranged
     together — no artificial host section. */
  stageStrip: StagePerson[];
  audience: SeatedPerson[];
  viewerCount: number;
  /** Passed through to the scene, which fills it in (CrowdVoices). */
  probe?: CrowdProbe;
  view: AgoraView;
  onSwitchView: () => void;
  /** A flat 2D layout is up — the 3D vantage toggle doesn't apply. */
  viewSwitchDisabled?: boolean;
  performanceMode?: boolean;
  /** Camera glide landed on a vantage — passed through to the scene. */
  onViewSettled?: (view: AgoraView) => void;
  /** Speaker queue (front first, mic holder excluded) for the center aisle. */
  speakerQueue?: SeatedPerson[];
  /** Current mic holder — stands at the medallion mic. */
  micHolder?: SeatedPerson | null;
  /** Mic holder is actually speaking right now. */
  micLive?: boolean;
  /** A flat layout's tiles are over the scene, or the room is minimized
      to the call card's window: draw it as a backdrop. */
  background?: boolean;
  /** A roundtable room (roomScene's `tableUp`): the people at the
      table, left to right, and who is talking at this instant. The
      table is drawn in place of the bowl, and its camera is its own
      (tableCam), so the vantage switch is not offered. */
  table?: { people: TablePerson[]; talking: () => Iterable<string>; shot?: Shot | null; onShot?: (shot: Shot) => void } | null;
  /** Shrinking into the call card's window or growing out of it: every
      frame drawn. */
  moving?: boolean;
}

function hashString(s: string): number {
  let h = 1779033703;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return h >>> 0;
}

const AVATAR_COLORS = [
  "#8b5cf6", "#4a9eff", "#e17055", "#00b894", "#fd79a8",
  "#e2b96b", "#00cec9", "#9c84ef", "#3ba3d0", "#eb459e",
];

function colorFor(id: string): string {
  return AVATAR_COLORS[hashString(id) % AVATAR_COLORS.length];
}

/* The stage rail used to carry a SpeakerPanel per side — username, a
   "N Speaking" line, avatar chips and an animated waveform. All of that
   now lives on the 3D panels themselves: the name sits bottom-left over
   the video like a broadcast lower-third, and speaking is shown as a soft
   halo around the whole box rather than a bar chart beside it. What's
   left in the DOM is the view toggle, floating on its own. */

/* One person on the discussion strip: avatar with a role ring, a crown
   for hosts (outlined for co-hosts), a speaking ring when live. Entrance
   is animated — coming up from the audience should feel like walking on
   stage, not toggling state. */
function StripChip({ person }: { person: StagePerson }) {
  const role = person.stageRole ?? "speaker";
  const { openUserMenu } = useUserMenu();
  return (
    <div
      className={`ag-strip-chip role-${role}`}
      title={`${person.name} — ${role}`}
      style={{ cursor: "pointer" }}
      onClick={(e) => openUserMenu({ x: e.clientX, y: e.clientY }, { userId: person.id, username: person.username })}
    >
      <div className="ag-strip-avatar" data-voice={person.id} style={{ background: colorFor(person.id), overflow: "hidden" }}>
        {person.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={person.avatarUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        ) : (
          (person.name || "?").charAt(0).toUpperCase()
        )}
        {(role === "host" || role === "cohost") && (
          <span className={`ag-crown ${role}`} aria-label={role}>
            <Icon name="crown" size={10} strokeWidth={role === "host" ? 3 : 2} />
          </span>
        )}
      </div>
      <span className="ag-strip-name">{person.name}</span>
    </div>
  );
}

export default function Amphitheater({
  roomId,
  proSpeakers,
  conSpeakers,
  stageStrip,
  audience,
  viewerCount,
  view,
  onSwitchView,
  viewSwitchDisabled = false,
  speakerQueue,
  micHolder,
  micLive,
  performanceMode = false,
  onViewSettled,
  flat = false,
  background = false,
  moving = false,
  probe,
  table = null,
}: Props) {
  const inSpeaker = view === "speaker";
  /* Flat: no 3D scene at all (phones — a full Three.js bowl with shadow
     maps next to a WebRTC call is how Safari runs out of memory and
     kills the tab). The DOM stage waits for the camera glide to settle;
     with no camera, settle at once. */
  const tableUp = !flat && !!table;
  useEffect(() => {
    if (flat || tableUp) onViewSettled?.(view);
  }, [flat, tableUp, view, onViewSettled]);
  /* The debaters' video moved out of the scene entirely: AgoraStage (DOM)
     draws the two speaker boxes over this canvas, where the panels stood.
     The scene keeps the environment — bowl, sky, stage, queue, crowd. */
  return (
    <div className="ag-theater">
      {flat ? (
        <div className="ag-flat-backdrop" aria-hidden="true" />
      ) : table ? (
        <TableScene3D people={table.people} talking={table.talking} shot={table.shot} onShot={table.onShot} viewerCount={viewerCount} performanceMode={performanceMode} />
      ) : (
        <AgoraScene3D
          roomId={roomId}
          audience={audience}
          viewerCount={viewerCount}
          view={view}
          performanceMode={performanceMode}
          onViewSettled={onViewSettled}
          queue={speakerQueue}
          micHolder={micHolder}
          micLive={micLive}
          background={background}
          moving={moving}
          probe={probe}
        />
      )}

      {/* The discussion strip: hosts and promoted speakers, above the rail */}
      {stageStrip.length > 0 && (
        <div className="ag-strip">
          {stageStrip.map((person) => (
            <StripChip key={person.id} person={person} />
          ))}
        </div>
      )}

      {/* The stage rail: just the view toggle, floating over the scene */}
      {!flat && !table && <div className="ag-stage">
        <div className="ag-stage-center">
          <button
            className="ag-switch-view"
            onClick={viewSwitchDisabled ? undefined : onSwitchView}
            disabled={viewSwitchDisabled}
            title={
              viewSwitchDisabled
                ? "3D stage applies to Stage view"
                : inSpeaker
                  ? "Back to the amphitheater"
                  : "Eye-level with the stage"
            }
          >
            <Icon name="monitor" size={16} />
            <span>
              <strong>{inSpeaker ? "Switch audience view" : "Switch speaker view"}</strong>
              <small>{inSpeaker ? "back to the amphitheater" : "focused view of the speakers"}</small>
            </span>
          </button>
        </div>
      </div>}
    </div>
  );
}
