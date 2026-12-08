import { describe, expect, it } from "vitest";
import { largeGif } from "./giphy";

describe("largeGif", () => {
  const base = "https://media0.giphy.com/media/v1.Y2lkPWZm/dYV5H8bET1jlfytOER";

  it("swaps Giphy's small renditions for the full-size WebP", () => {
    expect(largeGif(`${base}/200w.gif`)).toBe(`${base}/giphy.webp`);
    expect(largeGif(`${base}/200.gif?cid=abc&rid=200.gif`)).toBe(`${base}/giphy.webp`);
    expect(largeGif("https://media3.giphy.com/media/abc/100w.gif")).toBe("https://media3.giphy.com/media/abc/giphy.webp");
  });

  it("leaves other pictures alone", () => {
    const upload = "https://example.supabase.co/storage/v1/object/public/post-images/a/200w.gif";
    expect(largeGif(upload)).toBe(upload);
    expect(largeGif(`${base}/giphy.gif`)).toBe(`${base}/giphy.gif`);
  });
});
