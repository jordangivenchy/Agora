/* Sending a picture from the browser to the one place that takes them
   (api/images): it is checked there, and what comes back is its address
   or the reason it can't go up. */

import { MOST_UPLOAD_BYTES, type PictureUse } from "./uses";

/** Safari cannot write WebP and hands back a PNG, which for a photo can
    be more than the server takes; the same picture as a JPEG isn't. */
async function lighter(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return blob;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0);
  return (await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.88))) ?? blob;
}

export async function sendPicture(use: PictureUse, picture: Blob, room?: string): Promise<string> {
  let body = picture;
  if (body.size > MOST_UPLOAD_BYTES && body.type !== "image/gif") body = await lighter(body).catch(() => picture);
  const res = await fetch(`/api/images?for=${use}${room ? `&room=${encodeURIComponent(room)}` : ""}`, {
    method: "POST",
    headers: { "Content-Type": body.type || "application/octet-stream" },
    body,
  }).catch(() => null);
  const answer = (await res?.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (!res?.ok || !answer?.url) {
    throw new Error(answer?.error ?? (res?.status === 413 ? "That picture is too large." : "The picture couldn't be sent. Check your connection and try again."));
  }
  return answer.url;
}
