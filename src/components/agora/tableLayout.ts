/* The roundtable's room, as numbers: where the people at the table sit,
   where the audience's gallery runs round them, and where the camera
   stands for each shot (tableCam decides which shot; TableScene3D draws
   it). The same units as the amphitheater: a seated figure is about 1.4
   tall and a chair a little over 1 wide.

   The table is for a small panel, two to eight people. They sit round
   the far side of it, the gap in the ring toward the wide shot's
   camera, so the opening picture has every face in it; the host has the
   middle seat. The audience is in a lit gallery that runs all the way
   round, a few steps up: whichever way a close-up looks, the people
   listening are behind the person talking, and the count of them is the
   room's real one.

   Pure: no scene. Angles are measured from the far side of the table
   (0 = straight across from the wide camera), positive to the right. */

export const TABLE = {
  radius: 1.9,
  /** The table top's upper face. */
  topY: 1.02,
  thick: 0.1,
  /** How far out the seats are, and the height of a cushion's top. */
  seatRadius: 2.7,
  seatY: 0.5,
  least: 2,
  most: 8,
} as const;

export const GALLERY = {
  /** The first row's distance from the table's middle. */
  inner: 9.6,
  rowStep: 1.25,
  /** Each row is this much higher than the one in front. */
  rise: 0.62,
  /** The first row's cushion top. */
  floorY: 0.6,
  /** Along a row, seat to seat. */
  pitch: 1.3,
  rows: 6,
} as const;

/** Can a room be a roundtable with this many people on stage? */
export function tableFits(onStage: number): boolean {
  return onStage >= TABLE.least && onStage <= TABLE.most;
}

export interface TableSeat {
  angle: number;
  x: number;
  z: number;
  /** The turn (about the upright axis) that faces a figure to the table's middle. */
  yaw: number;
}

const DEG = Math.PI / 180;

/** How far round to each side the seats spread, for `count` people: the
    far half of the table while they fit there (up to five, every one
    of them facing the wide camera), then round toward it, a chair's
    width and a bit between neighbours. */
function halfSpan(count: number): number {
  if (count <= 1) return 0;
  return Math.min(146, Math.max(90, (count - 1) * 20.86)) * DEG;
}

/** The seats for `count` people, left to right as the wide shot sees them. */
export function tableSeats(count: number): TableSeat[] {
  const n = Math.max(0, Math.min(TABLE.most, Math.floor(count)));
  const span = halfSpan(n);
  return Array.from({ length: n }, (_, i) => {
    const angle = n === 1 ? 0 : -span + (i * 2 * span) / (n - 1);
    const x = TABLE.seatRadius * Math.sin(angle);
    const z = -TABLE.seatRadius * Math.cos(angle);
    return { angle, x, z, yaw: Math.atan2(-x, -z) };
  });
}

/** Who sits where: the host in the middle seat, the others out to each
    side in the order given (the first to the host's left, the second to
    the right, and so on). At most eight: the rest have no seat. */
export function seatPeople<T extends { id: string }>(people: readonly T[], hostId: string | null): T[] {
  const seated = people.slice(0, TABLE.most);
  const host = seated.find((p) => p.id === hostId);
  if (!host) return seated;
  const others = seated.filter((p) => p !== host);
  const left: T[] = [];
  const right: T[] = [];
  /* An even table has no middle seat: the host takes the one just left
     of it, so the right side gets the first guest. */
  others.forEach((p, i) => ((seated.length % 2 === 0 ? i % 2 === 1 : i % 2 === 0) ? left.unshift(p) : right.push(p)));
  return [...left, host, ...right];
}

export interface GallerySeat {
  x: number;
  y: number;
  z: number;
  yaw: number;
  row: number;
  angle: number;
}

/** The gallery fills as a stand, not as a ring of dots: the sector
    straight across from the wide camera first, two rows of it, then
    outward and upward together, so that the sectors to either side
    have their front row before the middle has its third. Forty people
    are a stand behind the table with someone behind every seat at it;
    the sector behind the wide camera fills last. */
const SECTOR = 50 * DEG;

/** Every seat of the gallery, in the order they fill. */
export function gallerySeats(): GallerySeat[] {
  const seats: GallerySeat[] = [];
  for (let row = 0; row < GALLERY.rows; row++) {
    const r = GALLERY.inner + row * GALLERY.rowStep;
    const n = Math.floor((2 * Math.PI * r) / GALLERY.pitch);
    const step = (2 * Math.PI) / n;
    for (let k = 0; k < n; k++) {
      /* 0, +1, -1, +2, -2 … steps from straight across. */
      const side = k % 2 === 1 ? 1 : -1;
      const angle = k === 0 ? 0 : side * Math.ceil(k / 2) * step;
      const x = r * Math.sin(angle);
      const z = -r * Math.cos(angle);
      seats.push({ x, y: GALLERY.floorY + row * GALLERY.rise, z, yaw: Math.atan2(-x, -z), row, angle });
    }
  }
  const sector = (s: GallerySeat) => Math.floor(Math.abs(s.angle) / SECTOR);
  const turn = (s: GallerySeat) => s.row + 2 * sector(s);
  return seats
    .map((s, i) => ({ s, i }))
    .sort((a, b) => turn(a.s) - turn(b.s) || sector(b.s) - sector(a.s) || Math.abs(a.s.angle) - Math.abs(b.s.angle) || a.i - b.i)
    .map(({ s }) => s);
}

/** How many people the gallery seats; past this the count says the rest. */
export function galleryRoom(): number {
  let n = 0;
  for (let row = 0; row < GALLERY.rows; row++) n += Math.floor((2 * Math.PI * (GALLERY.inner + row * GALLERY.rowStep)) / GALLERY.pitch);
  return n;
}

export interface CameraShot {
  pos: [number, number, number];
  look: [number, number, number];
  /** Vertical field of view, degrees. */
  fov: number;
}

/** Everyone at the table, the gallery behind them. A narrow window gets
    a wider lens so the ends of the table stay in. */
export function wideShot(aspect: number): CameraShot {
  const pos: [number, number, number] = [0, 4.3, 8.1];
  /* Aimed past the table, so the gallery's back row is under the top
     of the picture and the nearest chairs are above its foot. */
  const look: [number, number, number] = [0, 1.75, -2.0];
  /* The table and its people are about 4.3 either side of the middle,
     some 9.5 from the lens. */
  const need = (2 * Math.atan(Math.tan(Math.atan(4.3 / 9.5)) / Math.max(0.4, aspect))) / DEG;
  return { pos, look, fov: Math.max(40, Math.min(78, need)) };
}

/** One person: the camera stands on the table, just past its middle
    from them, a little over head height. Nobody sits between it and
    them, they fill most of the picture, and what is behind them is the
    gallery. */
export function closeShot(seat: TableSeat): CameraShot {
  const ux = Math.sin(seat.angle);
  const uz = -Math.cos(seat.angle);
  const back = 1.0;
  return {
    pos: [-ux * back, 1.95, -uz * back],
    look: [seat.x, TABLE.seatY + 0.85, seat.z],
    fov: 33,
  };
}
