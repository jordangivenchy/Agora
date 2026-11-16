/* News pictures: the size each outlet's image CDN is asked for, and the
   larger renditions some outlets publish beside the one a feed hands over.

   upgradeImage rewrites URLs whose size is encoded in a way the outlet
   serves for every picture, so nothing needs checking. largerImage
   proposes a rendition most pictures have but not all; the refresh swaps
   it in only once the outlet answers for it (preferLargerImages). */

/** Outlet image CDNs encode the size in the URL; ask each for a
    hero-grade picture that is also light. The feed often hands over the
    original upload (Politico's are 5000px and 6MB, CNN's PNGs 4MB), and
    a phone waits seconds on one while its slide shows only the gradient.
    Signed CDNs must be left untouched (see largerImage for the Guardian). */
export function upgradeImage(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.hostname === "ichef.bbci.co.uk") {
      // 2048 keeps the ~900-CSS-px hero sharp on 2x displays (iChef
      // serves standard/{...2048,2560}; "standard/240" is a thumbnail).
      // A ".webp" suffix gets the same picture as WebP: a 2.4MB PNG
      // comes back at 190KB.
      u.pathname = u.pathname.replace(/\/standard\/\d+\//, "/standard/2048/");
      if (/\/standard\/2048\/.*\.(jpe?g|png)$/i.test(u.pathname)) u.pathname += ".webp";
      return u.toString();
    }
    if (u.hostname === "media.cnn.com" && u.pathname.startsWith("/api/v1/images/")) {
      // CNN's image API: c= is the crop, q= the transform. 1600 wide as
      // WebP is 100-350KB (the feed's "c=original" can be a 4MB PNG,
      // and its "w_800" is soft on a 2x hero).
      u.search = "?c=original&q=w_1600/f_webp";
      return u.toString();
    }
    if (u.hostname === "static.politico.com" && /\.(jpe?g|png)$/i.test(u.pathname)) {
      // Politico's 6MB originals, through its resizer on the same host:
      // 1600 wide is 130KB. (The resizer on www.politico.com sits behind
      // a bot check that turns the app's image loader away.)
      return `https://static.politico.com/dims4/default/resize/1600/?url=${encodeURIComponent(url)}`;
    }
    // Guardian (i.guim.co.uk) URLs are signed (&s=…): any parameter
    // change is refused. largerImage finds the same crop elsewhere.
    return url;
  } catch {
    return url;
  }
}

/* The Guardian's resizer: /img/media/<sha1>/<x_y_width_height>/master/<n>.<ext>. */
const GUARDIAN_MEDIA = /^\/img\/media\/([0-9a-f]{40})\/(\d+_\d+_(\d+)_\d+)\/(?:master\/)?\d+\.(jpe?g|png)$/i;
/* The NYT's square crop, with or without a version suffix. */
const NYT_SQUARE = /-mediumSquareAt3X(-v\d+)?\.jpg$/;

/** A larger (or better-shaped) rendition of the same picture that the
    outlet usually publishes, or null. Not every picture has it: confirm
    with imageExists before using it. */
export function largerImage(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.hostname === "i.guim.co.uk") {
    // The feeds now hand over the resizer's 140px thumbnail (a 4KB
    // picture stretched across the hero), and its signed query can't ask
    // for more. The same crop is published unsigned on media.guim.co.uk
    // at standard widths up to the crop's own — the files the Guardian's
    // Content API hands out. 1000 wide is sharp on a phone's hero and
    // 40-130KB.
    const m = GUARDIAN_MEDIA.exec(u.pathname);
    if (!m) return null;
    const width = [1000, 500].find((w) => w <= Number(m[3]));
    if (!width) return null;
    const ext = /png/i.test(m[4]) ? "png" : "jpg";
    return `https://media.guim.co.uk/${m[1]}/${m[2]}/${width}.${ext}`;
  }
  if (u.hostname === "static01.nyt.com" && NYT_SQUARE.test(u.pathname)) {
    // The feeds hand over the NYT's square crop; most pictures also have
    // a 3:2 one at 1500x1000 — the shape of a hero, and lighter.
    u.pathname = u.pathname.replace(NYT_SQUARE, "-threeByTwoMediumAt2X$1.jpg");
    return u.toString();
  }
  return null;
}

/** Whether the outlet serves a picture at this address. */
export async function imageExists(url: string, timeoutMs = 4000): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(timeoutMs) });
    return res.ok && (res.headers.get("content-type") ?? "").startsWith("image/");
  } catch {
    return false;
  }
}

/** Each story's picture, swapped for the larger rendition wherever the
    outlet has one; otherwise left as it was. */
export async function preferLargerImages<T extends { imageUrl?: string | null }>(
  stories: T[],
  exists: (url: string) => Promise<boolean> = imageExists,
): Promise<T[]> {
  return Promise.all(
    stories.map(async (s) => {
      const larger = s.imageUrl ? largerImage(s.imageUrl) : null;
      return larger && (await exists(larger)) ? { ...s, imageUrl: larger } : s;
    }),
  );
}
