"use client";

/* The room cam over stand-in frames (app/dev/roomcam): each frame is a
   recording as the recorder lays it out, for some number of people on
   stage, with the windows placed by the same rule the recorder uses
   (callGrid planGrid inside roomCamPlan filmedStage). Development only.

   The sheet of frames marks the cam's place with a plain box (one 3D
   scene a page is plenty); `big` is one frame at the recording's own
   size with the real cam in it, on a clock that goes round a made-up
   discussion. */

import { useMemo, useState } from "react";
import { planGrid, type GridKind } from "./callGrid";
import { RoomCamWindow } from "./RoomCam";
import { filmedStage, planCam, type StageLayout } from "./roomCamPlan";
import { sampleRoomCam } from "@/lib/roomCamSample";

const W = 1920;
const H = 1080;
/** The made-up discussion's length: the clock runs round it. */
const SECONDS = 90;
const FROM = Date.UTC(2026, 11, 10, 18, 0, 0);

function Frame({
  people,
  screens,
  audience,
  chat,
  emoji,
  layout,
  now,
  live,
}: {
  people: number;
  screens: number;
  audience: number;
  chat: number;
  emoji: number;
  layout: StageLayout;
  now: () => number;
  live: boolean;
}) {
  const stage = filmedStage(W, H, layout);
  const cam = planCam(W, H, layout);
  const kinds: GridKind[] = [...Array.from({ length: screens }, () => "screen" as const), ...Array.from({ length: people }, () => "camera" as const)].slice(0, 9);
  const plan = planGrid(kinds, stage.w, stage.h, 0, 16 / 9);
  const data = useMemo(() => sampleRoomCam(FROM, SECONDS, audience, chat, emoji), [audience, chat, emoji]);
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  return (
    <figure style={{ margin: 0 }}>
      <div
        style={{
          position: "relative",
          width: "100%",
          aspectRatio: "16 / 9",
          overflow: "hidden",
          background: "#000 url('/recording-sky.png') center / cover no-repeat",
          containerType: "inline-size",
        }}
      >
        {plan.cells.map((cell) => (
          <div
            key={cell.index}
            style={{
              position: "absolute",
              left: pct(stage.x + cell.x, W),
              top: pct(stage.y + cell.y, H),
              width: pct(cell.w, W),
              height: pct(cell.h, H),
              boxSizing: "border-box",
              background: kinds[cell.index] === "screen" ? "#101522" : "#0a0a10",
              border: "1px solid #23232d",
              display: "grid",
              placeItems: "center",
              color: "#5d5d6b",
              fontSize: "1.6cqw",
              fontWeight: 600,
            }}
          >
            {kinds[cell.index] === "screen" ? "Shared screen" : `Camera ${cell.index + 1 - screens}`}
          </div>
        ))}
        <span style={{ position: "absolute", right: "0.83%", bottom: "1.3%", fontSize: "0.78cqw", fontWeight: 700, color: "rgba(255,255,255,0.85)" }}>
          Agora<span style={{ color: "#3b6cf6" }}>Sphere</span> · agorasphere.net
        </span>
        {live ? (
          <RoomCamWindow frameW={W} frameH={H} shownW={W} layout={layout} roomId="roomcam-preview" data={data} now={now} running stamp={0} />
        ) : (
          cam && (
            <div
              style={{
                position: "absolute",
                left: pct(cam.x, W),
                top: pct(cam.y, H),
                width: pct(cam.w, W),
                height: pct(cam.h, H),
                boxSizing: "border-box",
                background: "#000",
                border: "1px solid rgba(255,255,255,0.3)",
                borderRadius: "0.5cqw",
                display: "grid",
                placeItems: "center",
                color: "#9a9aa6",
                fontSize: "1.3cqw",
                fontWeight: 600,
              }}
            >
              Room cam
            </div>
          )
        )}
      </div>
      <figcaption style={{ padding: "8px 2px 0", fontSize: 13, color: "#9a9aa6" }}>
        {people} on stage{screens ? `, ${screens} shared screen${screens > 1 ? "s" : ""}` : ""}
      </figcaption>
    </figure>
  );
}

export default function RoomCamPreview({
  audience,
  chat,
  emoji,
  people,
  screens,
  cols,
  big,
  layout,
}: {
  audience: number;
  chat: number;
  emoji: number;
  people: number[];
  screens: number;
  cols: number;
  big: boolean;
  layout: StageLayout;
}) {
  /* One clock for every frame, going round the made-up discussion. */
  const [began] = useState(() => (typeof performance === "undefined" ? 0 : performance.now()));
  const now = useMemo(() => () => FROM + ((performance.now() - began) % (SECONDS * 1000)), [began]);
  return (
    <main style={{ minHeight: "100vh", background: "#000", color: "#e5e5ec", padding: big ? 0 : 20, boxSizing: "border-box" }}>
      {!big && (
        <p style={{ margin: "0 0 16px", fontSize: 14, color: "#9a9aa6" }}>
          Where the room cam sits against each arrangement a recording is filmed in.
        </p>
      )}
      <div style={big ? { width: W } : { display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: 18 }}>
        {(big ? people.slice(0, 1) : people).map((n) => (
          <Frame key={n} people={n} screens={screens} audience={audience} chat={chat} emoji={emoji} layout={layout} now={now} live={big} />
        ))}
      </div>
    </main>
  );
}
