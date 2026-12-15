/* What a picture on the site is for (api/images). Shared by the browser
   and the server. */

export const PICTURE_USES = ["post", "message", "avatar", "banner", "thumbnail"] as const;
export type PictureUse = (typeof PICTURE_USES)[number];

/** The most the server can be sent at once (Vercel stops at 4.5 MB). */
export const MOST_UPLOAD_BYTES = 4 * 1024 * 1024;
