/* Pictures for posts, comments, messages and communities: made smaller
   here, in the browser, then sent to be checked and stored
   (lib/pictures/upload). Keeps aspect ratio, capping the long edge:
   posts render inline, so 1280px is plenty. */

import { sendPicture } from "@/lib/pictures/upload";
import { MOST_UPLOAD_BYTES } from "@/lib/pictures/uses";

/* A picture is shrunk here, in the browser, before it goes up, so what
   it weighed before hardly matters: a phone's photo is often over 10 MB.
   A GIF goes up as it is, so it has to be small enough to send. */
export const MAX_POST_IMAGE_BYTES = 40 * 1024 * 1024;
export const MAX_GIF_BYTES = MOST_UPLOAD_BYTES;

/** Why a file can't be the picture of a post, or null when it can. */
export function postImageProblem(file: { size: number; type: string }): string | null {
  if (file.type === "image/gif") return file.size > MAX_GIF_BYTES ? "That GIF is too large. Keep it under 4 MB." : null;
  return file.size > MAX_POST_IMAGE_BYTES ? "That picture is too large. Keep it under 40 MB." : null;
}

export async function makePostImage(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const MAX_EDGE = 1280;
    const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas unavailable");
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.85));
    if (!blob) throw new Error("image encode failed");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Sends a picture and returns its address; throws with the reason when
    it can't go up. GIFs are sent untouched (the canvas would freeze
    them) so they keep looping in the feed. */
export async function uploadPostImage(file: File, use: "post" | "message" = "post"): Promise<string> {
  const problem = postImageProblem(file);
  if (problem) throw new Error(problem);
  if (file.type === "image/gif") return sendPicture(use, file);
  const blob = await makePostImage(file).catch(() => {
    throw new Error("This picture couldn't be opened. Try a JPEG or PNG.");
  });
  return sendPicture(use, blob);
}

/** Square variant (community avatars): center-crop to 512px. */
export async function uploadSquareImage(file: File): Promise<string> {
  if (file.size > MAX_POST_IMAGE_BYTES) throw new Error("That picture is too large. Keep it under 40 MB.");
  const { makeSquareThumb } = await import("./thumbs");
  return sendPicture("post", await makeSquareThumb(file));
}
