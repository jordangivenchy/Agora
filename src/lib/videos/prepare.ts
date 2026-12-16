/* A video from somebody's phone or computer, made ready to post in their
   own browser: cut to two minutes, brought down to 720p and to the kind
   every browser plays (an iPhone films in one that many don't), and sent
   in pieces. Done here because it costs nothing here; the server looks
   at what arrives all the same (lib/videos/look). */

import { MAX_VIDEO_SECONDS, MOST_PARTS, PART_BYTES } from "./link";

const SHORT_EDGE = 720;
const LONG_EDGE = 1280;
const FRAMES = 30;
const VIDEO_BITS = 2_500_000;
const AUDIO_BITS = 128_000;

/** Larger than this is a film, not a short. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024 * 1024;

export const CANT_HERE = "This browser can't add videos. Try Chrome, Edge or Safari.";
export const CANT_OPEN = "This video couldn't be opened here. Try another one, or another browser.";

export type VideoFacts = { duration: number; width: number; height: number };

/** The shape it goes up in: never larger than it was, sides even (the encoder asks for that). */
export function fitVideo(width: number, height: number): { width: number; height: number } {
  const by = Math.min(1, SHORT_EDGE / Math.min(width, height), LONG_EDGE / Math.max(width, height));
  const even = (n: number) => Math.max(2, Math.round((n * by) / 2) * 2);
  return { width: even(width), height: even(height) };
}

/** Bits a second for that shape: a small picture needs fewer. */
export function bitsFor(width: number, height: number): number {
  return Math.round(Math.max(600_000, Math.min(VIDEO_BITS, (VIDEO_BITS * width * height) / (SHORT_EDGE * LONG_EDGE))));
}

/** "1:05" */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function canPrepare(): boolean {
  return typeof VideoEncoder !== "undefined" && typeof VideoDecoder !== "undefined";
}

async function open(file: Blob) {
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  return { mb, input };
}

/** What the video is, or the reason it can't be added. */
export async function readVideo(file: File): Promise<VideoFacts> {
  if (!canPrepare()) throw new Error(CANT_HERE);
  if (file.size > MAX_FILE_BYTES) throw new Error("That video is too large. Keep it under 4 GB.");
  const { input } = await open(file);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error(CANT_OPEN);
    const [duration, width, height] = [await input.computeDuration(), await track.getDisplayWidth(), await track.getDisplayHeight()];
    if (!(duration > 0.2) || !width || !height) throw new Error(CANT_OPEN);
    return { duration, width, height };
  } catch (e) {
    throw e instanceof Error && e.message === CANT_OPEN ? e : new Error(CANT_OPEN);
  } finally {
    input.dispose();
  }
}

/** The part of it from `start`, two minutes at most, as it goes up. */
export async function prepareVideo(file: File, facts: VideoFacts, start: number, opts: { onProgress?: (part: number) => void; signal?: AbortSignal } = {}): Promise<Blob> {
  const { mb, input } = await open(file);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error(CANT_OPEN);
    const size = fitVideo(facts.width, facts.height);
    if (!(await mb.canEncodeVideo("avc", { ...size, quality: new mb.Quality({ bitrate: bitsFor(size.width, size.height) }) }))) throw new Error(CANT_HERE);
    const { averagePacketRate: rate } = await track.computePacketStats(120);
    /* Every browser plays AAC; the ones that can't write it write Opus,
       and the server makes that AAC. */
    const sound = (await mb.canEncodeAudio("aac")) ? "aac" : "opus";
    const target = new mb.BufferTarget();
    const work = await mb.Conversion.init({
      input,
      output: new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }), target }),
      tracks: "primary",
      trim: { start, end: Math.min(facts.duration, start + MAX_VIDEO_SECONDS) },
      video: {
        codec: "avc", ...size, fit: "fill", forceTranscode: true, allowTransformationMetadata: false,
        quality: new mb.Quality({ bitrate: bitsFor(size.width, size.height) }),
        ...(rate > FRAMES + 1 ? { frameRate: FRAMES } : {}),
      },
      audio: { codec: sound, quality: new mb.Quality({ bitrate: AUDIO_BITS }), numberOfChannels: 2, sampleRate: 48000 },
      /* Where it was filmed, and on what, stays with whoever filmed it. */
      tags: {},
      showWarnings: false,
    });
    if (!work.isValid || !work.utilizedTracks.some((t) => t.type === "video")) throw new Error(CANT_OPEN);
    if (opts.onProgress) work.onProgress = opts.onProgress;
    const stop = () => void work.cancel();
    opts.signal?.addEventListener("abort", stop);
    try {
      opts.signal?.throwIfAborted();
      await work.execute();
    } finally {
      opts.signal?.removeEventListener("abort", stop);
    }
    if (!target.buffer) throw new Error(CANT_OPEN);
    return new Blob([target.buffer], { type: "video/mp4" });
  } finally {
    input.dispose();
  }
}

const TROUBLE = "The video couldn't be sent. Check your connection and try again.";

async function post(url: string, init: RequestInit, tries: number): Promise<Record<string, unknown>> {
  for (let go = 1; ; go++) {
    const res = await fetch(url, { method: "POST", ...init }).catch((e) => { if (init.signal?.aborted) throw e; return null; });
    const answer = (await res?.json().catch(() => null)) as Record<string, unknown> | null;
    if (res?.ok && answer) return answer;
    /* Told why: asking again won't change it. */
    if ((res && res.status < 500) || go >= tries) throw new Error(typeof answer?.error === "string" ? answer.error : TROUBLE);
    await new Promise((r) => setTimeout(r, 800 * go));
  }
}

/** Sends it and has it checked. Returns where it is, or throws why not. */
export async function sendVideo(video: Blob, opts: { onProgress?: (part: number) => void; onChecking?: () => void; signal?: AbortSignal } = {}): Promise<{ path: string; width: number; height: number }> {
  const parts = Math.ceil(video.size / PART_BYTES);
  if (parts > MOST_PARTS) throw new Error("That video is too large. Try a shorter part of it.");
  const id = crypto.randomUUID();
  for (let n = 0; n < parts; n++) {
    await post(`/api/videos/${id}/part/${n}`, { body: video.slice(n * PART_BYTES, (n + 1) * PART_BYTES), headers: { "Content-Type": "application/octet-stream" }, signal: opts.signal }, 4);
    opts.onProgress?.((n + 1) / parts);
  }
  opts.onChecking?.();
  const done = await post(`/api/videos/${id}/finish`, { body: JSON.stringify({ parts }), headers: { "Content-Type": "application/json" }, signal: opts.signal }, 1);
  return done as { path: string; width: number; height: number };
}
