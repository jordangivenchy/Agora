import { describe, expect, it } from "vitest";
import { clipIdInBody, stripClipLink } from "@/lib/clipVertical/link";
import { BODY_MIN, cleanTextError } from "@/lib/cleanText";
import { LINK_ROOM, fromLetters, stripVideoLink, videoInBody, videoLink, videoLinkIn, videoPath } from "./link";
import { bitsFor, clock, fitVideo } from "./prepare";

const WHO = "bbbbbbbbccccddddeeeeffffffffffff";
const ID = "kkkkkkkkllllmmmmnnnnoooooooooooo";
const CLIP = "dced1f3d-6d6e-4774-92be-744c4b761a70";
const LINK = videoLink("https://agorasphere.net", videoPath("11111111-2222-3333-4444-555555555555", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"), 720, 1280);

describe("a video's link in a post", () => {
  it("says which video, and its shape", () => {
    expect(videoInBody(`Look at this\n\n${LINK}`)).toEqual({ id: ID, src: `/videos/${WHO}/${ID}.mp4`, poster: `/videos/${WHO}/${ID}.jpg`, width: 720, height: 1280 });
    expect(LINK.length).toBeLessThan(LINK_ROOM);
  });
  it("is taken out of the words, and can be put back", () => {
    expect(stripVideoLink(`Look at this\n\n${LINK}`)).toBe("Look at this");
    expect(stripVideoLink(LINK)).toBe("");
    expect(stripVideoLink("No video here ")).toBe("No video here ");
    expect(videoLinkIn(`Look at this\n\n${LINK}`)).toBe(LINK);
    expect(videoLinkIn("No video here")).toBeNull();
  });
  it("sits beside a clip's without either being lost", () => {
    const both = `Words\n\n${LINK}\n\nhttps://agorasphere.net/clips/${CLIP}?vertical=1`;
    expect(stripClipLink(both)).toBe("Words");
    expect(clipIdInBody(both)).toBe(CLIP);
    expect(videoInBody(both)?.id).toBe(ID);
    expect(stripClipLink(`Words\n\n${LINK}`)).toBe("Words");
  });
  it("only ever leads to our own address, whatever site was typed", () => {
    expect(videoInBody(`https://elsewhere.example/videos/${WHO}/${ID}?s=720x1280`)?.src).toBe(`/videos/${WHO}/${ID}.mp4`);
    for (const not of [null, "", "https://agorasphere.net/videos/one/two", `https://agorasphere.net/videos/${ID}`]) expect(videoInBody(not)).toBeNull();
  });
  it("never reads as a blocked word, whoever's it is", () => {
    const refused = Array.from({ length: 20_000 }, (_, i) => `Words\n\n${videoLink("https://agorasphere.net", videoPath(crypto.randomUUID(), crypto.randomUUID()), 16 + i % 1265, 1280 - (i * 7) % 1264)}`).filter((body) => cleanTextError(body, BODY_MIN));
    expect(refused).toEqual([]);
  }, 60_000);
  it("leads back to the ids it is kept under", () => {
    const id = crypto.randomUUID();
    expect(fromLetters(videoPath(id, id).split("/")[2])).toBe(id);
    for (const not of [id, "abc", "z".repeat(32), ".."]) expect(fromLetters(not)).toBeNull();
  });
  it("is an ordinary wide video when its shape makes no sense", () => {
    for (const q of ["", "?s=0x10", "?s=99999x5", "?s=axb", "?s=720"]) {
      expect(videoInBody(`https://agorasphere.net/videos/${WHO}/${ID}${q}`)).toMatchObject({ width: 16, height: 9 });
    }
  });
});

describe("what it is made into", () => {
  it("is 720p at most, in its own shape, with even sides", () => {
    expect(fitVideo(2160, 3840)).toEqual({ width: 720, height: 1280 });
    expect(fitVideo(1920, 1080)).toEqual({ width: 1280, height: 720 });
    expect(fitVideo(480, 853)).toEqual({ width: 480, height: 854 });
    expect(fitVideo(4000, 1000)).toEqual({ width: 1280, height: 320 });
  });
  it("uses fewer bits for a small picture", () => {
    expect(bitsFor(720, 1280)).toBe(2_500_000);
    expect(bitsFor(360, 640)).toBe(625_000);
    expect(bitsFor(64, 64)).toBe(600_000);
  });
  it("tells the time", () => {
    expect([clock(0), clock(65.4), clock(600)]).toEqual(["0:00", "1:05", "10:00"]);
  });
});
