/* The upright clip's frame (1080×1920, for TikTok, Reels and Shorts):
   where the amphitheater ends and where each speaker's tile sits. Pure
   arithmetic, so it can be tested without a browser; VerticalClip draws
   what this says.

   The rules are Jordan's (the room polish pass, 2026-12-13, and the
   approved mockup): one person fills the speakers' area, two sit side by
   side, four make a 2×2 and five to nine a grid three across. The tiles
   always fill the whole area: a row with fewer people in it has wider
   tiles, never an empty cell. Past nine, the ninth tile says how many
   more there are. Exactly three is not a grid: whoever has the floor
   gets one big tile, no taller than a third of the frame, the other two
   a small row above it, and the height that saves goes to the
   amphitheater. */

export const FRAME_W = 1080;
export const FRAME_H = 1920;

/** The amphitheater's share of the height when the speakers are a grid. */
export const BOWL_SHARE = 0.37;
/** Kept clear at the sides of the speakers' area: tall phones trim the
    sides of a 9:16 video. */
export const SIDE = 48;
/** Between tiles, above the first row and under the last. */
export const GAP = 12;
const FOOT = 16;
/** With three people: the big tile's height (a third of the frame), and
    the row of two above it. */
export const BIG_H = 640;
export const SMALL_H = 300;
/** The most tiles in a grid; the last becomes "+N" when there are more people. */
export const MOST_TILES = 9;

export interface Box { x: number; y: number; w: number; h: number }

/** How many tiles each row holds, top row first. */
export function rowsFor(count: number): number[] {
  const n = Math.max(0, Math.min(MOST_TILES, Math.floor(count)));
  if (n <= 0) return [];
  if (n === 3) return [2, 1]; // the small row, then the big tile
  const across = n === 1 ? 1 : n <= 4 ? 2 : 3;
  const rows = Math.ceil(n / across);
  /* As even as the count allows, the fuller rows on top. */
  const base = Math.floor(n / rows);
  const extra = n - base * rows;
  return Array.from({ length: rows }, (_, i) => base + (i < extra ? 1 : 0));
}

/** How many people sit in the top row: the places nobody is moved out of
    for having been quiet a moment (lib/clipVertical/order). */
export function topRow(count: number): number {
  if (count === 3) return 1; // the big tile
  return rowsFor(count)[0] ?? 0;
}

/** Where the amphitheater ends and the speakers begin, in the frame's pixels. */
export function bowlHeight(count: number): number {
  if (Math.floor(count) === 3) return FRAME_H - (GAP + SMALL_H + GAP + BIG_H + FOOT);
  return Math.round(FRAME_H * BOWL_SHARE);
}

export interface TilePlan {
  /** The amphitheater's box: the top of the frame. */
  bowl: Box;
  /** One box a tile, in the order people are placed (lib/clipVertical/order):
      with three people the first is the big tile. */
  tiles: Box[];
  /** The tile that says how many more there are, when there are more than nine. */
  more: { index: number; count: number } | null;
}

/** The frame for `count` people on stage. */
export function planTiles(count: number): TilePlan {
  const people = Math.max(0, Math.floor(count));
  const bowlH = bowlHeight(people);
  const bowl = { x: 0, y: 0, w: FRAME_W, h: bowlH };
  const shown = Math.min(people, MOST_TILES);
  const more = people > MOST_TILES ? { index: MOST_TILES - 1, count: people - (MOST_TILES - 1) } : null;
  const left = SIDE;
  const width = FRAME_W - SIDE * 2;
  const top = bowlH + GAP;
  const tiles: Box[] = [];
  if (shown === 3) {
    const half = (width - GAP) / 2;
    const bigY = top + SMALL_H + GAP;
    tiles.push({ x: left, y: bigY, w: width, h: BIG_H });
    tiles.push({ x: left, y: top, w: half, h: SMALL_H });
    tiles.push({ x: left + half + GAP, y: top, w: half, h: SMALL_H });
    return { bowl, tiles, more };
  }
  const rows = rowsFor(shown);
  const height = FRAME_H - FOOT - top;
  const rowH = rows.length ? (height - GAP * (rows.length - 1)) / rows.length : 0;
  rows.forEach((n, r) => {
    const w = (width - GAP * (n - 1)) / n;
    for (let c = 0; c < n; c++) tiles.push({ x: left + c * (w + GAP), y: top + r * (rowH + GAP), w, h: rowH });
  });
  return { bowl, tiles, more };
}

/* ── A face in its window ──
   A person is their profile picture in a circle (VerticalClip), and the
   words being said run across the frame's foot, over the bottom row of
   windows. A face is never under the words: a window they cross keeps
   its face in the part above them. Where that part is too short for a
   face of any size under a name (the bottom row of three), the window
   is laid out like a line of a call's list: a small face with the name
   beside it. */

/** The words' bottom edge, from the frame's foot, the size of their
    type and of a line of it (vertical-clip.css `.vc-caption`). */
export const WORDS = { foot: 180, type: 33, line: 1.22, lines: 2 } as const;
/** Where the words begin, from the frame's top, with a little air. */
export const WORDS_TOP = Math.floor(FRAME_H - WORDS.foot - WORDS.lines * WORDS.type * WORDS.line - 12);
/** A window with less room than this above the words is laid out as a line. */
export const LINE_UNDER = 210;

export interface FacePlan {
  /** The height of the window's part above the words: the face is centred in it. */
  room: number;
  /** The face's width, its ring included. */
  size: number;
  /** A small face with the name beside it. */
  line: boolean;
}

/** A face for each window. Windows of one width wear one size of face,
    so a row that the words cross does not have smaller people in it than
    the row above. */
export function planFaces(tiles: readonly Box[]): FacePlan[] {
  const room = tiles.map((b) => Math.max(0, Math.min(b.h, WORDS_TOP - b.y)));
  const fits = tiles.map((b, i) => Math.min(b.w * 0.46, room[i] * 0.56));
  return tiles.map((b, i) => {
    if (room[i] < LINE_UNDER) return { room: room[i], line: true, size: Math.round(Math.max(56, Math.min(112, room[i] - 34))) };
    let size = fits[i];
    tiles.forEach((o, k) => {
      if (room[k] >= LINE_UNDER && Math.abs(o.w - b.w) < 1) size = Math.min(size, fits[k]);
    });
    return { room: room[i], line: false, size: Math.round(size) };
  });
}
