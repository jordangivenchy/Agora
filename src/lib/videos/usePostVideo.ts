"use client";

/* The video in a post being written (community/PostComposer shows it,
   community/VideoAttachment draws it). Picked, it is only read; it is
   made ready, sent and checked when Post is pressed, and the link it
   comes back with goes at the end of the post's text. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { videoInBody, videoLink, type UploadedVideo } from "./link";
import { CANT_HERE, canPrepare, prepareVideo, readVideo, sendVideo, type VideoFacts } from "./prepare";

/** Sending it was called off by the person sending it. */
export class VideoStopped extends Error {}

export type VideoStage = { at: "preparing" | "sending" | "checking"; percent: number };

export type PostVideo = {
  /** Whether the site takes videos just now. */
  on: boolean;
  picked: { file: File; url: string; facts: VideoFacts } | null;
  /** The video the post already has, while it is being edited. */
  kept: UploadedVideo | null;
  /** The second the two minutes of a longer video begin at. */
  start: number;
  setStart: (at: number) => void;
  /** It is being opened. */
  reading: boolean;
  stage: VideoStage | null;
  problem: string | null;
  pick: (file: File | null) => void;
  /** Says so, and true, where this browser can't do it. */
  cant: () => boolean;
  /** Start over: with nothing, or with the link of the post being edited. */
  reset: (link?: string | null) => void;
  stop: () => void;
  /** The link for the post's text, or null with no video. Throws why not. */
  send: () => Promise<string | null>;
};

let asked: Promise<boolean> | null = null;
/** Asked once a visit. */
function siteTakesVideos(): Promise<boolean> {
  asked ??= fetch("/api/videos", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((b: { on?: boolean } | null) => b?.on === true)
    .catch(() => { asked = null; return false; });
  return asked;
}

export function usePostVideo(open: boolean): PostVideo {
  const [on, setOn] = useState(false);
  const [picked, setPicked] = useState<PostVideo["picked"]>(null);
  const [link, setLink] = useState<string | null>(null);
  const [start, setStart] = useState(0);
  const [reading, setReading] = useState(false);
  const [stage, setStage] = useState<VideoStage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const turn = useRef(0);
  const shown = useRef<string | null>(null);
  const stopper = useRef<AbortController | null>(null);
  /* Sent already, and the post itself then failed: not sent twice. */
  const sent = useRef<{ file: File; start: number; link: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void siteTakesVideos().then((yes) => { if (alive) setOn(yes); });
    return () => { alive = false; };
  }, [open]);

  const show = useCallback((next: PostVideo["picked"]) => {
    if (shown.current) URL.revokeObjectURL(shown.current);
    shown.current = next?.url ?? null;
    setPicked(next);
  }, []);

  const stop = useCallback(() => stopper.current?.abort(), []);
  useEffect(() => () => {
    stopper.current?.abort();
    if (shown.current) URL.revokeObjectURL(shown.current);
  }, []);

  const reset = useCallback((was: string | null = null) => {
    turn.current++;
    stopper.current?.abort();
    sent.current = null;
    show(null);
    setLink(was);
    setStart(0);
    setReading(false);
    setProblem(null);
  }, [show]);

  const pick = useCallback((file: File | null) => {
    reset();
    if (!file) return;
    const mine = turn.current;
    setReading(true);
    readVideo(file)
      .then((facts) => { if (mine === turn.current) show({ file, url: URL.createObjectURL(file), facts }); })
      .catch((e) => { if (mine === turn.current) setProblem((e as Error).message); })
      .finally(() => { if (mine === turn.current) setReading(false); });
  }, [reset, show]);

  const cant = useCallback(() => {
    if (canPrepare()) return false;
    setProblem(CANT_HERE);
    return true;
  }, []);

  const send = useCallback(async () => {
    if (!picked) return link;
    const { file, facts } = picked;
    if (sent.current?.file === file && sent.current.start === start) return sent.current.link;
    const stopped = new AbortController();
    stopper.current = stopped;
    const at = (name: VideoStage["at"]) => (part: number) => {
      const percent = Math.min(100, Math.round(part * 100));
      setStage((was) => (was?.at === name && was.percent === percent ? was : { at: name, percent }));
    };
    setProblem(null);
    at("preparing")(0);
    try {
      const made = await prepareVideo(file, facts, start, { onProgress: at("preparing"), signal: stopped.signal });
      at("sending")(0);
      const got = await sendVideo(made, { onProgress: at("sending"), onChecking: () => at("checking")(0), signal: stopped.signal });
      stopped.signal.throwIfAborted();
      sent.current = { file, start, link: videoLink(window.location.origin, got.path, got.width, got.height) };
      return sent.current.link;
    } catch (e) {
      if (stopped.signal.aborted) throw new VideoStopped();
      throw e instanceof Error ? e : new Error("The video couldn't be added. Try again.");
    } finally {
      if (stopper.current === stopped) stopper.current = null;
      setStage(null);
    }
  }, [picked, link, start]);

  const kept = useMemo(() => videoInBody(link), [link]);
  return useMemo(
    () => ({ on, picked, kept, start, setStart, reading, stage, problem, pick, cant, reset, stop, send }),
    [on, picked, kept, start, reading, stage, problem, pick, cant, reset, stop, send],
  );
}
