"use client";

/* The video in the post window (lib/videos/usePostVideo): what was
   picked, where a longer one's two minutes begin, and how far along it
   is once Post has been pressed. */

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { modalClose } from "@/components/messages/groups";
import { MAX_VIDEO_SECONDS } from "@/lib/videos/link";
import { clock } from "@/lib/videos/prepare";
import type { PostVideo, VideoStage } from "@/lib/videos/usePostVideo";
import "./video-attachment.css";

const WORDS: Record<VideoStage["at"], string> = { preparing: "Getting the video ready", sending: "Sending", checking: "Checking the video" };

export default function VideoAttachment({ video, small }: { video: PostVideo; small: boolean }) {
  const { picked, kept, start, stage, reading } = video;
  const el = useRef<HTMLVideoElement | null>(null);
  const [running, setRunning] = useState(false);
  const whole = picked?.facts.duration ?? 0;
  const long = whole > MAX_VIDEO_SECONDS;
  const end = Math.min(whole, start + MAX_VIDEO_SECONDS);

  useEffect(() => { if (el.current) el.current.currentTime = Math.max(0.01, start); }, [start]);
  /* Once it is on its way, the window is quiet. */
  useEffect(() => { if (stage) el.current?.pause(); }, [stage]);

  if (reading) return <p className="va-note" role="status">Opening the video…</p>;
  if (!picked && !kept) return null;
  const toggle = () => {
    const v = el.current;
    if (!v) return;
    if (!v.paused) return v.pause();
    if (v.currentTime >= end - 0.2 || v.currentTime < start) v.currentTime = start;
    void v.play().catch(() => {});
  };

  return (
    <div className="va">
      <div className="va-row">
        <span className={`va-shot${small ? " is-small" : ""}`}>
          {picked ? (
            <video
              key={picked.url}
              ref={el}
              src={`${picked.url}#t=0.01`}
              playsInline
              preload="auto"
              onPlay={() => setRunning(true)}
              onPause={() => setRunning(false)}
              onTimeUpdate={(e) => { if (e.currentTarget.currentTime >= end) e.currentTarget.pause(); }}
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={kept!.poster} alt="The video in this post" />
          )}
          {picked && !stage && (
            <button type="button" className="va-play" onClick={toggle} aria-label={running ? "Pause the video" : "Play the video"}>
              {!running && <span><Icon name="play" size={16} /></span>}
            </button>
          )}
          {picked && <span className="va-length" aria-hidden>{clock(Math.min(whole, MAX_VIDEO_SECONDS))}</span>}
        </span>
        {!stage && (
          <button type="button" onClick={() => video.pick(null)} aria-label="Remove the video" style={{ ...modalClose, width: 26, height: 26, borderRadius: 999 }}>
            <Icon name="x" size={12} />
          </button>
        )}
      </div>

      {long && !stage && (
        <label className="va-cut">
          <span>
            Videos in posts are 2 minutes at most. Choose where yours starts:
            <b> {clock(start)} to {clock(end)}</b>
          </span>
          <input type="range" min={0} max={Math.floor(whole - MAX_VIDEO_SECONDS)} step={1} value={start} onChange={(e) => video.setStart(Number(e.target.value))} aria-valuetext={`${clock(start)} to ${clock(end)}`} />
        </label>
      )}

      {stage && (
        <div className="va-stage" role="status">
          <span>{WORDS[stage.at]}{stage.at === "checking" ? "…" : ` ${stage.percent}%`}</span>
          <span className={`va-bar${stage.at === "checking" ? " is-waiting" : ""}`} aria-hidden><i style={stage.at === "checking" ? undefined : { width: `${stage.percent}%` }} /></span>
          <small>Keep this page open until it&apos;s posted.</small>
        </div>
      )}
    </div>
  );
}
