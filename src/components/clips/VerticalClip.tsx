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

   Everything is placed in the frame's own pixels; whoever shows it
   scales the whole frame. */

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { floorAt, floorChanges, speakingAt } from "@/lib/floor";
import { FRAME_H, FRAME_W, planTiles, topRow, MOST_TILES } from "@/lib/clipVertical/grid";
import { seatingAt } from "@/lib/clipVertical/order";
import { captionAt, captionsFor } from "@/lib/clipVertical/captions";
import { factAt } from "@/lib/clipVertical/factLine";
import { openingOrder, type ClipScript, type ClipSpeaker } from "@/lib/clipVertical/script";
import type { RoomCamData } from "@/lib/roomCamData";
import "./vertical-clip.css";

/* The amphitheater carries the 3D scene, the heaviest thing here: its
   own chunk, as on a recording's page. */
const ClipBowl = dynamic(() => import("./ClipBowl"), { ssr: false });

const COLORS = ["#6d4ab8", "#3a6cc2", "#b0623a", "#2f8f6b", "#a8456f", "#8a8a2f", "#3d4f8f", "#9c3f3a"];
function colorFor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (seed.charCodeAt(i) + ((h << 5) - h)) | 0;
  return COLORS[Math.abs(h) % COLORS.length];
}

function Eye() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function Tile({ person, box, talking, big }: { person: ClipSpeaker; box: { x: number; y: number; w: number; h: number }; talking: boolean; big: boolean }) {
  const [broken, setBroken] = useState(false);
  const picture = person.avatar && !broken ? person.avatar : null;
  return (
    <div
      className={`vc-tile${talking ? " is-talking" : ""}${big ? " is-big" : ""}`}
      style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h, background: colorFor(person.id) }}
    >
      {picture ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="vc-face" src={picture} alt="" onError={() => setBroken(true)} />
      ) : (
        <span className="vc-initial" style={{ fontSize: Math.min(box.w, box.h) * 0.42 }}>{(person.name.trim()[0] ?? "?").toUpperCase()}</span>
      )}
      <span className="vc-name">
        {person.side && <i className={`vc-side vc-side--${person.side}`} />}
        {person.name}
      </span>
      {talking && (
        <span className="vc-meter" aria-hidden>
          <i /><i /><i /><i />
        </span>
      )}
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
        return <Tile key={id} person={person} box={plan.tiles[i]} big={people.length === 3 && i === 0} talking={floor === id ? speakingAt(script.turns, id, t) : false} />;
      })}
      {plan.more && (
        <div className="vc-tile vc-more" style={{ transform: `translate(${plan.tiles[plan.more.index].x}px, ${plan.tiles[plan.more.index].y}px)`, width: plan.tiles[plan.more.index].w, height: plan.tiles[plan.more.index].h }}>
          <span>+{people.length - shown}</span>
        </div>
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
