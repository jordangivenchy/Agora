"use client";

/* The upright clip: one 1080×1920 frame for TikTok, Reels and Shorts,
   drawn for the moment `t` of a clip's script (lib/clipVertical/script).
   LiveKit's recorder films the page this is on and writes the MP4
   (lib/clipVertical/export); the same component, given a made-up script,
   is the test page (/clip/sample/vertical on a dev server).

   Top to bottom, as Jordan's approved mockup has it (2026-12-13):
     - the real amphitheater, from the top edge: the audience that was in
       the room at this moment, a few of their chat lines and emoji, the
       headcount as an eye and a number in the top corner, the question
       over the floor with a fact check under it when the moment has
       one, and the wordmark in the corner;
     - the people on stage, filling the rest (lib/clipVertical/grid);
     - the words being said, low over the tiles, the one being said lit.

   A person is drawn the way the call draws them (Jordan, 2026-12-14:
   "use our call design language as the profiles", "people have profile
   pictures that kind of look like discord bound by a circle"): a dark
   call window, their profile picture in a circle ringed in their side's
   colour, or their initial on the dark disc (CameraOffFace, the call's
   own face), their name on the window with no bubble behind it, and the
   call's solid gold line round the window while they talk. A recording
   has no pictures of the speakers' cameras apart, only the whole call's
   picture, so a window shows the person as the call shows someone whose
   camera is off.

   Everything is placed in the frame's own pixels; whoever shows it
   scales the whole frame. */

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { floorAt, floorChanges, speakingAt } from "@/lib/floor";
import { FRAME_H, FRAME_W, planFaces, planTiles, topRow, MOST_TILES, type Box, type FacePlan } from "@/lib/clipVertical/grid";
import { seatingAt } from "@/lib/clipVertical/order";
import { captionAt, captionsFor } from "@/lib/clipVertical/captions";
import { factAt } from "@/lib/clipVertical/factLine";
import { openingOrder, type ClipScript, type ClipSpeaker } from "@/lib/clipVertical/script";
import type { RoomCamData } from "@/lib/roomCamData";
import CameraOffFace from "@/components/agora/CameraOffFace";
/* The call's own styles: the face is the call's, drawn by its rules. */
import "@/app/agora/agora.css";
import "./vertical-clip.css";

/* The amphitheater carries the 3D scene, the heaviest thing here: its
   own chunk, as on a recording's page. */
const ClipBowl = dynamic(() => import("./ClipBowl"), { ssr: false });

function Eye() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

const placed = (box: Box) => ({ transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h });

function Tile({ person, box, face, talking }: { person: ClipSpeaker; box: Box; face: FacePlan; talking: boolean }) {
  const name = <span className="vc-name">{person.name}</span>;
  return (
    <div className={`vc-tile${talking ? " is-talking" : ""}${face.line ? " is-line" : ""}`} style={placed(box)}>
      {/* The part of the window above the words being said (planFaces). */}
      <span className="vc-fill" style={{ height: face.room }}>
        <CameraOffFace name={person.name.trim() || "?"} avatarUrl={person.avatar} side={person.side} size={face.size} />
        {face.line && name}
      </span>
      {!face.line && name}
    </div>
  );
}

/* "+N", as the call's last window past nine has it: the first faces
   behind it, overlapping, and how many. It is in the bottom row, which
   the words being said run over, so it keeps to the part above them. */
function MoreTile({ people, box, face }: { people: ClipSpeaker[]; box: Box; face: FacePlan }) {
  const size = face.line ? Math.min(face.size, 84) : Math.round(Math.max(64, Math.min(150, face.size * 0.62)));
  return (
    <div className={`vc-tile vc-more${face.line ? " is-line" : ""}`} style={placed(box)}>
      <span className="vc-fill" style={{ height: face.room }}>
        <span className="vc-more-faces">
          {people.slice(0, 3).map((p, i) => (
            <span key={p.id} className="vc-more-face" style={{ zIndex: 3 - i, marginLeft: i ? -Math.round(size * 0.3) : 0 }}>
              <CameraOffFace name={p.name.trim() || "?"} avatarUrl={p.avatar} side={p.side} size={size} />
            </span>
          ))}
        </span>
        <span className="vc-more-count" style={{ fontSize: Math.round(size * 0.5) }}>+{people.length}</span>
      </span>
    </div>
  );
}

export interface VerticalClipProps {
  script: ClipScript;
  /** Seconds into the clip. */
  t: number;
  /** The clip is playing: the crowd's chat and emoji go up as it does. */
  running: boolean;
  /** The crowd's own moment, when it is not `t`: a picture held still
      for the test page keeps its last few seconds of chat and emoji
      going round, so there is a crowd in it whenever it is taken. */
  crowdT?: number;
}

export default function VerticalClip({ script, t, running, crowdT }: VerticalClipProps) {
  const people = script.speakers;
  const ids = useMemo(() => openingOrder(people, script.turns), [people, script.turns]);
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const changes = useMemo(() => {
    const onStage = new Set(ids);
    return floorChanges(script.turns.filter((turn) => turn.id && onStage.has(turn.id)));
  }, [script.turns, ids]);
  const captions = useMemo(() => captionsFor(script.turns), [script.turns]);
  const plan = useMemo(() => planTiles(people.length), [people.length]);
  const faces = useMemo(() => planFaces(plan.tiles), [plan]);
  const top = topRow(people.length);

  const { order } = useMemo(() => seatingAt(ids, changes, t, top), [ids, changes, t, top]);
  const floor = floorAt(changes, t);
  const said = captionAt(captions, t);
  const card = factAt(script.cards, t);

  /* The room cam's data, on the clip's clock (milliseconds). */
  const cam: RoomCamData = useMemo(
    () => ({ audience: script.audience, notes: script.notes, names: new Map(script.names), reactions: script.reactions }),
    [script]
  );
  const tRef = useRef(crowdT ?? t);
  useLayoutEffect(() => {
    tRef.current = crowdT ?? t;
  }, [t, crowdT]);
  const now = useCallback(() => tRef.current * 1000, []);
  /* A look at the crowd whenever the clip is moved while it stands still. */
  const stamp = running ? 0 : Math.round(t * 4);
  const [seated, setSeated] = useState(0);
  /* Everyone in the room at this moment: the seats and the stage. */
  const count = seated + people.length;

  const shown = Math.min(people.length, plan.more ? MOST_TILES - 1 : MOST_TILES);

  return (
    <div className="vc-frame" style={{ width: FRAME_W, height: FRAME_H }}>
      <div className="vc-bowl" style={{ height: plan.bowl.h }}>
        <ClipBowl width={FRAME_W} height={plan.bowl.h} roomId={script.roomId} data={cam} now={now} running={running} stamp={stamp} onCount={setSeated} />
        <div className="vc-shade" />
        {script.showAudience && <span className="vc-count"><Eye />{count.toLocaleString("en-US")}</span>}
        <div className="vc-floor">
          <p className="vc-topic">{script.topic}</p>
          {card && (
            <p className="vc-card" style={{ borderColor: card.color }}>
              <b style={{ background: card.color }}>{card.label}</b>
              {card.quote && <q>{card.quote}</q>}
              {card.sources && (
                <span>
                  {card.sources}
                  {card.more > 0 ? ` +${card.more}` : ""}
                </span>
              )}
            </p>
          )}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="vc-logo" src="/logo.png" alt="AgoraSphere" />
      </div>

      {order.slice(0, shown).map((id, i) => {
        const person = byId.get(id);
        if (!person) return null;
        return <Tile key={id} person={person} box={plan.tiles[i]} face={faces[i]} talking={floor === id ? speakingAt(script.turns, id, t) : false} />;
      })}
      {plan.more && (
        <MoreTile
          box={plan.tiles[plan.more.index]}
          face={faces[plan.more.index]}
          people={order.slice(shown).flatMap((id) => byId.get(id) ?? [])}
        />
      )}

      {said && (
        <p className="vc-caption">
          {said.caption.words.map((w, i) => (
            <span key={`${said.caption.from}-${i}`} className={i === said.lit ? "is-lit" : undefined}>
              {w.text}{" "}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
