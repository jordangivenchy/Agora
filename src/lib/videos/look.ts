/* Looking inside an uploaded video before anybody else can see it: the
   file is made over (one picture track, one sound track, nothing hidden
   in it, no place or camera, two minutes at most), and stills are taken
   from that very file for the check (lib/pictures/check). Done with
   ffmpeg, run as a program of its own. Server-only. */

import { execFile } from "node:child_process";
import { access, chmod, constants, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import sharp from "sharp";
import { MAX_VIDEO_SECONDS } from "./link";

const PATIENCE_MS = 90_000;
/** One still every so many seconds, and one at each cut besides: every
    cut half a second from the last still, or a second and a half when
    the video is so full of them that it would be too many to look at. */
const EVERY = 2;
const CUT_GAPS = [0.5, 1.5];
const MOST_STILLS = 150;
const MOST_EDGE = 1920;

export type LookedAt =
  | { ok: true; file: Buffer; poster: Buffer; width: number; height: number; seconds: number; stills: Buffer[] }
  | { ok: false; why: "not-a-video" | "too-big" };

let program: Promise<string> | null = null;
/** ffmpeg where it can be run: some hosts drop the mark that says a file may be. */
function ffmpeg(): Promise<string> {
  program ??= (async () => {
    if (!ffmpegPath) throw new Error("no ffmpeg for this machine");
    try {
      await access(ffmpegPath, constants.X_OK);
      return ffmpegPath;
    } catch {
      const copy = path.join(tmpdir(), "agora-ffmpeg");
      await copyFile(ffmpegPath, copy);
      await chmod(copy, 0o755);
      return copy;
    }
  })().catch((e) => { program = null; throw e; });
  return program;
}

/* Called this way and not straight: the bundler reads a straight call to
   execFile as "may need any file there is", and packs the whole project
   in with the route. */
const start = promisify(execFile);

/** Runs it and returns what it said; null when it gave up on the file. */
async function run(args: string[]): Promise<string | null> {
  const bin = await ffmpeg();
  try {
    return (await start(bin, ["-hide_banner", "-nostdin", "-y", ...args], { timeout: PATIENCE_MS, maxBuffer: 8 * 1024 * 1024, windowsHide: true })).stderr;
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { killed?: boolean };
    /* It couldn't be run, or took too long: not the video's doing. */
    if (typeof err.code === "string" || err.killed) throw new Error(`ffmpeg: ${err.message.slice(0, 160)}`);
    return null;
  }
}

/** The seconds between stills: a short video is looked at more closely. */
export function stillEvery(seconds: number): number {
  return Math.max(0.25, Math.min(EVERY, seconds / 8));
}

/** How long ffmpeg says a file is. */
export function secondsSaid(said: string): number | null {
  const m = /Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?)/.exec(said);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

export async function lookAtVideo(bytes: Buffer): Promise<LookedAt> {
  const dir = await mkdtemp(path.join(tmpdir(), "agora-video-"));
  try {
    const sent = path.join(dir, "sent.mp4");
    const kept = path.join(dir, "kept.mp4");
    const shots = path.join(dir, "shots");
    await Promise.all([writeFile(sent, bytes), mkdir(shots)]);
    /* Only an MP4 read from this one file: nothing in it may send
       ffmpeg to another address or another kind of reader. */
    const from = ["-protocol_whitelist", "file", "-f", "mov", "-i"];

    const about = await run([...from, sent, "-t", "0", "-map", "0:v:0", "-f", "null", "-"]);
    const picture = about?.split("\n").find((l) => /Stream #0:\d+.*Video:/.test(l));
    if (!about || !picture || !/Video: h264\b/.test(picture)) return { ok: false, why: "not-a-video" };
    const sound = about.split("\n").find((l) => /Stream #0:\d+.*Audio:/.test(l));

    const made = await run([
      ...from, sent, "-map", "0:v:0", "-map", "0:a:0?", "-t", String(MAX_VIDEO_SECONDS + 0.5),
      "-c:v", "copy", ...(sound && /Audio: aac\b/.test(sound) ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "128k"]),
      "-map_metadata", "-1", "-map_chapters", "-1", "-movflags", "+faststart", kept,
    ]);
    const seconds = made === null ? null : secondsSaid((await run([...from, kept, "-t", "0", "-map", "0:v:0", "-f", "null", "-"])) ?? "");
    if (!seconds) return { ok: false, why: "not-a-video" };

    const every = stillEvery(seconds);
    let names: string[] = [];
    for (const gap of CUT_GAPS) {
      await Promise.all(names.map((n) => rm(path.join(shots, n))));
      const taken = await run([
        ...from, kept, "-map", "0:v:0",
        "-vf", `select='isnan(prev_selected_t)+gte(t-prev_selected_t,${every})+gt(scene,0.25)*gte(t-prev_selected_t,${Math.min(gap, every)})',scale=768:768:force_original_aspect_ratio=decrease`,
        "-fps_mode", "vfr", "-q:v", "4", path.join(shots, "%04d.jpg"),
      ]);
      names = taken === null ? [] : (await readdir(shots)).sort();
      if (names.length <= MOST_STILLS) break;
    }
    const opening = await run([...from, kept, "-map", "0:v:0", "-frames:v", "1", "-q:v", "3", path.join(dir, "poster.jpg")]);
    if (opening === null || names.length === 0) return { ok: false, why: "not-a-video" };
    const poster = await readFile(path.join(dir, "poster.jpg"));
    const { width, height } = await sharp(poster).metadata();
    if (!width || !height) return { ok: false, why: "not-a-video" };
    if (Math.max(width, height) > MOST_EDGE) return { ok: false, why: "too-big" };
    return { ok: true, file: await readFile(kept), poster, width, height, seconds, stills: await Promise.all(names.map((n) => readFile(path.join(shots, n)))) };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
