"use client";

/* The room cam over a recording's video: the amphitheater with its
   audience in a small window at the right middle of the picture
   (roomCamPlan.ts has where it sits, who is in it, and why it is drawn
   by the player and not filmed).

   This file is the window: where it is over the video, how big, and the
   viewer making it larger. What is in it (the 3D bowl, the chat lines)
   is RoomCamBowl, loaded only once there is a cam to show. */

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "@/components/icons";
import { CAM_H, CAM_W, enlargeCam, planCam, type StageLayout } from "./roomCamPlan";
import type { RoomCamData } from "@/lib/roomCamData";
import "./room-cam.css";

const RoomCamBowl = dynamic(() => import("./RoomCamBowl"), { ssr: false });

/** Drawn narrower than this the bowl is a smudge, and in a phone-sized
    player the cam would crowd the picture: there it is left out (and the
    player offers no button for it). A 1920-wide recording shows it from
    a 720-wide player up. */
const CAM_MIN_SHOWN = 150;

type VideoRef = React.RefObject<HTMLVideoElement | null>;
type Picture = { vw: number; vh: number; left: number; top: number; w: number; h: number; running: boolean; moved: number };
const NO_PICTURE = "";

/* The picture's place and state as one line of text: the same text
   while nothing changed, so React only hears of a change. */
function pictureStore(video: VideoRef) {
  let moved = 0;
  const read = (): string => {
    const v = video.current;
    if (!v || !v.videoWidth || !v.videoHeight || !v.clientWidth || !v.clientHeight) return NO_PICTURE;
    const fit = Math.min(v.clientWidth / v.videoWidth, v.clientHeight / v.videoHeight);
    const w = v.videoWidth * fit;
    const h = v.videoHeight * fit;
    const at = [v.offsetLeft + (v.clientWidth - w) / 2, v.offsetTop + (v.clientHeight - h) / 2, w, h].map((n) => Math.round(n * 10) / 10);
    return [v.videoWidth, v.videoHeight, ...at, !v.paused && !v.ended ? 1 : 0, moved].join("|");
  };
  const subscribe = (f: () => void) => {
    const v = video.current;
    if (!v) return () => {};
    const seeked = () => { moved++; f(); };
    const events = ["loadedmetadata", "resize", "play", "playing", "pause", "ended", "emptied"];
    events.forEach((e) => v.addEventListener(e, f));
    v.addEventListener("seeked", seeked);
    const ro = new ResizeObserver(f);
    ro.observe(v);
    return () => {
      events.forEach((e) => v.removeEventListener(e, f));
      v.removeEventListener("seeked", seeked);
      ro.disconnect();
    };
  };
  return { read, subscribe };
}

function readPicture(line: string): Picture | null {
  if (!line) return null;
  const [vw, vh, left, top, w, h, running, moved] = line.split("|").map(Number);
  return { vw, vh, left, top, w, h, running: running === 1, moved };
}

/** The moment of the call the video is showing. */
function momentOf(video: VideoRef, wallAt: (videoSeconds: number) => number | null): number | null {
  const v = video.current;
  return v ? wallAt(v.currentTime) : null;
}

export interface RoomCamWindowProps {
  /** The picture's own size in pixels: the frame the cam is placed in. */
  frameW: number;
  frameH: number;
  /** How wide the picture is drawn on screen, in CSS pixels. */
  shownW: number;
  layout: StageLayout;
  roomId: string;
  data: RoomCamData;
  now: () => number | null;
  running: boolean;
  stamp: number;
}

/** The cam's window, inside an element that covers the recording's
    picture exactly. Null when this frame has no place for one. */
export function RoomCamWindow({ frameW, frameH, shownW, layout, roomId, data, now, running, stamp }: RoomCamWindowProps) {
  const [large, setLarge] = useState(false);
  const countRef = useRef<HTMLSpanElement>(null);
  const noteCount = useCallback((n: number) => {
    const text = n.toLocaleString("en-US");
    if (countRef.current && countRef.current.textContent !== text) countRef.current.textContent = text;
  }, []);
  const anyone = data.audience.length > 0;
  const small = planCam(frameW, frameH, layout);
  if (!small) return null;
  const box = large ? enlargeCam(frameW, frameH, small) : small;
  /* The bowl is drawn for CAM_W × CAM_H and scaled to the window. */
  const scale = (shownW / frameW) * (box.w / CAM_W);
  return (
    <div
      className={`rc-cam${large ? " is-large" : ""}`}
      style={{
        left: `${(box.x / frameW) * 100}%`,
        top: `${(box.y / frameH) * 100}%`,
        width: `${(box.w / frameW) * 100}%`,
        height: `${(box.h / frameH) * 100}%`,
        ["--rc-s" as string]: scale,
      }}
    >
      <div
        className="rc-bowl"
        style={{ width: CAM_W, height: CAM_H }}
        role="img"
        aria-label={anyone ? "The audience during the discussion" : "The amphitheater. Nobody was in the audience."}
      >
        <RoomCamBowl roomId={roomId} data={data} now={now} running={running} stamp={stamp} onCount={noteCount} />
      </div>
      {/* No count over a room nobody sat in: the empty seats say it. */}
      {anyone && (
        <span className="rc-count" aria-hidden>
          <Icon name="users" size={12} />
          <span ref={countRef}>0</span>
        </span>
      )}
      <button
        type="button"
        className="rc-size"
        aria-label={large ? "Make the audience smaller" : "Make the audience larger"}
        aria-pressed={large}
        title={large ? "Smaller" : "Larger"}
        onClick={(e) => { e.stopPropagation(); setLarge((l) => !l); }}
        onDoubleClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") e.stopPropagation(); }}
      >
        <Icon name={large ? "zoom-out" : "zoom-in"} size={14} />
      </button>
    </div>
  );
}

/** The cam over a recording's video: laid over the picture itself (not
    the bars a tall or wide player leaves around it), in step with the
    video while it plays and when it is moved.

    `video` is the player's own element; `wallAt` turns its time into the
    moment of the call (hlsTimeline). `onFits` hears whether there is a
    cam to show: the recording's frame has a place for one, and the
    player is big enough. With `shown` off nothing is drawn (the viewer
    hid the audience) and the 3D scene is not running, but `onFits` still
    hears, so the player keeps its button. */
export function RoomCamOverVideo({
  video,
  layout,
  roomId,
  data,
  wallAt,
  onFits,
  shown = true,
  minShown = CAM_MIN_SHOWN,
}: {
  video: VideoRef;
  layout: StageLayout;
  roomId: string;
  data: RoomCamData;
  wallAt: (videoSeconds: number) => number | null;
  onFits?: (fits: boolean) => void;
  shown?: boolean;
  /** The narrowest the cam is drawn, in CSS pixels: lower where a small
      player is there to show the host what posting with it looks like. */
  minShown?: number;
}) {
  const [store] = useState(() => pictureStore(video));
  const line = useSyncExternalStore(store.subscribe, store.read, () => NO_PICTURE);
  const picture = readPicture(line);

  const cam = picture ? planCam(picture.vw, picture.vh, layout) : null;
  const fits = !!picture && !!cam && cam.w * (picture.w / picture.vw) >= minShown;
  const known = !!picture;
  useEffect(() => {
    if (known) onFits?.(fits);
  }, [known, fits, onFits]);

  const now = useCallback(() => momentOf(video, wallAt), [video, wallAt]);

  if (!picture || !fits || !shown) return null;
  return (
    <div className="rc-layer" style={{ left: picture.left, top: picture.top, width: picture.w, height: picture.h }}>
      <RoomCamWindow
        frameW={picture.vw}
        frameH={picture.vh}
        shownW={picture.w}
        layout={layout}
        roomId={roomId}
        data={data}
        now={now}
        running={picture.running}
        stamp={picture.moved}
      />
    </div>
  );
}
