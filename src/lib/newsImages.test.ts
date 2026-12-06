import { describe, expect, it } from "vitest";
import { largerImage, preferLargerImages, upgradeImage } from "./newsImages";

/* URLs as the feed delivered them on 2026-11-14. */
const GUARDIAN_THUMB =
  "https://i.guim.co.uk/img/media/00dec276feaa13633c2f6979640250c2d33b3997/1281_1265_5301_4240/master/5301.jpg?width=140&quality=85&auto=format&fit=max&s=ba1ed9538fc1d843221a35ac6858be5a";
const NYT_SQUARE =
  "https://static01.nyt.com/images/2026/11/03/multimedia/03hfo-pol-boebert-loses-tjkf/03hfo-pol-boebert-loses-tjkf-mediumSquareAt3X.jpg";

describe("upgradeImage", () => {
  it("asks BBC iChef for 2048 wide, as WebP", () => {
    expect(upgradeImage("https://ichef.bbci.co.uk/ace/standard/240/cpsprodpb/8015/live/4a01.png")).toBe(
      "https://ichef.bbci.co.uk/ace/standard/2048/cpsprodpb/8015/live/4a01.png.webp",
    );
  });
  it("asks CNN's image API for 1600 wide WebP", () => {
    expect(upgradeImage("https://media.cnn.com/api/v1/images/stellar/prod/a.png?c=original")).toBe(
      "https://media.cnn.com/api/v1/images/stellar/prod/a.png?c=original&q=w_1600/f_webp",
    );
  });
  it("sends Politico originals through its resizer", () => {
    expect(upgradeImage("https://static.politico.com/a/b/photo.jpg")).toBe(
      `https://static.politico.com/dims4/default/resize/1600/?url=${encodeURIComponent("https://static.politico.com/a/b/photo.jpg")}`,
    );
  });
  it("leaves signed Guardian URLs, other hosts and bad input alone", () => {
    expect(upgradeImage(GUARDIAN_THUMB)).toBe(GUARDIAN_THUMB);
    expect(upgradeImage("https://example.com/a.jpg")).toBe("https://example.com/a.jpg");
    expect(upgradeImage("not a url")).toBe("not a url");
    expect(upgradeImage(null)).toBeNull();
  });
});

describe("largerImage", () => {
  it("finds the Guardian crop at 1000 wide on the unsigned media host", () => {
    expect(largerImage(GUARDIAN_THUMB)).toBe(
      "https://media.guim.co.uk/00dec276feaa13633c2f6979640250c2d33b3997/1281_1265_5301_4240/1000.jpg",
    );
  });
  it("takes a smaller standard width when the crop is narrower, and none below 500", () => {
    const crop = (w: number) =>
      `https://i.guim.co.uk/img/media/${"a".repeat(40)}/0_0_${w}_${w}/master/${w}.jpg?width=140&s=x`;
    expect(largerImage(crop(800))).toBe(`https://media.guim.co.uk/${"a".repeat(40)}/0_0_800_800/500.jpg`);
    expect(largerImage(crop(400))).toBeNull();
  });
  it("keeps a Guardian PNG a PNG", () => {
    expect(largerImage(`https://i.guim.co.uk/img/media/${"b".repeat(40)}/0_0_2000_1200/master/2000.png?s=x`)).toBe(
      `https://media.guim.co.uk/${"b".repeat(40)}/0_0_2000_1200/1000.png`,
    );
  });
  it("asks the NYT for its 3:2 crop instead of the square, keeping a version suffix", () => {
    expect(largerImage(NYT_SQUARE)).toBe(NYT_SQUARE.replace("-mediumSquareAt3X.jpg", "-threeByTwoMediumAt2X.jpg"));
    expect(largerImage(NYT_SQUARE.replace(".jpg", "-v4.jpg"))).toBe(
      NYT_SQUARE.replace("-mediumSquareAt3X.jpg", "-threeByTwoMediumAt2X-v4.jpg"),
    );
  });
  it("has nothing for other renditions, hosts or paths", () => {
    expect(largerImage(NYT_SQUARE.replace("mediumSquareAt3X", "superJumbo"))).toBeNull();
    expect(largerImage("https://i.guim.co.uk/img/static/sys-images/a.jpg?s=x")).toBeNull();
    expect(largerImage("https://ichef.bbci.co.uk/ace/standard/2048/a.jpg.webp")).toBeNull();
    expect(largerImage("not a url")).toBeNull();
  });
});

describe("preferLargerImages", () => {
  const stories = [
    { id: "g", imageUrl: GUARDIAN_THUMB },
    { id: "n", imageUrl: NYT_SQUARE },
    { id: "b", imageUrl: "https://ichef.bbci.co.uk/ace/standard/2048/a.jpg.webp" },
    { id: "none", imageUrl: null },
  ];

  it("swaps in a larger rendition only where the outlet serves it", async () => {
    const asked: string[] = [];
    const out = await preferLargerImages(stories, async (url) => {
      asked.push(url);
      return url.startsWith("https://media.guim.co.uk/");
    });
    expect(out.map((s) => s.imageUrl)).toEqual([
      "https://media.guim.co.uk/00dec276feaa13633c2f6979640250c2d33b3997/1281_1265_5301_4240/1000.jpg",
      NYT_SQUARE,
      "https://ichef.bbci.co.uk/ace/standard/2048/a.jpg.webp",
      null,
    ]);
    // Only the two outlets with a candidate were asked.
    expect(asked).toHaveLength(2);
  });

  it("keeps every story as it was when nothing answers", async () => {
    const out = await preferLargerImages(stories, async () => false);
    expect(out).toEqual(stories);
  });
});
