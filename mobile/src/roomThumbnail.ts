/* A room's card thumbnail: a 16:9 picture (the shape of the feed's and
   the replays' cards; square cards take its middle), 1280×720 JPEG in
   the host's folder of the thumbnails bucket, its public URL on the room
   (debate_rooms.thumbnail_url). Cards fall back to the host's profile
   picture when there is none. The host fits it first (thumbCrop.tsx,
   which calls cropToThumbnail); a picture that skipped that is
   centre-cropped here. Until 2026-12-06 the app cut a 512 square from
   the middle, as the site still does (lib/thumbs.ts). */
import { supabase } from "./supabase";
import type { PickedImage } from "./postImages";

export const THUMB_ASPECT = 16 / 9;
const OUT_W = 1280;
const OUT_H = 720;

type Crop = { originX: number; originY: number; width: number; height: number };

/** The given part of the picture, cut out and brought to 1280×720. */
export async function cropToThumbnail(img: PickedImage, crop: Crop): Promise<PickedImage> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { manipulateAsync, SaveFormat } = require("expo-image-manipulator") as typeof import("expo-image-manipulator");
  const out = await manipulateAsync(img.uri, [{ crop }, { resize: { width: OUT_W, height: OUT_H } }], { compress: 0.85, format: SaveFormat.JPEG });
  return { uri: out.uri, width: out.width, height: out.height, gif: false };
}

/** The middle 16:9 of a picture. */
function middle(img: PickedImage): Crop {
  const w = img.width, h = img.height;
  const cw = Math.min(w, Math.floor(h * THUMB_ASPECT));
  const ch = Math.min(h, Math.floor(w / THUMB_ASPECT));
  return { originX: Math.round((w - cw) / 2), originY: Math.round((h - ch) / 2), width: cw, height: ch };
}

export async function uploadRoomThumbnail(hostId: string, roomId: string, img: PickedImage): Promise<string> {
  /* Already fitted (thumbCrop.tsx): up as it is. */
  const fitted = img.width === OUT_W && img.height === OUT_H && !img.gif && /\.jpe?g$/i.test(img.uri);
  const file = fitted ? img : await cropToThumbnail(img, middle(img));
  const buf = await (await fetch(file.uri)).arrayBuffer();
  const path = `${hostId}/${roomId}.jpg`;
  const { error: upErr } = await supabase.storage.from("thumbnails").upload(path, buf, { upsert: true, cacheControl: "3600", contentType: "image/jpeg" });
  if (upErr) throw new Error(upErr.message);
  const url = supabase.storage.from("thumbnails").getPublicUrl(path).data.publicUrl;
  const { error: dbErr } = await supabase.from("debate_rooms").update({ thumbnail_url: url }).eq("id", roomId);
  if (dbErr) throw new Error(dbErr.message);
  return url;
}
