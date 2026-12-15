/* A picture as it arrives (api/images): whether it is one, the stills
   the check looks at, and the file to keep. Server-only. */

import sharp from "sharp";

const FORMATS = new Set(["jpeg", "png", "webp", "gif"]);
/** Stills looked at in an animated picture, spread from first to last. */
const STILLS = 4;
/** More than any phone's camera; past it the file is made to break whoever opens it. */
const MOST_PIXELS = 60_000_000;
const MOST_EDGE = 2048;

export type ReadPicture = {
  stills: Buffer[];
  /** The file to keep, and what it is. `still`: where a moving picture has no place (a profile picture). */
  file: (still: boolean) => Promise<{ bytes: Buffer; type: "image/webp" | "image/gif"; ext: "webp" | "gif" }>;
};

/** Which frames of `pages` to look at: the first, the last, and evenly between. */
export function framesToLookAt(pages: number, most = STILLS): number[] {
  if (!(pages > 1)) return [0];
  const n = Math.min(pages, most);
  return [...new Set(Array.from({ length: n }, (_, i) => Math.round((i * (pages - 1)) / (n - 1))))];
}

/** Null for anything that isn't a JPEG, PNG, WebP or GIF that opens. */
export async function readPicture(bytes: Buffer): Promise<ReadPicture | null> {
  try {
    const meta = await sharp(bytes, { limitInputPixels: MOST_PIXELS }).metadata();
    if (!meta.format || !FORMATS.has(meta.format) || !meta.width || !meta.height) return null;
    const pages = meta.pages ?? 1;
    const stills = await Promise.all(framesToLookAt(pages).map((page) =>
      sharp(bytes, { limitInputPixels: MOST_PIXELS, page })
        .rotate()
        .resize(768, 768, { fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 82 })
        .toBuffer()));
    return {
      stills,
      file: async (still) => {
        if (pages > 1 && !still && meta.format === "gif") return { bytes, type: "image/gif", ext: "gif" };
        /* Already as the site makes them: kept as it is. Anything else is
           made so, turned the right way up and without the place and the
           camera a photo carries with it. */
        if (pages === 1 && meta.format === "webp" && !meta.exif && Math.max(meta.width!, meta.height!) <= MOST_EDGE) return { bytes, type: "image/webp", ext: "webp" };
        const webp = await sharp(bytes, { limitInputPixels: MOST_PIXELS })
          .rotate()
          .resize(MOST_EDGE, MOST_EDGE, { fit: "inside", withoutEnlargement: true })
          .webp({ quality: 86 })
          .toBuffer();
        return { bytes: webp, type: "image/webp", ext: "webp" };
      },
    };
  } catch {
    return null;
  }
}
