"use client";

/* A video in a post (community/ClipEmbed), an upright clip or one that
   somebody uploaded, as X shows one: it plays by itself, round and round and without sound, while it is the
   video nearest the middle of the screen; the corner has its sound, and
   a tap anywhere else fills the screen with it (ClipReel). Somebody who
   has asked for less motion or less data sees it still, with a play
   mark, until they tap it. */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "@/components/icons";
import { leftLabel, openReel, pageSound, playWithSound, takeTurns, type ReelPost } from "@/lib/clipReel";
import { useMediaQuery } from "@/lib/media";
import "./clip-reel.css";

const savesData = () => !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;

/** The box it plays in: as tall as it may be, and never wider than the post. */
export function videoBox(height: string, shape: { width: number; height: number }): React.CSSProperties {
  /* A link can be written by hand: no strips. */
  const ratio = Math.min(2.4, Math.max(0.42, shape.width / shape.height)).toFixed(4);
  return { width: `min(100%, calc(${height} * ${ratio}))`, aspectRatio: ratio };
}

const UPRIGHT = { width: 9, height: 16 };

export default function FeedVideo({ src, post, height, own, onGone }: {
  src: string;
  /** One that was uploaded: its shape, and the picture it opens on. */
  own?: { width: number; height: number; poster: string };
  post: ReelPost;
  /** The tallest it may be, as CSS: its width follows, and it is never wider than the post. */
  height: string;
  /** The video isn't there (a clip's recording has gone). */
  onGone: () => void;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const still = useMediaQuery("(prefers-reduced-motion: reduce)");
  const sound = useSyncExternalStore(pageSound.subscribe, pageSound.get, () => false);
  const [left, setLeft] = useState("");
  const [running, setRunning] = useState(false);

  useEffect(() => {
    const el = video.current;
    if (!box.current || !el || still || savesData()) return;
    return takeTurns({
      el: box.current,
      play: () => void playWithSound(el, pageSound.get()).then((has) => { if (!has && pageSound.get()) pageSound.set(false); }),
      pause: () => el.pause(),
    });
  }, [still]);

  useEffect(() => { if (video.current) video.current.muted = !sound; }, [sound]);

  const tick = () => { const el = video.current; if (el) setLeft(leftLabel(el.duration, el.currentTime)); };

  return (
    <div ref={box} className={`fv${own ? " is-own" : ""}`} style={videoBox(height, own ?? UPRIGHT)}>
      {/* The moment after 0: an iPhone shows no picture of a video that
          has not played unless it is asked for one. */}
      <video
        ref={video}
        src={own ? src : `${src}#t=0.01`}
        poster={own?.poster}
        muted
        loop
        playsInline
        preload="metadata"
        onLoadedMetadata={tick}
        onTimeUpdate={tick}
        onPlaying={() => setRunning(true)}
        onPause={() => setRunning(false)}
        onError={onGone}
      />
      <button type="button" className="fv-open" aria-label={`Watch full screen: ${post.title}`} onClick={() => openReel(post, video.current?.currentTime ?? 0)}>
        {!running && <span className="fv-play"><Icon name="play" size={22} /></span>}
      </button>
      {left && <span className="fv-left" aria-hidden>{left}</span>}
      <button type="button" className="fv-sound" aria-label={sound ? "Turn sound off" : "Turn sound on"} title={sound ? "Sound off" : "Sound on"} onClick={() => pageSound.set(!sound)}>
        <Icon name={sound ? "volume-2" : "volume-x"} size={15} />
      </button>
    </div>
  );
}
