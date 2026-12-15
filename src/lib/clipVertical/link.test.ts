import { describe, expect, it } from "vitest";
import { clipFileUrl } from "./export";
import { clipIdInBody, clipLink, stripClipLink, verticalFileFor, verticalInBody } from "./link";

const CLIP = "dced1f3d-6d6e-4774-92be-744c4b761a70";
const OTHER = "0b1f6c1e-2a3b-4c5d-8e9f-a0b1c2d3e4f5";
const ROOM = "ef202fa5-9e28-44a1-b110-7b630c509b20";
const SITE = "https://agorasphere.net";

describe("a clip in a post", () => {
  it("says whether it is the upright one, and is the same clip either way", () => {
    for (const vertical of [true, false]) {
      const body = `Watch this.\n\n${clipLink(SITE, CLIP, vertical)}`;
      expect(verticalInBody(body)).toBe(vertical);
      expect(clipIdInBody(body)).toBe(CLIP);
      expect(stripClipLink(body)).toBe("Watch this.");
    }
  });

  it("takes the mark only for what it is, on the clip the post shows", () => {
    expect(verticalInBody(`${SITE}/clips/${CLIP}?from=a&vertical=1`)).toBe(true);
    expect(verticalInBody(`${SITE}/clips/${CLIP}?vertical=10`)).toBe(false);
    expect(verticalInBody(`${SITE}/clips/${CLIP}?vertical=0`)).toBe(false);
    expect(verticalInBody(`${SITE}/clips/${CLIP} ?vertical=1`)).toBe(false);
    expect(verticalInBody(`${SITE}/clips/${CLIP} and ${SITE}/clips/${OTHER}?vertical=1`)).toBe(false);
    for (const none of [null, undefined, "", "vertical=1"]) expect(verticalInBody(none)).toBe(false);
  });

  it("finds the video where the exporter puts it", () => {
    const bucket = "https://files.example/recordings";
    expect(verticalFileFor(`${bucket}/${ROOM}/index.m3u8`, ROOM, CLIP)).toBe(clipFileUrl(bucket, ROOM, CLIP));
    expect(verticalFileFor("https://elsewhere.example/video.m3u8", ROOM, CLIP)).toBeNull();
    expect(verticalFileFor(null, ROOM, CLIP)).toBeNull();
    expect(verticalFileFor(`${bucket}/${ROOM}/index.m3u8`, null, CLIP)).toBeNull();
  });
});
