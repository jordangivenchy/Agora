/* Where the people are in an upright clip's band.

   The band is the strip across the top of an upright frame, and it shows
   the whole amphitheater from where the room's audience sees it, facing
   the crowd (AgoraScene3D VANTAGE.audience). The scene is drawn for the band's own
   box, and its lens is solved for the box's shape (lensFor), so every
   row is in the picture, from the lanterns on the top wall down to the
   floor: in the wide band over a grid of speakers, and in the taller one
   of the three-person layout.

   Until 2026-12-14 the band was a close look from across the floor,
   enlarged and cropped to the people in it. Jordan, on seeing it move:
   "when it's super close like that ... the detail that we have doesn't
   make up for the lack of people ... we should just have it at the
   distance that we originally pointed out." The angle was right and the
   distance was not: see VANTAGE.

   The same arithmetic the scene's camera does, so where a head is can be
   worked out before a frame is drawn, and tested. */

import * as THREE from "three";
import { VANTAGE, generateSeats, layoutFor, lensFor, seatTaker } from "@/components/agora/AgoraScene3D";

let lastCamera: { aspect: number; cam: THREE.PerspectiveCamera } | null = null;
/** The scene's camera for a band of this shape, as the scene itself aims it. */
function cameraFor(aspect: number): THREE.PerspectiveCamera {
  if (lastCamera?.aspect === aspect) return lastCamera.cam;
  const cam = new THREE.PerspectiveCamera(lensFor(aspect), aspect, 0.1, 300);
  cam.position.set(...VANTAGE.audience.pos);
  cam.lookAt(...VANTAGE.audience.look);
  cam.updateMatrixWorld();
  lastCamera = { aspect, cam };
  return cam;
}

type Seat = ReturnType<typeof generateSeats>[number];
let lastSeating: { count: number; taken: Seat[] } | null = null;
/** The seats `count` people take, in the order they sat down. */
function seating(count: number): Seat[] {
  if (lastSeating?.count === count) return lastSeating.taken;
  const seats = generateSeats(layoutFor(Math.max(1, count)));
  /* As the scene seats them: by turns, one side then the other. */
  const take = seatTaker(seats);
  const taken: Seat[] = [];
  for (let i = 0; i < count; i++) {
    const idx = take(i % 2 === 0 ? "pro" : "con");
    if (idx === undefined) break;
    taken.push(seats[idx]);
  }
  lastSeating = { count, taken };
  return taken;
}

/** Where in the band the head of the `nth` person to sit down is (0 the
    first), with `seated` people in: the band's pixels from its corner.
    Null when there is no such person. A chat line stands over its
    writer's head, so this says whether there is room for it. */
export function headInBand(seated: number, nth: number, bandW: number, bandH: number): { x: number; y: number } | null {
  const count = Math.max(0, Math.floor(seated));
  if (!(nth >= 0) || nth >= count || !(bandW > 0) || !(bandH > 0)) return null;
  const seat = seating(count)[nth];
  if (!seat) return null;
  const at = new THREE.Vector3(seat.x, seat.y + 1.72 * seat.scale, seat.z).project(cameraFor(bandW / bandH));
  return { x: ((at.x + 1) / 2) * bandW, y: ((1 - at.y) / 2) * bandH };
}
