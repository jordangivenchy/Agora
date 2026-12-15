/* An upright clip as a file: LiveKit's browser opens the clip's upright
   page (app/clip/[id]/vertical), films it at 1080 × 1920 from the moment
   the page says START_RECORDING until it says END_RECORDING, and writes
   one MP4 into the recordings bucket, beside the recording it was cut
   from (<room>/clips/<clip>.mp4). The same way a room is recorded:
   their browser, our page.

   Kept with the recording, so it goes when the recording does (thirty
   days, or the host deleting it: lib/recordingRetention empties the
   room's whole folder). The database holds nothing about it: a clip is
   still a window of its recording (the clips_window_only rule), and
   whether its file exists is asked of the bucket.

   What is known about an export while it is being made is a small note
   beside where the file will be (<clip>.json): which of LiveKit's
   recorders has it and when it began. Without it nothing could tell a
   film still being made from one that never will be, and a recorder
   that never hears END_RECORDING is paid for until someone stops it. */

import { EgressStatus, EncodedFileOutput, EncodedFileType, EncodingOptions, S3Upload, type EgressClient, type EgressInfo } from "livekit-server-sdk";
import type { HlsEnv } from "@/lib/recordingEgress";
import { FRAME_H, FRAME_W } from "./grid";
import type { FilmProgress } from "./progress";

/** 1080 × 1920 at thirty frames: what TikTok, Reels and Shorts take. */
export const CLIP_ENCODING = () => new EncodingOptions({ width: FRAME_W, height: FRAME_H, framerate: 30, videoBitrate: 6000, audioBitrate: 128 });

/** Upright films being made at once, across the site: each is one of
    LiveKit's recorders, paid for by the minute. */
export const MOST_AT_ONCE = 2;

const trimmed = (base: string) => base.replace(/\/+$/, "");

export function clipFileKey(roomId: string, clipId: string): string {
  return `${roomId}/clips/${clipId}.mp4`;
}
export function clipMarkKey(roomId: string, clipId: string): string {
  return `${roomId}/clips/${clipId}.json`;
}
/** Where a visitor gets the file, or the note, from. */
export function clipFileUrl(publicBase: string, roomId: string, clipId: string): string {
  return `${trimmed(publicBase)}/${clipFileKey(roomId, clipId)}`;
}
export function clipMarkUrl(publicBase: string, roomId: string, clipId: string): string {
  return `${trimmed(publicBase)}/${clipMarkKey(roomId, clipId)}`;
}

/** What lets the recorder past the closed-beta gate (lib/betaGate, signFilmLink). */
export type FilmDoor = { until: string; sig: string };

/** The page the recorder films. `film` has the page start itself and
    say when it begins and ends (components/clips/VerticalClipStage).
    While the site is invite-only the address also carries `door`: the
    recorder has no pass, and without it would film the key page. */
export function filmedClipUrl(origin: string, clipId: string, door?: FilmDoor | null): string {
  const page = `${trimmed(origin)}/clip/${clipId}/vertical?film=1`;
  return door ? `${page}&until=${encodeURIComponent(door.until)}&sig=${encodeURIComponent(door.sig)}` : page;
}

/** The clip one of LiveKit's recorders is filming, or null when it is
    filming something else (a room). */
export function clipBeingFilmed(e: Pick<EgressInfo, "request">): string | null {
  if (e.request?.case !== "web") return null;
  const m = /\/clip\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/vertical(?:[?#]|$)/i.exec(e.request.value.url ?? "");
  return m ? m[1].toLowerCase() : null;
}

/** The note beside a film being made. */
export interface ExportMark {
  /** LiveKit's recorder; null in the moment before it has one. */
  egressId: string | null;
  /** Epoch ms. */
  startedAt: number;
  /** It was given up on. */
  failed?: boolean;
}

export function readMark(text: string | null | undefined): ExportMark | null {
  if (!text) return null;
  try {
    const m = JSON.parse(text) as Partial<ExportMark> | null;
    if (!m || typeof m.startedAt !== "number" || !Number.isFinite(m.startedAt)) return null;
    return { egressId: typeof m.egressId === "string" && m.egressId ? m.egressId : null, startedAt: m.startedAt, ...(m.failed === true ? { failed: true } : {}) };
  } catch {
    return null;
  }
}

/** How long a film may take, in seconds: the recorder's browser starting,
    the page loading and settling, the clip itself, and the upload. */
export function filmingAllowance(lengthSeconds: number): number {
  return Math.max(0, lengthSeconds) + 120;
}

export type ExportState = "none" | "making" | "ready" | "failed";

/** Where a clip's upright film stands. `overdue`: it has been making
    for longer than it could take; whoever asked stops the recorder and
    marks it failed. */
export function exportState(fileThere: boolean, mark: ExportMark | null, lengthSeconds: number, nowMs: number): { state: ExportState; overdue: boolean } {
  if (fileThere) return { state: "ready", overdue: false };
  if (!mark) return { state: "none", overdue: false };
  if (mark.failed) return { state: "failed", overdue: false };
  if (nowMs - mark.startedAt > filmingAllowance(lengthSeconds) * 1000) return { state: "failed", overdue: true };
  return { state: "making", overdue: false };
}

/** A recorder that says it has finished is given this long for its file
    to be there, in seconds. */
const FILE_WAIT = 20;

/** What LiveKit says of the recorder making a film: how far along it is,
    or that it has stopped without one. The first real one was stopped
    fifteen seconds in, and its button went on saying "Making…" until the
    two minutes it could have taken were up. With nothing known of it
    (`info` null: just asked for, or LiveKit did not answer), it is
    still getting ready. */
export function filmStanding(info: Pick<EgressInfo, "status" | "updatedAt" | "endedAt" | "fileResults"> | null, mark: ExportMark, lengthSeconds: number, nowMs: number): FilmProgress | "stopped" {
  /* LiveKit's times are in nanoseconds, 0 when there is none. */
  const since = (...times: (bigint | undefined)[]) => {
    const at = times.find((t) => !!t);
    return Math.max(0, (nowMs - (at ? Number(at / BigInt(1_000_000)) : mark.startedAt)) / 1000);
  };
  const length = Math.max(1, lengthSeconds);
  switch (info?.status) {
    case EgressStatus.EGRESS_ACTIVE:
      return { stage: "filming", seconds: since(info.fileResults?.[0]?.startedAt, info.updatedAt), length };
    case EgressStatus.EGRESS_ENDING:
      return { stage: "saving", seconds: since(info.updatedAt), length };
    case EgressStatus.EGRESS_COMPLETE: {
      const seconds = since(info.endedAt, info.updatedAt);
      return seconds > FILE_WAIT ? "stopped" : { stage: "saving", seconds, length };
    }
    case EgressStatus.EGRESS_FAILED:
    case EgressStatus.EGRESS_ABORTED:
    case EgressStatus.EGRESS_LIMIT_REACHED:
      return "stopped";
    default:
      return { stage: "starting", seconds: since(), length };
  }
}

/** Have LiveKit film the clip's upright page into the bucket. */
export async function startClipExport(opts: { egress: EgressClient; hls: HlsEnv; origin: string; roomId: string; clipId: string; door?: FilmDoor | null }): Promise<EgressInfo> {
  const { egress, hls, origin, roomId, clipId, door } = opts;
  return egress.startWebEgress(
    filmedClipUrl(origin, clipId, door),
    new EncodedFileOutput({
      fileType: EncodedFileType.MP4,
      filepath: clipFileKey(roomId, clipId),
      output: {
        case: "s3",
        value: new S3Upload({
          endpoint: hls.endpoint,
          region: hls.region,
          bucket: hls.bucket,
          accessKey: hls.accessKey,
          secret: hls.secret,
          forcePathStyle: true,
          /* Saved when its link is opened, not played in the tab. */
          contentDisposition: `attachment; filename="agorasphere-clip-${clipId.slice(0, 8)}.mp4"`,
        }),
      },
    }),
    /* Nothing is filmed until the page says START_RECORDING: not the
       site's opening, nor the scene before the crowd is in it. */
    { encodingOptions: CLIP_ENCODING(), awaitStartSignal: true }
  );
}
