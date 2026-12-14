/* Which part of the amphitheater an upright clip's band shows.

   The band is a wide strip across the top of an upright frame, and the
   vantage it is seen from (AgoraScene3D VANTAGE.floor, across the floor)
   is composed for a whole screen: sky above the back row, the whole
   floor below. Shown whole in
   the band, a room of thirty is a few figures under a wall of empty
   seats. Jordan's rule for the band: no empty sky, the crowd starts
   right at the top, and the seats and the lit floor fill it.

   So the scene is drawn for its usual shape and enlarged, and the band
   shows the part from just over the heads of the furthest row anyone
   sits in, down to the far half of the floor (the question and the fact
   check are written over that). A small room is enlarged more than a
   full one: its people are larger, and the seats cut off at the sides
   are the ends of the rows, which fill last.

   The same arithmetic the scene's camera does, so the answer can be
   worked out before a frame is drawn, and tested. */

import * as THREE from "three";
import { VANTAGE, closeUpFor, generateSeats, layoutFor, lensFor, seatTaker } from "@/components/agora/AgoraScene3D";
import { MIC_POS } from "@/components/agora/queueLayout";
import { STONE } from "@/components/agora/sceneTokens";

/** The box the scene is drawn for, before it is enlarged: the shape the
    audience's vantage is composed for. Small, because the recorder's
    browser draws it without a graphics card. */
export const SCENE_W = 1180;
export const SCENE_H = 738;

/** Where in the band the furthest heads and the floor's far edge sit,
    as shares of the band's height. */
const HEADS_AT = 0.05;
/* Low enough that a chat line over a head in the front rows is clear of
   the apps' tabs at the top of the frame (ClipBowl); the floor's foot
   below it is where the question is written. */
const FLOOR_AT = 0.79;
/** The most the scene is enlarged: past this a front row is a handful
    of giants. A room this small has empty rows above its people. */
const MOST_ENLARGED = 2.7;
/** The seats a band frames when nobody is in them: the first three rows. */
const EMPTY_FRAMES = 61;

export interface BowlCrop {
  /** How much the scene's box is enlarged. */
  scale: number;
  /** Where the enlarged box's corner sits against the band's: both zero or less. */
  left: number;
  top: number;
}

/** Where a point of the room is in the scene's picture, as a share of
    its height from the top, for `near` (closeUpFor). */
function heightIn(point: THREE.Vector3, near: number): number {
  return (1 - point.clone().project(cameraFor(near)).y) / 2;
}

let lastCamera: { near: number; cam: THREE.PerspectiveCamera } | null = null;
/** The scene's camera for `near`, as the scene itself aims it. */
function cameraFor(near: number): THREE.PerspectiveCamera {
  if (lastCamera?.near === near) return lastCamera.cam;
  const aspect = SCENE_W / SCENE_H;
  const cam = new THREE.PerspectiveCamera(lensFor(aspect), aspect, 0.1, 300);
  const at = (v: readonly [number, number, number]) => new THREE.Vector3(v[0], v[1], v[2]);
  cam.position.lerpVectors(at(VANTAGE.floor.pos), at(VANTAGE.floorClose.pos), near);
  cam.lookAt(new THREE.Vector3().lerpVectors(at(VANTAGE.floor.look), at(VANTAGE.floorClose.look), near));
  cam.updateMatrixWorld();
  lastCamera = { near, cam };
  return cam;
}

/** The seats `count` people take, in the order they sat down, and how
    far the vantage has come in for them. */
function seating(count: number) {
  const seats = generateSeats(layoutFor(Math.max(1, count)));
  /* As the scene seats them: by turns, one side then the other. */
  const take = seatTaker(seats);
  const taken: typeof seats = [];
  for (let i = 0; i < (count || EMPTY_FRAMES); i++) {
    const idx = take(i % 2 === 0 ? "pro" : "con");
    if (idx === undefined) break;
    taken.push(seats[idx]);
  }
  const furthest = taken.reduce((row, s) => Math.max(row, s.row), 0);
  return { taken, near: count ? closeUpFor(furthest) : 0 };
}

const headOf = (s: { x: number; y: number; z: number; scale: number }) => new THREE.Vector3(s.x, s.y + 1.72 * s.scale, s.z);

/** Where in the band the head of the `nth` person to sit down is (0 the
    first), with `seated` people in: the band's pixels from its corner.
    Null when there is no such person. A chat line stands over its
    writer's head, so this says whether there is room for it. */
export function headInBand(seated: number, nth: number, bandW: number, bandH: number): { x: number; y: number } | null {
  const count = Math.max(0, Math.floor(seated));
  if (!(nth >= 0) || nth >= count) return null;
  const { taken, near } = seating(count);
  if (!taken[nth]) return null;
  const crop = bowlCrop(count, bandW, bandH);
  const at = headOf(taken[nth]).project(cameraFor(near));
  return {
    x: crop.left + ((at.x + 1) / 2) * SCENE_W * crop.scale,
    y: crop.top + ((1 - at.y) / 2) * SCENE_H * crop.scale,
  };
}

/** The crop for a band `bandW` × `bandH` with `seated` people in the seats. */
export function bowlCrop(seated: number, bandW: number, bandH: number): BowlCrop {
  const count = Math.max(0, Math.floor(seated));
  const { taken, near } = seating(count);
  /* The highest head in the picture, and the floor's far edge. */
  let heads = 1;
  for (const s of taken) heads = Math.min(heads, heightIn(headOf(s), near));
  const floor = heightIn(new THREE.Vector3(MIC_POS.x, MIC_POS.y, MIC_POS.z - STONE.radius), near);

  /* Enlarged so the stretch from the heads to the floor's edge takes
     its share of the band; never so little that the band shows past the
     scene's sides, never so much that the people are a handful of giants. */
  const wanted = ((FLOOR_AT - HEADS_AT) * bandH) / Math.max(0.05, floor - heads);
  const least = Math.max(bandW / SCENE_W, bandH / SCENE_H);
  const scale = Math.max(least, Math.min(MOST_ENLARGED, wanted / SCENE_H));
  const h = SCENE_H * scale;
  const w = SCENE_W * scale;
  /* The floor's edge where it belongs; the top wherever that leaves it,
     inside the scene. */
  const top = Math.max(bandH - h, Math.min(0, FLOOR_AT * bandH - floor * h));
  return { scale, left: -(w - bandW) / 2, top };
}
