import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ffmpeg from "ffmpeg-static";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import { lookAtVideo, secondsSaid, stillEvery } from "./look";

/* Real files, made with the same ffmpeg the server runs. */
const dir = mkdtempSync(path.join(tmpdir(), "look-test-"));
const make = (name: string, ...args: string[]) => {
  const out = path.join(dir, name);
  execFileSync(ffmpeg!, ["-hide_banner", "-loglevel", "error", "-y", ...args, out]);
  return readFileSync(out);
};
const H264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];
const blue = (s: number, size = "360x640") => ["-f", "lavfi", "-i", `color=c=blue:s=${size}:r=10:d=${s}`];
const hum = (s: number) => ["-f", "lavfi", "-i", `sine=frequency=300:duration=${s}`];
/** How red a still is, as a share of it. */
const red = async (still: Buffer) => { const { channels: [r, , b] } = await sharp(still).stats(); return r.mean > 120 && b.mean < 90; };

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("looking inside a video", () => {
  it("makes it over: its shape, its length, and nothing of where it was filmed", async () => {
    const bytes = make("phone.mp4", ...blue(6), ...hum(6), ...H264, "-c:a", "aac", "-metadata", "title=+37.7749-122.4194/", "-metadata", "comment=my home");
    expect(bytes.includes("+37.7749")).toBe(true);
    const seen = await lookAtVideo(bytes);
    if (!seen.ok) throw new Error(seen.why);
    expect([seen.width, seen.height]).toEqual([360, 640]);
    expect(seen.seconds).toBeCloseTo(6, 0);
    expect(seen.stills.length).toBeGreaterThanOrEqual(8);
    expect(seen.file.includes("+37.7749")).toBe(false);
    expect(seen.file.includes("my home")).toBe(false);
    expect((await sharp(seen.poster).metadata()).format).toBe("jpeg");
  }, 60_000);

  it("holds it to two minutes, whatever was sent", async () => {
    const seen = await lookAtVideo(make("long.mp4", ...blue(150, "64x64"), ...H264));
    if (!seen.ok) throw new Error(seen.why);
    expect(seen.seconds).toBeLessThanOrEqual(121);
    expect(seen.stills.length).toBeGreaterThanOrEqual(58);
    expect(seen.stills.length).toBeLessThanOrEqual(82);
  }, 60_000);

  it("sees a picture cut into the middle that falls between the regular stills", async () => {
    /* Red from 8.6 s to 9.6 s of 20: the stills are at 8 and at 10. */
    const seen = await lookAtVideo(make("cut.mp4", ...blue(20), "-vf", "drawbox=x=0:y=0:w=iw:h=ih:color=red:t=fill:enable='between(t,8.6,9.6)'", ...H264));
    if (!seen.ok) throw new Error(seen.why);
    expect((await Promise.all(seen.stills.map(red))).some(Boolean)).toBe(true);
  }, 60_000);

  it("keeps to a number it can look at when a video is nothing but cuts", async () => {
    const seen = await lookAtVideo(make("flash.mp4", ...blue(118, "64x64"), "-vf", "drawbox=x=0:y=0:w=iw:h=ih:color=red:t=fill:enable='lt(mod(t,1.2),0.6)'", ...H264));
    if (!seen.ok) throw new Error(seen.why);
    expect(seen.stills.length).toBeGreaterThanOrEqual(58);
    expect(seen.stills.length).toBeLessThanOrEqual(150);
  }, 60_000);

  it("shows only the picture it looked at: a second one hidden in the file is gone", async () => {
    const two = make("two.mp4", ...blue(3), "-f", "lavfi", "-i", "color=c=red:s=360x640:r=10:d=3", "-map", "0:v", "-map", "1:v", ...H264);
    const seen = await lookAtVideo(two);
    if (!seen.ok) throw new Error(seen.why);
    expect((await Promise.all(seen.stills.map(red))).some(Boolean)).toBe(false);
    expect(seen.file.toString("latin1").split("vmhd").length - 1).toBe(1);
  }, 60_000);

  it("turns sound no iPhone plays into sound they all do", async () => {
    const seen = await lookAtVideo(make("opus.mp4", ...blue(3), ...hum(3), ...H264, "-c:a", "libopus"));
    if (!seen.ok) throw new Error(seen.why);
    expect(seen.file.includes("mp4a")).toBe(true);
    expect(seen.file.includes("Opus")).toBe(false);
  }, 60_000);

  it("takes only a video it can show", async () => {
    expect(await lookAtVideo(Buffer.from("not a video at all"))).toEqual({ ok: false, why: "not-a-video" });
    expect(await lookAtVideo(make("sound.mp4", ...hum(2), "-c:a", "aac"))).toEqual({ ok: false, why: "not-a-video" });
    expect(await lookAtVideo(make("other.mp4", ...blue(2), "-c:v", "mpeg4"))).toEqual({ ok: false, why: "not-a-video" });
    expect(await lookAtVideo(make("huge.mp4", ...blue(1, "2560x1440"), ...H264))).toEqual({ ok: false, why: "too-big" });
    /* A list of other files to open, in a video's clothes. */
    expect(await lookAtVideo(Buffer.from("ffconcat version 1.0\nfile 'C:/Windows/win.ini'\n"))).toEqual({ ok: false, why: "not-a-video" });
    expect(await lookAtVideo(Buffer.from("#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1/secret\n"))).toEqual({ ok: false, why: "not-a-video" });
  }, 60_000);
});

it("looks at a short video more closely, and reads ffmpeg's clock", () => {
  expect(stillEvery(4)).toBe(0.5);
  expect(stillEvery(0.6)).toBe(0.25);
  expect(stillEvery(120)).toBe(2);
  expect(secondsSaid("  Duration: 00:01:59.96, start: 0.000000")).toBeCloseTo(119.96);
  expect(secondsSaid("nothing")).toBeNull();
});
