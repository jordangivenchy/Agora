"use client";

/* The Agora in real 3D — vanilla three.js blockout.
   Every piece of the scene is a named builder (buildTerraces, buildChairs,
   buildTrees, buildTorches, buildStage…) so each can be swapped for a real
   .glb model later without touching the others: replace the builder's
   placeholder geometry with a GLTFLoader load and keep its layout logic.

   World layout: bowl center at the origin, stage toward +z (the camera
   side), terraces rising away from it. Seat angles run 0..180° with
   world x = r·cos(a), z = −r·sin(a), so 90° is straight "north" away
   from the stage. Occupancy mirrors the old SVG logic: named spectators
   first, then viewer_count generic figures, seeded by room id. */

import { useEffect, useLayoutEffect, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  MIC_POS,
  PORTAL_Z,
  renderedCount,
  slotPosition,
  PATH_HALF_WIDTH,
  SLOT_MARK_R,
  slotMarks,
} from "./queueLayout";
import { GROUND, LANTERN_ANGLES, MIC_FOCUS, SCREEN, SKY, STAGE_LIGHT, STARS, STONE, RIM, RIM_ANGLES } from "./sceneTokens";
import { softwareWebGL } from "@/lib/stageQuality";
import { STAGE_SPOT, type CrowdProbe, type Spot } from "./crowdTalk";
import { isGuest } from "./roomPresence";
import { arrivalAt, arrivalLook, arrivals, easeMicFocus, micFocusWanted, walkFrame } from "./sceneMotion";

export interface SeatedPerson {
  id: string;
  username: string;
  avatarUrl: string | null;
}

export type AgoraView = "audience" | "speaker";

interface Props {
  roomId: string;
  audience: SeatedPerson[];
  /** How many are in the seats now: `audience`, and those listening
      without an account, who are drawn as figures with no face. */
  viewerCount: number;
  /** Filled in while the scene is up: answers where a person is drawn,
      for what is drawn over them (CrowdVoices: emoji, chat lines). */
  probe?: CrowdProbe;
  view: AgoraView;
  /** Egress compositor (software WebGL, no GPU): start at the quality
      floor — 1x buffer, no shadows, no MSAA — instead of discovering it
      through the adaptive step-down. */
  performanceMode?: boolean;
  /** Drawn once, and again only when who is in the seats changes: a
      picture of the amphitheater, for a page that is being filmed. The
      recorder has no graphics card, and drawing this scene over and over
      in software asked for thirteen of its processors where it may use
      four: the first vertical video (2026-12-14) was stopped fifteen
      seconds in, "CPU exhausted", before a frame of it was filmed.
      `data-drawn` goes on the scene's element once the picture is up. */
  asPicture?: boolean;
  /** Fires once the camera glide lands on a view's vantage — the page
      holds the DOM stage back until the speaker vantage has arrived. */
  onViewSettled?: (view: AgoraView) => void;
  /** Speaker queue, front first (mic holder excluded). Members leave their
      seats and stand in the center aisle, closest-to-mic = next. */
  queue?: SeatedPerson[];
  /** Whoever holds the mic — rendered standing on the medallion. */
  micHolder?: SeatedPerson | null;
  /** True while the mic holder is actually speaking (drives the mic glow). */
  micLive?: boolean;
  /** A flat layout's tiles are over the scene, or the room is minimized
      to the call card's small window: it is a backdrop now, and draws at
      a quarter of the rate — the bowl barely moves. */
  background?: boolean;
  /** The room shrinking into the call card's window or growing out of
      it: draw every frame, backdrop or not — the browser can drop the
      scene's picture while it rebuilds the screen's layers, and it must
      be back within a frame. */
  moving?: boolean;
}

/* ── Deterministic PRNG ── */
function hashString(s: string): number {
  let h = 1779033703;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ── Layout constants (world units ≈ meters) ── */
const ROWS = 8;
const INNER_R = 10;
export const ROW_STEP = 2.3;
const STEP_H = 0.55;
const BASE_H = 0.5;
const AISLE_HALF = 5; // degrees
const EDGE = 13; // degrees
const OUTER_R = INNER_R + ROWS * ROW_STEP;
const SEAT_ARC_SPACING = 1.45;
/* The room a chair wants front to back at rest — cushion, backrest,
   knees. One row of them fits a step; as chairs shrink, more rows fit
   on the same stone. */
export const SEAT_DEPTH = 1.25;
/* How small a chair may get against the front row's at rest: a fifth.
   With every step carrying as many rows as its chairs allow, that is
   the whole bowl packed — past it the rest stand on the rim and the
   ground outside, with the number written above the bowl. */
export const MIN_SEAT_SCALE = 0.2;
const CROWD_FIELD_MAX = 3000;
const CROWD_STEP_MS = 600;
/** As a picture (`asPicture`), the least time between two drawings. One
    takes a machine with no graphics card a second and a half, flat out;
    LiveKit stops a recorder that is flat out for about ten seconds, and
    starts counting afresh after five quiet ones. */
const PICTURE_GAP_MS = 8000;
/** How often a drawing under way is asked whether it is done. */
const PICTURE_CHECK_MS = 40;

const DEG = Math.PI / 180;

interface Seat3D {
  x: number;
  z: number;
  y: number;
  yaw: number;
  side: "pro" | "con";
  /** The terrace step, front to back. */
  row: number;
  /** Which row of chairs on that step, front to back. */
  sub: number;
  /** Chair size against the front row's at rest, as the bowl tightens. */
  scale: number;
  /** Degrees off the centre line — the order seats fill within a row. */
  center: number;
  /** Where on the row's arc, in radians, and the arc's radius. */
  angle: number;
  radius: number;
}

/* How the bowl is laid out for a crowd: one size of chair everywhere,
   the same number of rows on every step, one spacing along every arc.
   The whole bowl tightens together, so it is always one auditorium —
   never a tight back behind a loose front. */
export interface BowlLayout {
  /** Chair size against the front row's at rest. */
  scale: number;
  /** Rows of chairs on each step. */
  subRows: number;
  /** Room along the arc per chair, against the rest spacing. Never below
      `scale` — chairs never overlap — and above it while a new row is
      filling in. */
  spacing: number;
}
export const REST_LAYOUT: BowlLayout = { scale: 1, subRows: 1, spacing: 1 };

/** Rows of chairs of this size that fit front to back on one step. */
export function subRowsFor(scale: number): number {
  return Math.max(1, Math.floor(ROW_STEP / (SEAT_DEPTH * scale) + 1e-9));
}

/* The arcs of one step: a wedge each side of the tunnel margin, and on
   rows 2+ the strip between them. Rows 0–1 keep a wider margin so their
   innermost seats sit clear of the tunnel hood (roof edge at |x| =
   1.25). The center aisle no longer needs to be walkable — queue entry
   is teleport-based and the tunnel dives below grade just past the
   portal — so rows 2+ reclaim the gap as one continuous strip, placed
   interior-only so it can't collide with the seats already sitting on
   its endpoints. */
interface Arc {
  side: "pro" | "con" | "mid";
  from: number; // degrees
  to: number;
  interior: boolean;
}
function arcsOf(row: number): Arc[] {
  const margin = row < 2 ? AISLE_HALF + 7 : AISLE_HALF + 1.5;
  const arcs: Arc[] = [
    { side: "con", from: EDGE + 2, to: 90 - margin, interior: false },
    { side: "pro", from: 90 + margin, to: 180 - EDGE - 2, interior: false },
  ];
  if (row >= 2) arcs.push({ side: "mid", from: 90 - AISLE_HALF - 1.5, to: 90 + AISLE_HALF + 1.5, interior: true });
  return arcs;
}
/* How many chairs an arc holds and where they sit along it, as
   fractions of it — evenly, so every gap in a block is the same however
   many chairs it holds. Every other row on a step is staggered: its
   chairs sit at the midpoints of the row in front, brick-wise, so a new
   row slots into the gaps of the one before it rather than lining up
   behind. Every row on a step counts its chairs off the step's front
   row (`r` is that row's radius), so the pattern is exact; the rows
   behind, on longer arcs, just breathe a little more. */
function arcCount(arc: Arc, r: number, spacing: number, staggered: boolean): number {
  const n = Math.floor(((arc.to - arc.from) * DEG * r) / spacing);
  if (arc.interior) return Math.max(0, n - 1) + (staggered ? 1 : 0);
  return staggered ? Math.max(1, n - 1) : Math.max(1, n);
}
function arcStop(arc: Arc, count: number, i: number, staggered: boolean): number {
  if (staggered) return (i + 0.5) / count;
  if (arc.interior) return (i + 1) / (count + 1);
  return count === 1 ? 0.5 : i / (count - 1);
}
/* Rows share a step's depth evenly; one row sits at its middle. */
function subRadius(row: number, sub: number, subRows: number): number {
  return INNER_R + row * ROW_STEP + ((sub + 0.5) * ROW_STEP) / subRows;
}
/* A bare number is a chair size: as many rows as fit at that size,
   chairs touching as at rest. */
function asLayout(layout: BowlLayout | number): BowlLayout {
  return typeof layout === "number" ? { scale: layout, subRows: subRowsFor(layout), spacing: layout } : layout;
}

/** How many chairs a layout puts on the stone. */
export function seatCount(layout: BowlLayout | number): number {
  const L = asLayout(layout);
  const spacing = SEAT_ARC_SPACING * L.spacing;
  let total = 0;
  for (let row = 0; row < ROWS; row++) {
    const arcs = arcsOf(row);
    const rFront = subRadius(row, 0, L.subRows);
    for (let sub = 0; sub < L.subRows; sub++) {
      for (const arc of arcs) total += arcCount(arc, rFront, spacing, sub % 2 === 1);
    }
  }
  return total;
}

/* Every chair in a layout. */
export function generateSeats(layout: BowlLayout | number = REST_LAYOUT): Seat3D[] {
  const L = asLayout(layout);
  const seats: Seat3D[] = [];
  const spacing = SEAT_ARC_SPACING * L.spacing;
  for (let row = 0; row < ROWS; row++) {
    const y = BASE_H + row * STEP_H; // top surface of this terrace
    const arcs = arcsOf(row);
    const rFront = subRadius(row, 0, L.subRows);
    for (let sub = 0; sub < L.subRows; sub++) {
      const r = subRadius(row, sub, L.subRows);
      const staggered = sub % 2 === 1;
      for (const arc of arcs) {
        const count = arcCount(arc, rFront, spacing, staggered);
        for (let i = 0; i < count; i++) {
          const a = (arc.from + arcStop(arc, count, i, staggered) * (arc.to - arc.from)) * DEG;
          seats.push({
            x: r * Math.cos(a),
            z: -r * Math.sin(a),
            y,
            yaw: a - Math.PI / 2, // backrest faces radially outward
            side: arc.side === "mid" ? (a <= Math.PI / 2 ? "con" : "pro") : arc.side, // the strip matches its flanking halves
            row,
            sub,
            scale: L.scale,
            center: Math.abs(a / DEG - 90),
            angle: a,
            radius: r,
          });
        }
      }
    }
  }
  return seats;
}

/* The layout that seats this many: the bowl at rest up to its rest
   capacity, then whichever keeps the chairs largest — more rows on each
   step before smaller chairs. The chair size never jumps: as a crowd
   grows, chairs shrink until one more row fits each step; the bowl
   re-spaces into that row (chairs the same size, spread a little, the
   new row in the gaps of the one in front); the spread closes as more
   arrive; the chairs shrink again. Every arrival draws every row a hair
   closer. Down to a fifth — past that, the rest stand. The bowl's stone
   never changes; only how many sit on it. */
export function layoutFor(count: number): BowlLayout {
  if (count <= seatCount(REST_LAYOUT)) return REST_LAYOUT;
  let best: BowlLayout | null = null;
  let packed: BowlLayout = { scale: MIN_SEAT_SCALE, subRows: 1, spacing: MIN_SEAT_SCALE };
  for (let subRows = 1; ; subRows++) {
    const fit = Math.min(1, ROW_STEP / (subRows * SEAT_DEPTH));
    if (fit < MIN_SEAT_SCALE) break;
    const holds = (spacing: number) => seatCount({ scale: fit, subRows, spacing }) >= count;
    if (!holds(MIN_SEAT_SCALE)) {
      packed = { scale: MIN_SEAT_SCALE, subRows, spacing: MIN_SEAT_SCALE };
      continue;
    }
    /* The widest spacing at which these rows seat everyone. Seats along
       an arc are counted whole, so it is a step function — bisected. */
    let lo = MIN_SEAT_SCALE;
    let hi = subRows * 1.2; // that wide, the rows hold about the rest count — fewer than asked
    for (let i = 0; i < 26; i++) {
      const mid = (lo + hi) / 2;
      if (holds(mid)) lo = mid;
      else hi = mid;
    }
    const cand = { scale: Math.min(fit, lo), subRows, spacing: lo };
    if (!best || cand.scale > best.scale + 1e-6) best = cand; // ties go to fewer rows
  }
  return best ?? packed;
}

/* Front and centre first: the order seats fill in. Thirty people read as
   a full front rather than thirty sprinkled over two hundred and fifty
   chairs, and a viewer keeps their chair as others arrive behind them. */
export function fillOrder(seats: Seat3D[]): number[] {
  return seats
    .map((_, i) => i)
    .sort((a, b) => seats[a].row - seats[b].row || seats[a].center - seats[b].center || seats[a].sub - seats[b].sub || a - b);
}

/** Hands out the bowl's seats as people arrive: the next free seat on
    the side asked for, in the order seats fill (fillOrder), or on the
    other side once that one is full. The crowd is seated by turns, one
    side then the other, so the two halves fill together. Shared with
    whatever needs to know where the nth arrival sits without drawing
    the room (the upright clip's band, components/clips/bowlBand). */
export function seatTaker(seats: Seat3D[]): (side: "pro" | "con") => number | undefined {
  const bySide: Record<"pro" | "con", number[]> = { pro: [], con: [] };
  fillOrder(seats).forEach((i) => bySide[seats[i].side].push(i));
  const next = { pro: 0, con: 0 };
  return (side) => {
    const other = side === "pro" ? "con" : "pro";
    if (next[side] < bySide[side].length) return bySide[side][next[side]++];
    if (next[other] < bySide[other].length) return bySide[other][next[other]++];
    return undefined;
  };
}

export const AVATAR_COLORS = [
  0x8b5cf6, 0x4a9eff, 0xe17055, 0x00b894, 0xfd79a8,
  0xe2b96b, 0x00cec9, 0x9c84ef, 0x3ba3d0, 0xeb459e,
];

/* ── Scene builders — each is a future .glb swap point ── */

/* Annular sector shape in the x/y plane; rotateX(-90°) maps it to x/z with
   extrusion depth becoming world height. Shape +y → world −z. */
function sectorShape(r0: number, r1: number, a0: number, a1: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(r1 * Math.cos(a0), r1 * Math.sin(a0));
  shape.absarc(0, 0, r1, a0, a1, false);
  shape.lineTo(r0 * Math.cos(a1), r0 * Math.sin(a1));
  shape.absarc(0, 0, r0, a1, a0, true);
  shape.closePath();
  return shape;
}

/* ── The light of the wall's lanterns (sceneTokens RIM) ──
   One line of light along the top of the back wall, worked out in the
   shading of whatever it falls on, in place of a light for every
   lantern. For a spot in the bowl: the nearest point of that line is
   straight out from it and up; the light falls off with the distance to
   it, is strongest on what faces it, and close under the wall gathers
   into a pool beneath each lantern. The stone, the seats and the people
   in them wear it (`rimLit`); nothing else does. */
const WALL_TOP = BASE_H + ROWS * STEP_H + 0.8;
const RIM_R = OUTER_R + 0.45;
const rimGlow = { value: RIM.strength as number };
const glsl = (n: number) => (Number.isInteger(n) ? `${n}.0` : `${n}`);
const RIM_GLSL = /* glsl */ `
uniform float uRim;
varying vec3 vAgWorld;
vec3 agRim(vec3 p, vec3 nView) {
  float r = max(length(p.xz), 0.001);
  float theta = atan(-p.z, p.x);
  float from = ${glsl(RIM.from * DEG)};
  float span = smoothstep(from - 0.12, from + 0.04, theta) * smoothstep(from - 0.12, from + 0.04, 3.14159265 - theta);
  vec3 toLine = vec3(p.x / r * ${glsl(RIM_R)}, ${glsl(WALL_TOP + RIM.lift)}, p.z / r * ${glsl(RIM_R)}) - p;
  float d = max(length(toLine), 0.001);
  float fall = pow(clamp(1.0 - d / ${glsl(RIM.reach)}, 0.0, 1.0), 1.5);
  vec3 nWorld = normalize((vec4(nView, 0.0) * viewMatrix).xyz);
  float facing = ${glsl(RIM.wrap)} + ${glsl(1 - RIM.wrap)} * max(dot(nWorld, toLine / d), 0.0);
  float between = 0.5 - 0.5 * cos((theta - from) * ${glsl((2 * Math.PI) / (((RIM.to - RIM.from) / (RIM.count - 1)) * DEG))});
  float pool = 1.0 - ${glsl(RIM.bead)} * exp(-d / 3.5) * between;
  return vec3(${new THREE.Color(RIM.color).toArray().map(glsl).join(", ")}) * (uRim * span * fall * facing * pool);
}
`;
function rimLit<T extends THREE.Material>(mat: T): T {
  const before = mat.onBeforeCompile;
  const keyBefore = mat.customProgramCacheKey;
  mat.onBeforeCompile = (shader, renderer) => {
    before.call(mat, shader, renderer);
    shader.uniforms.uRim = rimGlow;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vAgWorld;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\n  vec4 agWorld = vec4(transformed, 1.0);\n  #ifdef USE_INSTANCING\n  agWorld = instanceMatrix * agWorld;\n  #endif\n  vAgWorld = (modelMatrix * agWorld).xyz;"
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${RIM_GLSL}`)
      .replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\n  reflectedLight.directDiffuse += diffuseColor.rgb * agRim(vAgWorld, normal);");
  };
  mat.customProgramCacheKey = () => `${keyBefore.call(mat)}|ag-rim`;
  return mat;
}

/* The lanterns themselves: the stage's fixture (post, flame and the soft
   halo round a flame at night), larger, since they are seen from across
   the whole bowl, and with the flame standing open on its dish and not
   under a cap: the audience looks down on these, and a cap hid the
   flame from above. Four draws for all of them. */
function buildRimLanterns(scene: THREE.Scene) {
  const k = RIM.size;
  const n = RIM_ANGLES.length;
  const postMat = new THREE.MeshStandardMaterial({ color: STONE.lanternPost, roughness: 1 });
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.09 * k, 0.52 * k, 0.09 * k), postMat, n);
  const caps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2 * k, 0.06 * k, 0.2 * k), postMat, n);
  const flames = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.12 * k, 0.15 * k, 0.12 * k),
    new THREE.MeshBasicMaterial({ color: STONE.lanternFlame }),
    n
  );
  const dummy = new THREE.Object3D();
  const halos = new Float32Array(n * 3);
  RIM_ANGLES.forEach((deg, i) => {
    const x = RIM_R * Math.cos(deg * DEG);
    const z = -RIM_R * Math.sin(deg * DEG);
    const put = (mesh: THREE.InstancedMesh, y: number) => {
      dummy.position.set(x, WALL_TOP + y * k, z);
      dummy.rotation.set(0, -deg * DEG, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    };
    put(posts, 0.26);
    put(caps, 0.55);
    put(flames, 0.655);
    halos.set([x, WALL_TOP + 0.66 * k, z], i * 3);
  });
  scene.add(posts, caps, flames);
  const cnv = document.createElement("canvas");
  cnv.width = cnv.height = 128;
  const hc = cnv.getContext("2d");
  if (!hc) return;
  const g = hc.createRadialGradient(64, 64, 2, 64, 64, 64);
  g.addColorStop(0, "rgba(255, 196, 128, 0.9)");
  g.addColorStop(0.22, "rgba(255, 170, 96, 0.34)");
  g.addColorStop(0.55, "rgba(255, 160, 88, 0.08)");
  g.addColorStop(1, "rgba(255, 160, 88, 0)");
  hc.fillStyle = g;
  hc.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cnv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(halos, 3));
  scene.add(
    new THREE.Points(
      geo,
      new THREE.PointsMaterial({ map: tex, size: RIM.halo, sizeAttenuation: true, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
    )
  );
}

function buildTerraces(scene: THREE.Scene) {
  const stoneA = rimLit(new THREE.MeshStandardMaterial({ color: 0x6b6156, flatShading: true }));
  const stoneB = rimLit(new THREE.MeshStandardMaterial({ color: 0x5e554b, flatShading: true }));
  /* One mesh for each of the two stones, not one for every stretch of
     every row: twenty-two draws become two. */
  const laid: [THREE.BufferGeometry[], THREE.BufferGeometry[]] = [[], []];
  for (let i = 0; i < ROWS; i++) {
    const r0 = INNER_R + i * ROW_STEP;
    const height = BASE_H + i * STEP_H;
    const halves = [
      [(EDGE) * DEG, (90 - AISLE_HALF) * DEG],
      [(90 + AISLE_HALF) * DEG, (180 - EDGE) * DEG],
    ];
    /* Rows 2+ close the old aisle gap — a floor under the reclaimed center
       seats. Rows 0–1 stay open for the tunnel portal and trench mouth. */
    if (i >= 2) {
      halves.push([(90 - AISLE_HALF) * DEG, (90 + AISLE_HALF) * DEG]);
    }
    for (const [a0, a1] of halves) {
      const geo = new THREE.ExtrudeGeometry(sectorShape(r0, r0 + ROW_STEP, a0, a1), {
        depth: height,
        bevelEnabled: false,
      });
      geo.rotateX(-Math.PI / 2);
      laid[i % 2].push(geo);
    }
  }
  laid.forEach((pieces, k) => {
    const geo = mergeGeometries(pieces);
    pieces.forEach((g) => g.dispose());
    if (!geo) return;
    const mesh = new THREE.Mesh(geo, k === 0 ? stoneA : stoneB);
    mesh.receiveShadow = true;
    scene.add(mesh);
  });
  // Outer boundary wall
  const wallGeo = new THREE.ExtrudeGeometry(
    sectorShape(OUTER_R, OUTER_R + 0.9, (EDGE - 3) * DEG, (183 - EDGE) * DEG),
    { depth: BASE_H + ROWS * STEP_H + 0.8, bevelEnabled: false }
  );
  wallGeo.rotateX(-Math.PI / 2);
  const wall = new THREE.Mesh(wallGeo, rimLit(new THREE.MeshStandardMaterial({ color: 0x4a423a, flatShading: true })));
  wall.receiveShadow = true;
  scene.add(wall);
}

/* The old center-aisle staircase (and its portal landing) is gone entirely:
   queue entry teleports, the hooded tunnel reads as built architecture on
   its own, and anything half-sunk at the mouth just clipped the floor.
   Circulation moved to the bowl's SIDES instead: a staircase climbs each
   edge of the seating, alongside the terraces. */
function buildSideStairs(scene: THREE.Scene) {
  /* Same stones as the terrace floors, alternating by row, so the stairs
     read as part of the bowl's masonry rather than a separate build. */
  const stoneA = rimLit(new THREE.MeshStandardMaterial({ color: 0x6b6156, flatShading: true }));
  const stoneB = rimLit(new THREE.MeshStandardMaterial({ color: 0x5e554b, flatShading: true }));
  const stepsPerRow = 3;
  const stepDepth = ROW_STEP / stepsPerRow;
  const WIDTH = 1.5; // the flight
  /* Breathing room between the outermost seats and the stair. The front
     rows' end chairs already reach a little past the terraces' ends, so
     a stair hard against them would cut into those chairs. */
  const GAP = 0.55;
  /* How far a stone runs on under its neighbour — into the terrace's
     end, under the stair, under the next row up — so no seam can open
     into a crack of night. Every overlap hides inside taller stone or
     lies flush with stone of the same colour. */
  const TUCK = 0.03;
  /* Both flights are drawn as two stones' worth of mesh, not one mesh a
     piece (there are thirty-two pieces): from the audience's side of the
     floor the near ends of both flights are in the picture, and each
     piece was a draw of its own. */
  const laidA: THREE.BufferGeometry[] = [];
  const laidB: THREE.BufferGeometry[] = [];
  for (const side of [1, -1]) {
    /* A flight is laid along its edge line — the radial the terraces end
       on — so it runs straight: one direction for every step, its inner
       side parallel to the terraces' ends, its outer side one line.
       Between the two, the breathing room is floor, not a gap: each
       terrace carries on at its own level to the foot of the stair. */
    const edge = (side === 1 ? EDGE : 180 - EDGE) * DEG;
    /* A stone of this profile — along the edge line, and up — laid from
       v0 to v1 away from the terraces. Local z points to smaller angles,
       so the far flight is laid the other way. */
    const lay = (profile: THREE.Shape, v0: number, v1: number, stone: THREE.Material) => {
      const geo = new THREE.ExtrudeGeometry(profile, { depth: v1 - v0, bevelEnabled: false });
      geo.translate(0, 0, side === 1 ? v0 : -v1);
      geo.rotateY(edge); // local x runs up the edge line, out from the orchestra
      (stone === stoneA ? laidA : laidB).push(geo);
    };
    for (let row = 0; row < ROWS; row++) {
      const u0 = INNER_R + row * ROW_STEP;
      const u1 = u0 + ROW_STEP + (row < ROWS - 1 ? TUCK : 0);
      const level = BASE_H + row * STEP_H;
      const stone = row % 2 === 0 ? stoneA : stoneB;
      // The terrace, carried on to the stair.
      const floor = new THREE.Shape();
      floor.moveTo(u0, 0);
      floor.lineTo(u0, level);
      floor.lineTo(u1, level);
      floor.lineTo(u1, 0);
      floor.closePath();
      lay(floor, -TUCK, GAP + TUCK, stone);
      // The row's three steps, as one stone.
      const stair = new THREE.Shape();
      stair.moveTo(u0, 0);
      for (let k = 0; k < stepsPerRow; k++) {
        const h = level + k * (STEP_H / stepsPerRow);
        stair.lineTo(u0 + k * stepDepth, h);
        stair.lineTo(k === stepsPerRow - 1 ? u1 : u0 + (k + 1) * stepDepth, h);
      }
      stair.lineTo(u1, 0);
      stair.closePath();
      lay(stair, GAP, GAP + WIDTH, stone);
    }
  }
  for (const [laid, stone] of [[laidA, stoneA], [laidB, stoneB]] as const) {
    const geo = mergeGeometries(laid);
    laid.forEach((g) => g.dispose());
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, stone);
    mesh.receiveShadow = true;
    scene.add(mesh);
  }
}

/* The way to the mic on the marble's three maps (colour, relief,
   polish). `c` is the canvas's centre, which is the mic spot; the
   tablet's rim is `c` pixels out, and "up" on the canvas is the aisle
   (the cap is laid so its top edge faces the seats). `R` is where the
   slabs end, just inside the rim.

   Its own random walk, so nothing else that draws from the marble's
   sequence (the slabs, and the tufts and rocks placed after them) moves. */
function drawMicWay(ctx: CanvasRenderingContext2D, c: number, R: number, map: "albedo" | "bump" | "rough") {
  const unit = c / STONE.radius; // pixels to a world unit
  const k = c / 1024; // the maps are drawn at two sizes; strokes scale with them
  const half = PATH_HALF_WIDTH * unit;
  const ring = STONE.micRing * R;
  const wear = mulberry32(hashString("agora-mic-way"));
  const marks = slotMarks(STONE.radius * STONE.slabShare).filter((m) => m.onTablet);
  /* The bronze band's width on a 2048 map: about a quarter of a world
     unit, which is what it takes to still read as a ring from the back
     rows. */
  const RING_BAND = 34;
  /* And of a slot mark's ring. */
  const MARK_BAND = 14;
  /* The path's band, soft at both sides: `mid` at the centre line,
     nothing at the edges. From the ring out to the rim. */
  const band = (mid: string, clear: string, spread = 1.3) => {
    const g = ctx.createLinearGradient(c - half * spread, 0, c + half * spread, 0);
    g.addColorStop(0, clear);
    g.addColorStop(0.3, mid);
    g.addColorStop(0.7, mid);
    g.addColorStop(1, clear);
    ctx.fillStyle = g;
    ctx.fillRect(c - half * spread, 0, half * spread * 2, c - ring);
  };
  const circle = (y: number, r: number) => {
    ctx.beginPath();
    ctx.arc(c, y, r, 0, Math.PI * 2);
  };
  ctx.save();

  if (map === "albedo") {
    /* Worn stone is a shade darker and warmer than the floor beside it:
       feet polish it and carry dust into it. A soft band first, then
       footfalls of uneven weight, so its edge wanders the way a real
       desire line does and never reads as a painted strip. Kept light:
       at twice this weight it read as a scorch mark under the lamps. */
    ctx.globalCompositeOperation = "multiply";
    band("rgb(228, 218, 201)", "rgb(255, 255, 255)");
    for (let y = c - ring; y > 0; y -= 22 * k) {
      const x = c + (wear() - 0.5) * half * 1.5;
      const r = (46 + wear() * 52) * k;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      /* Each one barely there: three or four overlap at any point. */
      const shade = 238 + Math.floor(wear() * 12);
      g.addColorStop(0, `rgb(${shade}, ${shade - 3}, ${shade - 9})`);
      g.addColorStop(1, "rgb(255, 255, 255)");
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    /* A place to stand at each spot in line: a small bronze ring let
       into the path, the mic ring's own metal at a quarter of its size,
       so the marks and the ring read as one piece of work. */
    ctx.globalCompositeOperation = "source-over";
    for (const m of marks) {
      const y = c - m.fromMic * unit;
      const r = SLOT_MARK_R * unit - MARK_BAND * k * 0.5;
      circle(y, r);
      ctx.lineWidth = MARK_BAND * k;
      ctx.strokeStyle = "rgb(70, 54, 33)";
      ctx.stroke();
      circle(y, r - (MARK_BAND / 2 - 3) * k);
      ctx.lineWidth = 2 * k;
      ctx.strokeStyle = "rgba(255, 224, 168, 0.42)";
      ctx.stroke();
    }
    /* A few long scuffs, paler, running the way people walk. */
    for (let n = 0; n < 26; n++) {
      const x = c + (wear() - 0.5) * half * 1.6;
      const y0 = wear() * (c - ring - 140 * k);
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.bezierCurveTo(
        x + (wear() - 0.5) * 16 * k, y0 + 40 * k,
        x + (wear() - 0.5) * 16 * k, y0 + 90 * k,
        x + (wear() - 0.5) * 22 * k, y0 + (110 + wear() * 60) * k
      );
      ctx.lineWidth = (1 + wear() * 1.6) * k;
      ctx.strokeStyle = `rgba(244, 238, 226, ${0.05 + wear() * 0.06})`;
      ctx.stroke();
    }
    /* The mic spot: a band of dark bronze let into the floor where the
       innermost joint ran, with a line of light on its inner lip. The
       path stops at it; the spot inside stays clean marble. */
    circle(c, ring);
    ctx.lineWidth = RING_BAND * k;
    ctx.strokeStyle = "rgb(70, 54, 33)";
    ctx.stroke();
    for (const edge of [-RING_BAND / 2, RING_BAND / 2]) {
      circle(c, ring + edge * k);
      ctx.lineWidth = 3 * k;
      ctx.strokeStyle = "rgba(24, 19, 12, 0.85)";
      ctx.stroke();
    }
    circle(c, ring - (RING_BAND / 2 - 6) * k);
    ctx.lineWidth = 2.4 * k;
    ctx.strokeStyle = "rgba(255, 224, 168, 0.5)";
    ctx.stroke();
  } else if (map === "bump") {
    /* Worn a little hollow; the marks and the ring sit in fine grooves. */
    band("rgba(0, 0, 0, 0.07)", "rgba(0, 0, 0, 0)");
    for (const m of marks) {
      circle(c - m.fromMic * unit, SLOT_MARK_R * unit - MARK_BAND * k * 0.5);
      ctx.lineWidth = MARK_BAND * k;
      ctx.strokeStyle = "#3a3a3a";
      ctx.stroke();
    }
    for (const edge of [-RING_BAND / 2, RING_BAND / 2]) {
      circle(c, ring + edge * k);
      ctx.lineWidth = 2.6 * k;
      ctx.strokeStyle = "#2a2a2a";
      ctx.stroke();
    }
  } else {
    /* Polished by feet: smoother than the floor beside it, so the
       lanterns lay a longer sheen down the path. The bronze is smoother
       still. */
    band("rgba(52, 52, 52, 0.42)", "rgba(52, 52, 52, 0)");
    circle(c, ring);
    ctx.lineWidth = RING_BAND * k;
    ctx.strokeStyle = "#565656";
    ctx.stroke();
    for (const m of marks) {
      circle(c - m.fromMic * unit, SLOT_MARK_R * unit - MARK_BAND * k * 0.5);
      ctx.lineWidth = MARK_BAND * k;
      ctx.strokeStyle = "#565656";
      ctx.stroke();
    }
  }
  ctx.restore();
}

/* Marble Agora: the discussion floor as one flat tablet of pale marble.

   The photoreal weight is carried by two textures baked here at build
   time from one seeded slab layout:

   - The ALBEDO holds everything a camera would see in the reference:
     concentric rings of individually-toned trapezoidal slabs, joint
     lines, veining, speckle grain — and then the light itself, a warm
     center bloom multiplied over a rim vignette. Baking the light into
     the stone is the trick: that soft lit-from-within look is bounced
     light, and no count of real-time point lights produces it.
   - The BUMP map redraws the same joints and grain as height, so the
     slabs catch the real lanterns at grazing angles.

   The same albedo feeds the material's emissive channel at low
   intensity (STONE.emissive), which is what keeps the tablet reading
   under a night sky — fake GI, tunable with one number.

   Geometry stays almost nothing: a stepped pair of cylinders and a
   textured cap. The old medallion stack is gone and MIC_POS.y came down
   to the flat top with it. Queue members still stand at slot y = 0
   (tested math, untouched); the 0.17 surface under a distant figure is
   the acceptable cost of a floor that looks like the reference. */
function buildClassicStone(scene: THREE.Scene): THREE.PointLight[] {
  const cx = 0;
  const cz = -1.6;
  const rng = mulberry32(hashString("agora-marble"));

  /* ── One slab layout, drawn twice ─────────────────────────────── */
  const S = 2048;
  type Slab = { a0: number; a1: number; r0: number; r1: number; tone: number };
  const slabs: Slab[] = [];
  const ringEdges = [0.0, 0.13, 0.3, 0.47, 0.64, 0.815, 1.0];
  const ringCounts = [8, 10, 14, 18, 24, 30];
  for (let ring = 0; ring < ringCounts.length; ring++) {
    const n = ringCounts[ring];
    const stagger = ring * 0.35 + rng() * 0.4;
    /* Irregular widths: walk the circle handing each slab 0.72–1.28 of
       the even share, then scale the walk to close exactly. Hand-cut
       stone is never metronomic, and the reference's rings visibly
       aren't — even division is one of the tells of a cheap render. */
    const shares: number[] = [];
    let total = 0;
    for (let k = 0; k < n; k++) {
      const w = 0.72 + rng() * 0.56;
      shares.push(w);
      total += w;
    }
    let acc = stagger * ((Math.PI * 2) / n);
    for (let k = 0; k < n; k++) {
      const w = (shares[k] / total) * Math.PI * 2;
      slabs.push({
        a0: acc,
        a1: acc + w,
        r0: ringEdges[ring],
        r1: ringEdges[ring + 1],
        tone: (rng() - 0.5) * 16, // per-slab lightness jitter, ±8
      });
      acc += w;
    }
  }

  const slabPath = (ctx: CanvasRenderingContext2D, s: Slab, R: number, c: number) => {
    ctx.beginPath();
    ctx.arc(c, c, Math.max(s.r1 * R, 1), s.a0, s.a1);
    if (s.r0 > 0.001) ctx.arc(c, c, s.r0 * R, s.a1, s.a0, true);
    else ctx.lineTo(c, c);
    ctx.closePath();
  };

  const albedo = document.createElement("canvas");
  albedo.width = albedo.height = S;
  {
    const ctx = albedo.getContext("2d")!;
    const c = S / 2;
    const R = c * 0.985;
    ctx.fillStyle = "#151310";
    ctx.fillRect(0, 0, S, S);

    for (const s of slabs) {
      // Marble body: pale warm gray, per-slab tone, faint internal drift.
      const l = 63 + s.tone;
      slabPath(ctx, s, R, c);
      const mid = (s.a0 + s.a1) / 2;
      const mr = ((s.r0 + s.r1) / 2) * R;
      const gx = c + mr * Math.cos(mid);
      const gy = c + mr * Math.sin(mid);
      const g = ctx.createLinearGradient(
        gx - 90, gy - 90, gx + 90, gy + 90
      );
      g.addColorStop(0, `hsl(42, 11%, ${l + 2.5}%)`);
      g.addColorStop(1, `hsl(40, 9%, ${l - 2.5}%)`);
      ctx.fillStyle = g;
      ctx.fill();

      // Veining, clipped to the slab: a few soft strokes both lighter
      // and darker than the body, like real calcite drift.
      ctx.save();
      slabPath(ctx, s, R, c);
      ctx.clip();
      const veins = 2 + Math.floor(rng() * 3);
      for (let v = 0; v < veins; v++) {
        const vx = gx + (rng() - 0.5) * 180;
        const vy = gy + (rng() - 0.5) * 180;
        ctx.beginPath();
        ctx.moveTo(vx, vy);
        ctx.bezierCurveTo(
          vx + (rng() - 0.5) * 220, vy + (rng() - 0.5) * 220,
          vx + (rng() - 0.5) * 220, vy + (rng() - 0.5) * 220,
          vx + (rng() - 0.5) * 320, vy + (rng() - 0.5) * 320
        );
        ctx.lineWidth = 1 + rng() * 2.2;
        ctx.strokeStyle = rng() > 0.45
          ? `rgba(240, 236, 226, ${0.05 + rng() * 0.07})`
          : `rgba(88, 80, 66, ${0.05 + rng() * 0.06})`;
        ctx.stroke();
      }
      // Weathering: one or two soft tonal blotches per slab — the
      // per-slab staining that makes the reference read as real stone
      // rather than a fill colour.
      ctx.save();
      slabPath(ctx, s, R, c);
      ctx.clip();
      const blotches = 1 + Math.floor(rng() * 2);
      for (let b = 0; b < blotches; b++) {
        const bx = gx + (rng() - 0.5) * 160;
        const by = gy + (rng() - 0.5) * 160;
        const br = 30 + rng() * 90;
        const bg = ctx.createRadialGradient(bx, by, 0, bx, by, br);
        const dark = rng() > 0.35;
        const alpha = 0.04 + rng() * 0.08;
        bg.addColorStop(0, dark ? `rgba(74, 66, 52, ${alpha})` : `rgba(246, 240, 228, ${alpha})`);
        bg.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = bg;
        ctx.fillRect(bx - br, by - br, br * 2, br * 2);
      }
      ctx.restore();
      ctx.restore();
    }

    // Joints, drawn after every body so they stay continuous.
    for (const s of slabs) {
      slabPath(ctx, s, R, c);
      ctx.lineWidth = 9;
      ctx.strokeStyle = "rgba(30, 27, 21, 0.18)"; // soft shoulder
      ctx.stroke();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = "rgba(32, 28, 22, 0.9)"; // the joint itself
      ctx.stroke();
      // Chamfer catch-light along each slab's edge — stone edges are
      // never razor-cut, and the bright line is what sells the bevel.
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = "rgba(255, 249, 238, 0.09)";
      ctx.stroke();
    }

    // Grain: one-time speckle pass over the whole tablet.
    for (let n = 0; n < 7000; n++) {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * R;
      ctx.fillStyle = rng() > 0.5
        ? `rgba(250, 246, 236, ${0.02 + rng() * 0.03})`
        : `rgba(52, 47, 38, ${0.02 + rng() * 0.03})`;
      ctx.fillRect(c + r * Math.cos(a), c + r * Math.sin(a), 2, 2);
    }

    // ── The way to the mic, worn into the marble (queueLayout has the
    //    plan): a path up the aisle side of the tablet, a round mark at
    //    each place in line, and a ring inlaid around the mic spot where
    //    it ends. Drawn before the light, so the light falls on it like
    //    on the rest of the floor.
    drawMicWay(ctx, c, R, "albedo");

    // ── The baked light. Vignette first (multiply), then the warm
    //    center bloom (screen), then a whisper of edge light at the rim.
    ctx.globalCompositeOperation = "multiply";
    const vig = ctx.createRadialGradient(c, c, R * 0.1, c, c, R);
    /* Gentler than the first cut: the reference's rim is still clearly
       pale marble — crushing the edge to near-black is what made the
       whole tablet read as brown mush from the low camera. */
    vig.addColorStop(0, "rgb(255, 255, 255)");
    vig.addColorStop(0.62, "rgb(212, 206, 194)");
    vig.addColorStop(1, "rgb(148, 141, 127)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, S, S);

    ctx.globalCompositeOperation = "screen";
    /* The bloom is the hero. Tight, hot, decisively warm — in the
       reference it approaches white at dead center. */
    const warm = ctx.createRadialGradient(c, c, 0, c, c, R * 0.55);
    warm.addColorStop(0, "rgba(255, 226, 178, 0.85)");
    warm.addColorStop(0.28, "rgba(255, 196, 128, 0.34)");
    warm.addColorStop(1, "rgba(255, 178, 106, 0)");
    ctx.fillStyle = warm;
    ctx.fillRect(0, 0, S, S);

    ctx.beginPath();
    ctx.arc(c, c, R - 5, 0, Math.PI * 2);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(255, 214, 164, 0.22)";
    ctx.stroke();
    ctx.globalCompositeOperation = "source-over";
  }

  const bump = document.createElement("canvas");
  bump.width = bump.height = 1024;
  {
    const ctx = bump.getContext("2d")!;
    const c = 512;
    const R = c * 0.985;
    ctx.fillStyle = "#808080";
    ctx.fillRect(0, 0, 1024, 1024);
    for (const s of slabs) {
      slabPath(ctx, s, R, c);
      ctx.fillStyle = `hsl(0, 0%, ${50 + s.tone * 0.5}%)`;
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = "#2f2f2f"; // grooves read as depth
      ctx.stroke();
    }
    for (let n = 0; n < 3500; n++) {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * R;
      ctx.fillStyle = rng() > 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.05)";
      ctx.fillRect(c + r * Math.cos(a), c + r * Math.sin(a), 2, 2);
    }
    drawMicWay(ctx, c, R, "bump");
  }

  /* Roughness: slabs polished-ish (mid-dark), joints rough (bright), a
     little per-slab drift. This is what lets the lanterns lay sheen
     streaks across the marble at grazing angles — the reference's floor
     is clearly reflective, and a flat roughness never was. */
  const rough = document.createElement("canvas");
  rough.width = rough.height = 1024;
  {
    const ctx = rough.getContext("2d")!;
    const c = 512;
    const R = c * 0.985;
    ctx.fillStyle = "#e6e6e6";
    ctx.fillRect(0, 0, 1024, 1024);
    for (const s of slabs) {
      slabPath(ctx, s, R, c);
      ctx.fillStyle = `hsl(0, 0%, ${44 + s.tone * 0.9 + rng() * 6}%)`;
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#dadada"; // joints scatter light
      ctx.stroke();
    }
    drawMicWay(ctx, c, R, "rough");
  }

  const albedoTex = new THREE.CanvasTexture(albedo);
  albedoTex.colorSpace = THREE.SRGBColorSpace;
  albedoTex.anisotropy = 16; // grazing angles are this floor's whole life
  const bumpTex = new THREE.CanvasTexture(bump);
  bumpTex.anisotropy = 8;
  const roughTex = new THREE.CanvasTexture(rough);
  roughTex.anisotropy = 8;

  /* ── Geometry: step ring, tablet body, textured cap ────────────── */
  const step = new THREE.Mesh(
    new THREE.CylinderGeometry(STONE.stepRadius, STONE.stepRadius, STONE.stepRise, 96),
    new THREE.MeshStandardMaterial({ color: STONE.stepColor, roughness: 0.9 })
  );
  step.position.set(cx, STONE.stepRise / 2, cz);
  step.receiveShadow = true;
  scene.add(step);

  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(STONE.radius, STONE.radius, STONE.topY, 96, 1, true),
    new THREE.MeshStandardMaterial({ color: STONE.sideColor, roughness: 0.9 })
  );
  body.position.set(cx, STONE.topY / 2, cz);
  scene.add(body);

  const cap = new THREE.Mesh(
    new THREE.CircleGeometry(STONE.radius, 96),
    new THREE.MeshStandardMaterial({
      map: albedoTex,
      bumpMap: bumpTex,
      bumpScale: 0.014,
      roughness: 1, // the map carries the real values
      roughnessMap: roughTex,
      emissive: 0xffffff,
      emissiveMap: albedoTex,
      emissiveIntensity: STONE.emissive,
    })
  );
  cap.rotation.x = -Math.PI / 2;
  cap.position.set(cx, STONE.topY + 0.002, cz);
  cap.receiveShadow = true;
  scene.add(cap);

  /* ── Lanterns: the full ring, as the reference draws it — small
     fixtures every ~36° with the arc over the queue corridor left
     dark so the processional path stays legible. ── */
  const lights: THREE.PointLight[] = [];
  /* A complete, perfectly uniform ring — see LANTERN_ANGLES in
     sceneTokens (generated and unit-tested; hand-tuned lists drifted
     off-axis twice and read as unevenly placed lights). */
  const lanternAngles = LANTERN_ANGLES;
  const postGeo = new THREE.BoxGeometry(0.09, 0.52, 0.09);
  const capGeo = new THREE.BoxGeometry(0.2, 0.06, 0.2);
  const flameGeo = new THREE.BoxGeometry(0.12, 0.15, 0.12);
  const postMat = new THREE.MeshStandardMaterial({ color: STONE.lanternPost, roughness: 1 });
  const flameMat = new THREE.MeshBasicMaterial({ color: STONE.lanternFlame });
  /* The halo around a lantern at night is atmosphere scattering — the
     reference has it on every flame, and its absence is one more tell.
     One shared additive sprite texture, one sprite per lantern. */
  const haloTex = (() => {
    const cnv = document.createElement("canvas");
    cnv.width = cnv.height = 128;
    const hc = cnv.getContext("2d")!;
    const g = hc.createRadialGradient(64, 64, 2, 64, 64, 64);
    g.addColorStop(0, "rgba(255, 205, 140, 0.85)");
    g.addColorStop(0.25, "rgba(255, 180, 110, 0.28)");
    g.addColorStop(1, "rgba(255, 170, 100, 0)");
    hc.fillStyle = g;
    hc.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(cnv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const haloMat = new THREE.SpriteMaterial({
    map: haloTex,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
  for (const deg of lanternAngles) {
    const a = deg * DEG;
    const r = STONE.stepRadius + 0.75;
    const x = cx + r * Math.cos(a);
    const z = cz + r * Math.sin(a);
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(x, 0.26, z);
    scene.add(post);
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(x, 0.53, z);
    scene.add(flame);
    const capMesh = new THREE.Mesh(capGeo, postMat);
    capMesh.position.set(x, 0.63, z);
    scene.add(capMesh);
    const halo = new THREE.Sprite(haloMat);
    halo.scale.setScalar(1.5);
    halo.position.set(x, 0.53, z);
    scene.add(halo);
    /* Eight smaller lights instead of six: each dimmer and shorter-reach
       so the ring reads as beads of warmth, not a floodlit perimeter. */
    const light = new THREE.PointLight(STONE.lanternLight, 4.2, 6, 2);
    light.position.set(x, 0.75, z);
    light.userData = { base: 4.2, flick: 0.4 };
    scene.add(light);
    lights.push(light);
  }

  /* ── Fringe: grass tufts and scattered rocks, one draw each ────── */
  /* Only where there is ground. The ring runs all the way round the
     tablet, but in front of it the orchestra's stone floor covers the
     grass (buildOrchestra) — a tuft there grew up through the stone and a
     rock sank into it. Those spots are skipped. Each skipped one still
     makes all its random draws, so every other tuft and rock keeps the
     place it always had. */
  {
    const tuftGeo = new THREE.ConeGeometry(0.07, 0.26, 5);
    const tufts = new THREE.InstancedMesh(
      tuftGeo,
      new THREE.MeshStandardMaterial({ color: STONE.grass, roughness: 1, flatShading: true }),
      130
    );
    const dummy = new THREE.Object3D();
    let n = 0;
    let grown = 0;
    while (n < 130) {
      const a = rng() * Math.PI * 2;
      const r = STONE.stepRadius + 0.2 + rng() * 1.8;
      const x = cx + r * Math.cos(a);
      const z = cz + r * Math.sin(a);
      if (Math.abs(x) < 1.0 && z < -3.2) continue; // the queue corridor
      n++;
      dummy.position.set(x, 0.1, z);
      dummy.rotation.set((rng() - 0.5) * 0.35, rng() * Math.PI, (rng() - 0.5) * 0.35);
      dummy.scale.setScalar(0.7 + rng() * 0.8);
      if (onOrchestraFloor(x, z, FRINGE_CLEARANCE)) continue;
      dummy.updateMatrix();
      tufts.setMatrixAt(grown++, dummy.matrix);
    }
    tufts.count = grown;
    scene.add(tufts);

    const rockGeo = new THREE.DodecahedronGeometry(0.14, 0);
    const rocks = new THREE.InstancedMesh(
      rockGeo,
      new THREE.MeshStandardMaterial({ color: STONE.rockDark, roughness: 1, flatShading: true }),
      36
    );
    let m = 0;
    let laid = 0;
    while (m < 36) {
      const a = rng() * Math.PI * 2;
      const r = STONE.stepRadius + 0.35 + rng() * 1.6;
      const x = cx + r * Math.cos(a);
      const z = cz + r * Math.sin(a);
      if (Math.abs(x) < 1.0 && z < -3.2) continue;
      m++;
      dummy.position.set(x, 0.05, z);
      dummy.rotation.set(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI);
      dummy.scale.set(0.5 + rng(), 0.35 + rng() * 0.5, 0.5 + rng());
      if (onOrchestraFloor(x, z, FRINGE_CLEARANCE)) continue;
      dummy.updateMatrix();
      rocks.setMatrixAt(laid++, dummy.matrix);
    }
    rocks.count = laid;
    rocks.receiveShadow = true;
    scene.add(rocks);
  }

  return lights;
}

/* Whether a point stands on the orchestra's stone floor — the half-disc
   buildOrchestra lays in front of the tablet: radius INNER_R about the
   origin, on the z ≥ 0 side. `margin` widens it by an object's own reach,
   so nothing near the edge overhangs the stone either. */
export function onOrchestraFloor(x: number, z: number, margin = 0): boolean {
  return z > -margin && Math.hypot(x, z) < INNER_R + margin;
}
/* The widest reach of a tuft or rock from its centre: a rock at its
   largest is 0.21 across its middle, a leaning tuft a little less. */
const FRINGE_CLEARANCE = 0.25;

/* The floor's shape, on its own so the fringe's check can be tested
   against the very geometry it describes. */
export function orchestraFloorGeometry(): THREE.BufferGeometry {
  // Semicircular floor between the stage and the first row.
  const geo = new THREE.CircleGeometry(INNER_R, 48, 0, Math.PI);
  geo.rotateX(-Math.PI / 2);
  geo.rotateY(Math.PI); // open side toward the stage (+z)
  return geo;
}

function buildOrchestra(scene: THREE.Scene) {
  const geo = orchestraFloorGeometry();
  /* Darkened well below its old 0x756b5d: the orchestra still reads as
     stone under the bowl, but it no longer competes with the speakers as
     a big pale disc in the speaker vantage (brief §12). */
  const floor = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ color: 0x3b3830, roughness: 1 })
  );
  floor.position.y = 0.02;
  floor.receiveShadow = true;
  scene.add(floor);
}

/* The seated figure: one low-poly silhouette — hips, shoulders, a neck,
   a head — leaning a little toward the stage. It reads as a person at
   twenty pixels from the bowl camera and looks meant at two hundred.
   Body and head are two instanced meshes sharing a base at the seat,
   so the head can nod on its own. Built once per crowd rebuild. */
export function figureGeometry(): { body: THREE.BufferGeometry; head: THREE.BufferGeometry } {
  const profile = [
    [0.0, 0.0], [0.40, 0.0], [0.44, 0.18], [0.42, 0.42], [0.40, 0.58],
    [0.45, 0.72], [0.43, 0.80], [0.30, 0.88], [0.17, 0.93], [0.0, 0.93],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const body = new THREE.LatheGeometry(profile, 12);
  body.rotateX(FIGURE_LEAN);
  const head = new THREE.SphereGeometry(0.24, 10, 8);
  head.translate(0, 1.16, 0.02);
  head.rotateX(FIGURE_LEAN);
  return { body, head };
}
const FIGURE_LEAN = 0.14; // radians toward the stage
const FIGURE_NECK = "vec3(0., 0.92, 0.13)"; // the neck after the lean, in the figure's own frame

/* Idle life, in the vertex shader so ten thousand cost what ten do: a
   slow breath of pitch and roll about the base, each figure on its own
   phase and rate; and now and then a head nods — a gate that opens a
   few percent of the time, a quick double nod while it does. Off under
   reduced motion, since the clock then stands still. */
const FIGURE_SWAY_GLSL = /* glsl */ `
uniform float uSway;
mat3 agSway(float id) {
  float p = fract(sin(id * 12.9898) * 43758.5453) * 6.2831853;
  float q = fract(sin(id * 78.233) * 43758.5453);
  float t = uSway * (0.6 + 0.6 * q);
  float pitch = 0.05 * sin(t + p) + 0.025 * sin(2.3 * t + p * 1.7);
  float roll = 0.04 * sin(0.8 * t + p * 2.3);
  float cp = cos(pitch), sp = sin(pitch), cr = cos(roll), sr = sin(roll);
  return mat3(1., 0., 0., 0., cp, sp, 0., -sp, cp) * mat3(cr, sr, 0., -sr, cr, 0., 0., 0., 1.);
}
`;
const FIGURE_NOD_GLSL = /* glsl */ `
mat3 agNod(float id) {
  float p = fract(sin(id * 12.9898) * 43758.5453) * 6.2831853;
  float g = smoothstep(0.93, 1.0, sin(0.11 * uSway + p * 3.0));
  float a = 0.35 * g * sin(5.0 * uSway + p);
  float c = cos(a), s = sin(a);
  return mat3(1., 0., 0., 0., c, s, 0., -s, c);
}
`;
export function figureMaterial(time: { value: number }, nod: boolean): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ flatShading: true });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSway = time;
    shader.vertexShader = shader.vertexShader
      .replace("void main() {", `${FIGURE_SWAY_GLSL}${nod ? FIGURE_NOD_GLSL : ""}void main() {`)
      .replace(
        "#include <beginnormal_vertex>",
        `#include <beginnormal_vertex>\n  mat3 agS = agSway(float(gl_InstanceID));\n${nod ? "  mat3 agN = agNod(float(gl_InstanceID));\n  objectNormal = agN * objectNormal;\n" : ""}  objectNormal = agS * objectNormal;`
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>\n${nod ? `  transformed = ${FIGURE_NECK} + agN * (transformed - ${FIGURE_NECK});\n` : ""}  transformed = agS * transformed;`
      );
  };
  mat.customProgramCacheKey = () => (nod ? "ag-figure-head" : "ag-figure-body");
  return mat;
}

/* A crowd is not one paint: a few shades a side, so it reads as people
   who chose seats. A viewer keeps their shade as the bowl re-lays out —
   it hangs off their arrival, not their chair. */
const CROWD_SHADES: Record<"pro" | "con", number[]> = {
  con: [0x3a6cc2, 0x2e5aa8, 0x4f80d4, 0x6a92d6],
  pro: [0x6d4ab8, 0x5a3a9f, 0x8161c9, 0x9b7fd6],
};
function crowdShade(side: "pro" | "con", arrival: number): number {
  const shades = CROWD_SHADES[side];
  return shades[(Math.imul(arrival + 1, 2654435761) >>> 0) % shades.length];
}

function buildChairsAndCrowd(
  scene: THREE.Object3D, // a Group in practice — lets the crowd rebuild without touching the scene
  seats: Seat3D[],
  /** Who sits where: a member, or a plain viewer by arrival order. */
  occupancy: Map<number, SeatedPerson | number>,
  /** The sway clock, ticked by the render loop. */
  time: { value: number },
  /** The bowl before this rebuild, or null the first time: each chair
      eases from its nearest old neighbour's place and size — a row that
      gains a chair shuffles along to make room, and a step that gains a
      row sends chairs back into it, rather than popping. */
  prev: { seats: Seat3D[]; layout: BowlLayout } | null,
  /** The seats someone has just taken (sceneMotion's `arrivals`): their
      figure rises into the seat out of the dark, and does not pop. */
  fresh: ReadonlySet<number> = new Set()
): ((now: number) => boolean) | null {
  const n = seats.length;
  const fromScale = prev?.layout.scale ?? (seats[0]?.scale ?? 1);
  /* Where each chair starts from: the nearest old seat on the same step
     — by angle, whichever row of the step it sat in — or its own place
     when the bowl is new. Each step's old seats are sorted by angle
     once, so a bowl of thousands finds its neighbours in a blink. */
  const oldByRow = new Map<number, { angles: number[]; radii: number[] }>();
  if (prev) {
    const groups = new Map<number, Seat3D[]>();
    for (const old of prev.seats) {
      const g = groups.get(old.row);
      if (g) g.push(old);
      else groups.set(old.row, [old]);
    }
    groups.forEach((g, row) => {
      g.sort((a, b) => a.angle - b.angle);
      oldByRow.set(row, { angles: g.map((s) => s.angle), radii: g.map((s) => s.radius) });
    });
  }
  const from = seats.map((seat) => {
    const g = oldByRow.get(seat.row);
    if (!g) return { angle: seat.angle, radius: seat.radius };
    let lo = 0;
    let hi = g.angles.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (g.angles[mid] < seat.angle) lo = mid + 1;
      else hi = mid;
    }
    const at = lo > 0 && Math.abs(g.angles[lo - 1] - seat.angle) < Math.abs(g.angles[lo] - seat.angle) ? lo - 1 : lo;
    return { angle: g.angles[at], radius: g.radii[at] };
  });
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  // Chairs: cushion + backrest as two instanced meshes.
  const cushionGeo = new THREE.BoxGeometry(1.05, 0.32, 0.85);
  const backGeo = new THREE.BoxGeometry(1.05, 0.72, 0.16);
  const cushions = new THREE.InstancedMesh(cushionGeo, rimLit(new THREE.MeshStandardMaterial({ flatShading: true })), n);
  const backs = new THREE.InstancedMesh(backGeo, rimLit(new THREE.MeshStandardMaterial({ flatShading: true })), n);
  // No castShadow: hundreds of chair/crowd casters would dominate the shadow
  // pass for shadows that are invisible under the night lighting anyway.

  // Crowd: a figure — body and head — for every occupied seat.
  const occupiedIdx = seats.map((_, i) => i).filter((i) => occupancy.has(i));
  const figure = figureGeometry();
  const bodies = new THREE.InstancedMesh(figure.body, rimLit(figureMaterial(time, false)), Math.max(1, occupiedIdx.length));
  const heads = new THREE.InstancedMesh(figure.head, rimLit(figureMaterial(time, true)), Math.max(1, occupiedIdx.length));
  bodies.count = heads.count = occupiedIdx.length;

  seats.forEach((seat, i) => {
    const occupied = occupancy.has(i);
    const proSide = seat.side === "pro";
    /* Empty seats sit far darker than they used to (0x2f2456 / 0x1d2f56):
       with nobody in them the bowl read as a bright blue band across the
       speaker vantage, fighting the starfield the camera now tilts up
       into. Occupied seats keep their vivid side colours — people light
       a theater, furniture doesn't. */
    color.setHex(
      occupied ? (proSide ? 0x6d4ab8 : 0x3a6cc2) : proSide ? 0x1c1733 : 0x121b30
    );
    cushions.setColorAt(i, color);
    backs.setColorAt(i, color.clone().multiplyScalar(0.8));
  });
  /* Those just sitting down, with the colours they are on their way to:
     their own, and their seat's from empty to taken. */
  const coming: { j: number; seat: number; body: THREE.Color; head: THREE.Color; taken: THREE.Color; empty: THREE.Color }[] = [];
  occupiedIdx.forEach((seatIdx, j) => {
    const seat = seats[seatIdx];
    const who = occupancy.get(seatIdx);
    if (typeof who === "object" && who) {
      color.setHex(AVATAR_COLORS[hashString(who.id) % AVATAR_COLORS.length]);
    } else {
      color.setHex(crowdShade(seat.side, typeof who === "number" ? who : j));
    }
    bodies.setColorAt(j, color);
    heads.setColorAt(j, color.clone().multiplyScalar(1.15));
    if (fresh.has(seatIdx)) {
      const proSide = seat.side === "pro";
      coming.push({
        j,
        seat: seatIdx,
        body: color.clone(),
        head: color.clone().multiplyScalar(1.15),
        taken: new THREE.Color(proSide ? 0x6d4ab8 : 0x3a6cc2),
        empty: new THREE.Color(proSide ? 0x1c1733 : 0x121b30),
      });
    }
  });
  /* An arrival `k` of the way in: lit that far, their seat taking its
     colour with them. */
  const paint = (k: number) => {
    const { lit } = arrivalLook(k);
    for (const c of coming) {
      bodies.setColorAt(c.j, color.copy(c.body).multiplyScalar(lit));
      heads.setColorAt(c.j, color.copy(c.head).multiplyScalar(lit));
      cushions.setColorAt(c.seat, color.copy(c.empty).lerp(c.taken, k));
      backs.setColorAt(c.seat, color.multiplyScalar(0.8));
    }
    for (const mesh of [bodies, heads, cushions, backs]) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };

  /* Every position at a size between the row's old and new: a chair
     scaled about its seat, the figure scaled with it. Called once for
     rows that didn't change, and every frame for half a second for rows
     that did. */
  /* A chair on its way: along the step's arc from the old angle, out to
     its row from the old radius, at a size on its way from the old
     size. */
  const at = (seat: Seat3D, i: number, k: number) => {
    const a = from[i].angle + (seat.angle - from[i].angle) * k;
    const r = from[i].radius + (seat.radius - from[i].radius) * k;
    const sc = fromScale + (seat.scale - fromScale) * k;
    return { x: r * Math.cos(a), z: -r * Math.sin(a), yaw: a - Math.PI / 2, sc, outX: Math.cos(a), outZ: -Math.sin(a) };
  };
  /* The figure in a seat: `rise` is its size against full, for someone
     on their way in. It stands on the cushion's top; body and head share
     the base. */
  const stand = (seatIdx: number, j: number, k: number, rise: number) => {
    const seat = seats[seatIdx];
    const { x, z, yaw, sc } = at(seat, seatIdx, k);
    dummy.scale.set(sc * rise, sc * rise, sc * rise);
    dummy.rotation.set(0, yaw, 0);
    dummy.position.set(x, seat.y + 0.32 * sc, z);
    dummy.updateMatrix();
    bodies.setMatrixAt(j, dummy.matrix);
    heads.setMatrixAt(j, dummy.matrix);
  };
  const place = (k: number, arrived = 1) => {
    const rise = arrivalLook(arrived).size;
    seats.forEach((seat, i) => {
      const { x, z, yaw, sc, outX, outZ } = at(seat, i, k);
      dummy.scale.set(sc, sc, sc);
      dummy.rotation.set(0, yaw, 0);
      dummy.position.set(x, seat.y + 0.16 * sc, z);
      dummy.updateMatrix();
      cushions.setMatrixAt(i, dummy.matrix);
      // Backrest sits radially outward from the cushion.
      dummy.position.set(x + outX * 0.45 * sc, seat.y + 0.45 * sc, z + outZ * 0.45 * sc);
      dummy.updateMatrix();
      backs.setMatrixAt(i, dummy.matrix);
    });
    occupiedIdx.forEach((seatIdx, j) => stand(seatIdx, j, k, fresh.has(seatIdx) ? rise : 1));
    cushions.instanceMatrix.needsUpdate = true;
    backs.instanceMatrix.needsUpdate = true;
    bodies.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
  };
  /* Only the arrivals, in a bowl that is otherwise at rest. */
  const riseAlone = (arrived: number) => {
    const size = arrivalLook(arrived).size;
    for (const c of coming) stand(c.seat, c.j, 1, size);
    bodies.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
  };

  scene.add(cushions, backs, bodies, heads);

  const changed =
    !!prev &&
    (Math.abs(fromScale - (seats[0]?.scale ?? 1)) > 1e-4 ||
      seats.some((seat, i) => Math.abs(from[i].angle - seat.angle) > 1e-4 || Math.abs(from[i].radius - seat.radius) > 1e-4));
  if (!changed && !coming.length) {
    place(1);
    return null;
  }
  place(changed ? 0 : 1, coming.length ? 0 : 1);
  if (coming.length) paint(0);
  const start = performance.now();
  return (now: number) => {
    const k = changed ? Math.min(1, (now - start) / CROWD_STEP_MS) : 1;
    const arrived = coming.length ? arrivalAt(now - start) : 1;
    if (changed) place(1 - Math.pow(1 - k, 3), arrived);
    else riseAlone(arrived);
    if (coming.length) paint(arrived);
    return k >= 1 && arrived >= 1;
  };
}

/* The standing crowd: whoever there is no chair for, as figures along
   the top of the rim wall and then on the ground outside it — a band
   that deepens with the crowd — seeded so the same room draws the same
   crowd. Past CROWD_FIELD_MAX the number carries the rest. */
function buildCrowdField(scene: THREE.Object3D, extra: number, seed: number) {
  const n = Math.min(extra, CROWD_FIELD_MAX);
  if (n <= 0) return;
  const rng = mulberry32(seed ^ 0x5eed);
  const geo = new THREE.SphereGeometry(0.17, 6, 5);
  const mat = rimLit(new THREE.MeshStandardMaterial({ flatShading: true }));
  const dots = new THREE.InstancedMesh(geo, mat, n);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const from = (EDGE - 3) * DEG; // the wall's span
  const to = (183 - EDGE) * DEG;
  const rimTop = BASE_H + ROWS * STEP_H + 0.8;
  /* The rim holds a ring two deep; the rest stand outside, about two to
     the square metre, as far out as that takes. */
  const rimN = Math.min(n, Math.floor(((to - from) * (OUTER_R + 0.45)) / 0.4) * 2);
  const depth = Math.max(1.5, (n - rimN) / (2.2 * (to - from) * (OUTER_R + 2.5)));
  for (let i = 0; i < n; i++) {
    const onRim = i < rimN;
    const r = onRim ? OUTER_R + 0.15 + rng() * 0.6 : OUTER_R + 1.3 + rng() * depth;
    const y = onRim ? rimTop + 0.15 : 0.12;
    const a = from + rng() * (to - from);
    dummy.position.set(r * Math.cos(a), y, -r * Math.sin(a));
    dummy.updateMatrix();
    dots.setMatrixAt(i, dummy.matrix);
    color.setHex(a <= Math.PI / 2 ? 0x3a6cc2 : 0x6d4ab8).multiplyScalar(0.55 + rng() * 0.35);
    dots.setColorAt(i, color);
  }
  scene.add(dots);
}

function buildCountLabel(scene: THREE.Object3D, extra: number) {
  const cnv = document.createElement("canvas");
  cnv.width = 640;
  cnv.height = 128;
  const ctx = cnv.getContext("2d");
  if (!ctx) return;
  const text = `+${extra.toLocaleString("en-US")} watching`;
  ctx.font = "600 54px system-ui, -apple-system, 'DM Sans', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const w = Math.min(620, ctx.measureText(text).width + 64);
  ctx.fillStyle = "#0b0b0d";
  ctx.beginPath();
  ctx.roundRect((640 - w) / 2, 16, w, 96, 48);
  ctx.fill();
  ctx.strokeStyle = "#3a3a45";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = "#f5f5f0";
  ctx.fillText(text, 320, 66);
  const tex = new THREE.CanvasTexture(cnv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  /* Just over the back wall, against the dark beyond it. */
  sprite.position.set(0, BASE_H + ROWS * STEP_H + 1.4, -(OUTER_R + 0.5));
  sprite.scale.set(13, 2.6, 1);
  sprite.renderOrder = 5;
  scene.add(sprite);
}

function buildTrees(scene: THREE.Scene) {
  const rng = mulberry32(hashString("agora-grove"));
  const canopyShades = [0x1a3823, 0x1e4128, 0x234b2e, 0x16301e];
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3d2f22, flatShading: true });
  const positions: { x: number; z: number; s: number }[] = [];
  // Ring behind the theater
  for (let a = 0; a <= 180; a += 6 + rng() * 6) {
    const r = OUTER_R + 3.5 + rng() * 9;
    positions.push({ x: r * Math.cos(a * DEG), z: -r * Math.sin(a * DEG), s: 1 + rng() * 1.1 });
  }
  /* The woods that used to flank the stage (z 4–12) are gone: they sat
     directly beside the participant screens and were the noisiest thing
     in the speaker vantage after the scaenae. The ring behind the theatre
     stays — it's far enough back to read as horizon, not scenery. */

  const canopyGeo = new THREE.IcosahedronGeometry(1, 0);
  const canopies: THREE.InstancedMesh[] = canopyShades.map(
    (shade) =>
      new THREE.InstancedMesh(
        canopyGeo,
        new THREE.MeshStandardMaterial({ color: shade, flatShading: true }),
        positions.length * 2
      )
  );
  const counts = canopyShades.map(() => 0);
  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.34, 2.4, 6);
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, positions.length);
  const dummy = new THREE.Object3D();

  positions.forEach((p, i) => {
    dummy.position.set(p.x, 1.2 * p.s, p.z);
    dummy.scale.setScalar(p.s);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    // 2–3 canopy blobs per tree, split across shade meshes
    const blobCount = 2 + Math.floor(rng() * 2);
    for (let b = 0; b < blobCount; b++) {
      const shadeIdx = Math.floor(rng() * canopyShades.length);
      const mesh = canopies[shadeIdx];
      dummy.position.set(
        p.x + (rng() - 0.5) * 1.6 * p.s,
        (2.6 + rng() * 1.3) * p.s,
        p.z + (rng() - 0.5) * 1.6 * p.s
      );
      dummy.scale.setScalar((1.1 + rng() * 0.9) * p.s);
      dummy.rotation.set(rng() * Math.PI, rng() * Math.PI, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(counts[shadeIdx]++, dummy.matrix);
    }
  });
  canopies.forEach((c, i) => {
    c.count = counts[i];
    c.castShadow = true;
    scene.add(c);
  });
  trunks.castShadow = true;
  scene.add(trunks);
}

/* Grass by lighting, not by texture detail: one radial gradient baked to a
   single 512² canvas — lit olive under the discussion area falling off to
   night well before the ground's edge. No tiling, no photographic detail,
   and the falloff is what hides the ground/sky seam. */
function buildGround(scene: THREE.Scene) {
  const size = GROUND.textureSize;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;
  const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
  /* The falloff is set in world units (lit olive out to ~20, night by
     ~54), whatever the ground's size: it runs on far past that, into the
     fog, so its edge is never seen. */
  const reach = (units: number) => Math.min(1, units / GROUND.radius);
  grad.addColorStop(0, GROUND.lit);
  grad.addColorStop(reach(20), GROUND.mid);
  grad.addColorStop(reach(54), GROUND.far);
  grad.addColorStop(1, GROUND.far);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const geo = new THREE.CircleGeometry(GROUND.radius, 64);
  geo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ map: tex, roughness: 1 })
  );
  ground.position.y = -0.05;
  ground.receiveShadow = true;
  scene.add(ground);
}

/* The mic spot's light for when someone is talking there (MIC_FOCUS): a
   soft warm ring lying over the bronze one, drawn only while it is lit.
   One small sheet and no light of its own, so it costs a frame nothing
   to speak of; the pool's own warming is the stage light already there,
   turned up. */
function buildMicFocus(scene: THREE.Scene): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  const ring = STONE.micRing * STONE.radius * STONE.slabShare; // the bronze ring, in world units
  const reach = ring * MIC_FOCUS.reach;
  const size = 128;
  const cnv = document.createElement("canvas");
  cnv.width = cnv.height = size;
  const ctx = cnv.getContext("2d");
  if (ctx) {
    const c = size / 2;
    const at = ring / reach; // where the ring falls between the middle and the edge
    const g = ctx.createRadialGradient(c, c, 0, c, c, c);
    /* Almost nothing inside the ring: the pool is at its brightest
       there, and anything added whites it out. */
    g.addColorStop(0, "rgba(255,255,255,0)");
    g.addColorStop(Math.max(0, at - 0.3), "rgba(255,255,255,0.05)");
    g.addColorStop(at, "rgba(255,255,255,1)");
    g.addColorStop(Math.min(1, at + 0.14), "rgba(255,255,255,0.3)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(reach * 2, reach * 2),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(cnv),
      color: MIC_FOCUS.color,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(MIC_POS.x, MIC_POS.y + 0.02, MIC_POS.z);
  mesh.renderOrder = 3;
  mesh.visible = false;
  scene.add(mesh);
  return mesh;
}

/* One small warm pool at the centre of the discussion area, with no
   visible source — no torches, no braziers, no lamps. The warmth is what
   separates the gathering place from the cool night around it; a visible
   flame would pull the eye off the speakers (brief §10). */
function buildStageGlow(scene: THREE.Scene): THREE.PointLight[] {
  const light = new THREE.PointLight(
    STAGE_LIGHT.color,
    STAGE_LIGHT.intensity,
    STAGE_LIGHT.distance,
    STAGE_LIGHT.decay
  );
  light.position.set(STAGE_LIGHT.position.x, STAGE_LIGHT.position.y, STAGE_LIGHT.position.z);
  light.userData = { base: STAGE_LIGHT.intensity, flick: STAGE_LIGHT.flicker };
  scene.add(light);
  return [light];
}

/* ── Speaker queue architecture ─────────────────────────────────────
   The path's ground stretch and the tunnel portal at the orchestra rim.
   Static geometry — the queue members themselves live in a separate
   group the queue effect owns. (The mic totem that stood at the
   medallion was removed by request: the clean marble center is the
   stage, and the ring inlaid around the mic spot is its marker.) */
function buildQueuePath(scene: THREE.Scene) {
  /* The path is one line from the portal to the mic. On the marble it is
     part of the marble (drawMicWay, in the tablet's own maps). Here is
     the rest of it: the stretch from the portal across the ground to the
     tablet's step, drawn on a flat sheet with soft edges, in the same
     worn stone. Nothing stands up from the floor any more: the slot
     plates, the box strip (most of which ran hidden under the tablet)
     and the stone step left over from the old raised medallion are gone. */
  const tabletEdge = MIC_POS.z - STONE.radius; // where the marble starts
  const stepEdge = MIC_POS.z - STONE.stepRadius; // where its step ring starts
  const outer = PORTAL_Z - 0.3; // a little way into the portal
  const inner = tabletEdge + 0.05; // tucked under the marble's lip
  const length = inner - outer;
  const width = PATH_HALF_WIDTH * 2 * 1.3;

  const W = 256;
  const H = 1024;
  const cnv = document.createElement("canvas");
  cnv.width = W;
  cnv.height = H;
  const ctx = cnv.getContext("2d")!;
  const wear = mulberry32(hashString("agora-mic-way-ground"));
  const perUnit = H / length; // canvas top is the portal end
  /* Flagstones the width of the path, with dark joints between them. */
  ctx.fillStyle = "hsl(40, 9%, 37%)";
  ctx.fillRect(0, 0, W, H);
  let y = 0;
  while (y < H) {
    const h = (0.75 + wear() * 0.5) * perUnit;
    const tone = 34 + wear() * 7;
    const g = ctx.createLinearGradient(0, y, W, y + h);
    g.addColorStop(0, `hsl(41, 10%, ${tone + 2}%)`);
    g.addColorStop(1, `hsl(39, 8%, ${tone - 2}%)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, y, W, h);
    ctx.fillStyle = "rgba(26, 23, 18, 0.85)";
    ctx.fillRect(0, y + h - 3, W, 3);
    y += h;
  }
  for (let n = 0; n < 900; n++) {
    ctx.fillStyle = wear() > 0.5 ? "rgba(250, 246, 236, 0.035)" : "rgba(40, 36, 28, 0.05)";
    ctx.fillRect(wear() * W, wear() * H, 2, 2);
  }
  /* The marks of the places in line that are off the marble. */
  for (const m of slotMarks(STONE.radius * STONE.slabShare)) {
    if (m.onTablet) continue;
    const z = MIC_POS.z - m.fromMic;
    if (z < outer || z > stepEdge) continue;
    const my = (z - outer) * perUnit;
    const r = (SLOT_MARK_R / width) * W;
    ctx.beginPath();
    ctx.ellipse(W / 2, my, r, SLOT_MARK_R * perUnit, 0, 0, Math.PI * 2);
    ctx.fillStyle = "hsl(40, 9%, 31%)";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(22, 19, 14, 0.8)";
    ctx.stroke();
  }
  /* Soft sides: the stone thins out into the ground instead of ending
     on a ruled line. */
  ctx.globalCompositeOperation = "destination-in";
  const sides = ctx.createLinearGradient(0, 0, W, 0);
  sides.addColorStop(0, "rgba(0, 0, 0, 0)");
  sides.addColorStop(0.2, "rgba(0, 0, 0, 1)");
  sides.addColorStop(0.8, "rgba(0, 0, 0, 1)");
  sides.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = sides;
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = "source-over";

  const tex = new THREE.CanvasTexture(cnv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  /* Laid well clear of the ground (which is at −0.05) and drawn after
     it without writing depth, so at the audience camera's shallow angle
     there is nothing for it to flicker against. */
  const sheet = (map: THREE.Texture) =>
    new THREE.MeshStandardMaterial({
      map,
      roughness: 1,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(width, length), sheet(tex));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, 0.03, (outer + inner) / 2);
  ground.receiveShadow = true;
  ground.renderOrder = 1;
  scene.add(ground);
  /* The same stone carried across the tablet's low step ring, so the
     path does not break where it climbs onto the marble. */
  const lipTex = tex.clone();
  lipTex.repeat.set(1, (tabletEdge - stepEdge) / length);
  lipTex.offset.set(0, 0);
  lipTex.needsUpdate = true;
  const lip = new THREE.Mesh(new THREE.PlaneGeometry(width, tabletEdge - stepEdge), sheet(lipTex));
  lip.rotation.x = -Math.PI / 2;
  lip.position.set(0, STONE.stepRise + 0.012, (tabletEdge + stepEdge) / 2);
  lip.receiveShadow = true;
  lip.renderOrder = 2;
  scene.add(lip);

  /* Tunnel portal at the orchestra rim: an arch in the first terrace face
     with a dark throat behind it — the line visibly continues inside.
     Same stone as the terraces (buildTerraces' stoneA), so the hood reads
     as part of the bowl rather than a separate material. */
  const stone = new THREE.MeshStandardMaterial({ color: 0x6b6156, flatShading: true });
  const jambGeo = new THREE.BoxGeometry(0.35, 2.1, 0.5);
  for (const sx of [-0.85, 0.85]) {
    const jamb = new THREE.Mesh(jambGeo, stone);
    jamb.position.set(sx, 1.05, PORTAL_Z);
    scene.add(jamb);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.38, 0.55), stone);
  lintel.position.set(0, 2.25, PORTAL_Z);
  scene.add(lintel);

  /* Solid hood over the tunnel: a sloped stone roof from the portal lip
     down to EXACTLY the third row's floor height (y = 1.6 at the row-2
     terrace face, z ≈ −14.6), so terrace floor and tunnel roof meet as
     one continuous surface. Side walls follow the same slope. */
  const ROOF_SLOPE = 0.211; // atan(0.75 drop / 3.5 run)
  /* Slightly longer than the gap: the far end tucks ~0.25 INTO the row-2
     terrace just below its floor line, so there is no coincident edge to
     read as a seam — the roof simply disappears into the stone. */
  /* Wide enough to fully cap the side skirts (outer edge |x| = 1.45) —
     no wall tops poking up as corner pillars at the back; the roof's own
     edges rest over solid terrace stone at every radius. */
  const roof = new THREE.Mesh(new THREE.BoxGeometry(3.05, 0.35, 3.8), stone);
  roof.rotation.x = -ROOF_SLOPE;
  roof.position.set(0, 1.78, -13.0);
  roof.castShadow = true;
  scene.add(roof);
  /* Thick side skirts: wide enough to overlap the curved terrace edges
     along the whole run (gap half-width grows 0.87 → 1.27 with radius),
     grounded below grade and tucked up into the roof — no sliver anywhere
     for the unshadowed orchestra glow to leak through. */
  const wallGeo2 = new THREE.BoxGeometry(0.7, 2.6, 3.8);
  for (const sx of [-1.1, 1.1]) {
    const wall = new THREE.Mesh(wallGeo2, stone);
    wall.rotation.x = -ROOF_SLOPE; // follow the roof underside
    wall.position.set(sx, 0.5, -13.0);
    scene.add(wall);
  }
  /* Back cap sealing the hood against the terrace face below the flush line. */
  const backCap = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.6, 0.4), stone);
  backCap.position.set(0, 0.7, -14.6);
  scene.add(backCap);
  /* The throat dives steeply below grade right behind the portal, so it
     never slices through the terraces or seats above — a short stretch of
     open trench, then the line continues underground. */
  const throat = new THREE.Mesh(
    new THREE.BoxGeometry(1.7, 2.1, 4.4),
    new THREE.MeshBasicMaterial({ color: 0x08080c })
  );
  throat.rotation.x = -0.55;
  throat.position.set(0, -0.4, PORTAL_Z - 1.9);
  scene.add(throat);

  /* Guide lights: warm dots leading through the portal — "the line
     continues down here". */
  const dotMat = new THREE.MeshBasicMaterial({ color: 0xffc46a });
  for (let i = 0; i < 4; i++) {
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 5), dotMat);
    dot.position.set(0.62, 0.28, PORTAL_Z + 0.4 - i * 1.4);
    scene.add(dot);
  }
}

/* Warm pool of light on the plaza + small embers ringing the orchestra
   rim, so the bowl floor glows at night.

   The embers belong to the amphitheatre, not to the conversation: from
   the speaker vantage they sit right at the bottom of frame and read as
   floating orange balls, which is the one lighting cliché the redesign
   rules out. They live in their own group so the render loop can show
   them for the audience camera only — the warm point light stays lit for
   both, since that's what separates the gathering place from the night. */
function buildOrchestraGlow(scene: THREE.Scene): {
  light: THREE.PointLight;
  embers: THREE.Group;
} {
  /* The ember ring is retired — Classic Stone's standing lanterns carry
     the rim light now, as real objects that hold up from every vantage.
     The empty group keeps the render loop's audience-view toggle inert
     without a special case. */
  const embers = new THREE.Group();
  scene.add(embers);
  const glow = new THREE.PointLight(0xffa94d, 38, 26, 1.8);
  glow.position.set(0, 3, -3.5);
  glow.userData = { base: 36, flick: 2.5 };
  scene.add(glow);
  return { light: glow, embers };
}

/* Night sky for the low camera: seeded starfield dome + distant mountain
   silhouettes on the horizon behind the scaenae. */
export function buildSky(scene: THREE.Scene): THREE.PointsMaterial[] {
  /* Gradient dome instead of a flat background colour + mountain cones:
     near-black at the zenith easing to a faintly blue horizon, so the
     ground fades into the sky with no visible seam (brief §19). Two
     triangles' worth of shader work, unlit and unfogged. */
  const domeGeo = new THREE.SphereGeometry(SKY.radius, 32, 20);
  const dome = new THREE.Mesh(
    domeGeo,
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        zenith: { value: new THREE.Color(SKY.zenith) },
        horizon: { value: new THREE.Color(SKY.horizon) },
      },
      vertexShader: `
        varying float vH;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vH = normalize(world.xyz).y;
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: `
        uniform vec3 zenith;
        uniform vec3 horizon;
        varying float vH;
        void main() {
          // Ease toward the horizon colour only near the skyline, so most
          // of the dome stays genuinely dark. The exponent is the band's
          // height: 3.0 let the blue arc climb behind the stage boxes,
          // 5.0 still read as a dome; 8.0 is a whisper at the skyline.
          // Below the skyline it stays the horizon's colour — the fog's,
          // which the far ground has faded into by its edge — instead of
          // darkening again: from up in the seats a tall phone frame looks
          // past the ground, and the world ended there in a hard arc.
          float t = vH < 0.0 ? 1.0 : pow(clamp(1.0 - vH, 0.0, 1.0), 8.0);
          gl_FragColor = vec4(mix(zenith, horizon, t), 1.0);
        }`,
    })
  );
  dome.renderOrder = -1;
  scene.add(dome);

  /* Sparse stars in three brightness layers. Splitting the field lets
     size and opacity vary without a per-point custom shader, and keeps
     each layer a single draw call. */
  const rng = mulberry32(hashString("agora-sky"));
  const mats: THREE.PointsMaterial[] = [];
  for (const layer of STARS.layers) {
    const positions = new Float32Array(layer.count * 3);
    for (let i = 0; i < layer.count; i++) {
      const a = rng() * Math.PI * 2;
      const elev = Math.asin(rng()); // bias toward the horizon
      const r = 115 + rng() * 10;
      positions[i * 3] = r * Math.cos(elev) * Math.cos(a);
      positions[i * 3 + 1] = 6 + r * Math.sin(elev);
      positions[i * 3 + 2] = r * Math.cos(elev) * Math.sin(a);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: layer.color,
      size: layer.size,
      sizeAttenuation: true,
      transparent: true,
      opacity: layer.opacity,
      depthWrite: false,
      fog: false,
    });
    mat.userData = { base: layer.opacity };
    mats.push(mat);
    scene.add(new THREE.Points(geo, mat));
  }
  return mats;
}

/* Where the camera stands for each view, and what it looks at.

   audience: out over the near side of the floor, facing the crowd and
   looking some 30° down, from far enough back that the whole
   amphitheater is in the picture: every seat, the lanterns on the top
   wall, the lit floor in front. Two things Jordan asked for, and both
   are held by tests (crowdBowl.test):

   - Facing the crowd, not looking down on it. From above (56° down, how
     it stood until 2026-12-13 and again for part of 2026-12-14) people
     were the tops of heads. Jordan, 2026-12-14: "we should go back to
     the new camera angle, just not as zoomed in. Like, I like the
     distance we're at right now, maybe a little closer, and then with
     the more crowd-facing, not top-down camera angle."
   - The whole amphitheater, never a close look. On 2026-12-13 this same
     angle stood two thirds as far away, (0, 16, 17), close on the
     people. Jordan: "I don't like the zoom in audience I think it takes
     away from the beauty that is the ampitheater", and later, of the
     close pictures that were left: "the detail that we have doesn't
     make up for the lack of people. Like this doesn't look good,
     especially when the characters are that low poly and it's that
     close up."

   So it is that angle, on the same point of the floor, stood back until
   the last seats at the ends of the rows are inside the picture's sides
   at 16:10 (the narrowest the lens is not widened for, lensFor). That
   is about as near as the whole bowl allows: a little nearer than the
   view from above was, and people stand taller in the picture for being
   seen from the front: the front rows by half, a full room by a third
   on the whole, nobody smaller.

   It is the one place the audience is ever seen from, whatever the size
   of the picture or of the crowd: the room, the room cam beside a
   recording, the band of an upright clip. Do not bring a close look
   back to make a few people larger.

   speaker: near floor level, gazing up. Two numbers tune this framing
   and they pull against each other:
   - pos y is the eye height. Lower = more floor-level, and it raises
     how much marble survives at the frame's foot.
   - look y is the pitch. Higher = the horizon (and its faint blue
     earth-curve band) drops toward the control row, and the starfield
     takes the frame — but past ~13 the marble leaves the bottom of the
     frame entirely (measured: at pos y 4.2, look y 16.5 put the band at
     the buttons and lost the floor).
   Current values put the band roughly midway between the video boxes
   and the view toggle with a marble sliver at the foot. */
type Vantage = { pos: readonly [number, number, number]; look: readonly [number, number, number] };
export const VANTAGE: Record<"audience" | "speaker", Vantage> = {
  audience: { pos: [0, 24.6, 32], look: [0, 0.9, -9] },
  speaker: { pos: [0, 3.9, -20.5], look: [0, 9.3, 10] },
};

/* The lens's vertical angle, in degrees, for a frame this wide to its
   height. A fixed 42° lens crops the stage focus as soon as the frame
   narrows, so the lens is solved rather than guessed: work out the
   horizontal angle the focus region subtends, convert it to the
   vertical angle that guarantees it at this shape, and never go below
   the 42° the wide layout is composed for. The environment yields as
   the frame narrows (brief §13).

   15.18 is the width the old holo panels occupied (13.68 + margin).
   The panels are gone — video lives in the DOM stage now — but the
   speaker vantage was composed around that region and the DOM boxes
   overlay exactly it, so the framing target survives the panels. */
const STAGE_FOCUS_W = 15.18;
export function lensFor(mainAspect: number): number {
  const panelHalfWidth = SCREEN.spreadX + STAGE_FOCUS_W / 2;
  const fitDistance = SCREEN.z - VANTAGE.speaker.pos[2];
  /* Side breathing room is a luxury of wide frames. On a tall phone,
     asking for 16% margin drove the required lens past 90° and the
     panels cropped anyway — so the margin tightens as the frame
     narrows, spending the angle on the participants instead. */
  const margin = mainAspect < 1.1 ? 1.04 : 1.16;
  const neededHFov = 2 * Math.atan((panelHalfWidth * margin) / fitDistance);
  const neededVFov = 2 * Math.atan(Math.tan(neededHFov / 2) / mainAspect);
  /* The ceiling exists to stop the perspective going fish-eye; it has
     to clear the ~86° a portrait phone genuinely needs, or the fit it
     is protecting silently fails. */
  return Math.min(96, Math.max(42, THREE.MathUtils.radToDeg(neededVFov)));
}

export default function AgoraScene3D({
  roomId,
  audience,
  viewerCount,
  view,
  queue,
  micHolder,
  micLive,
  performanceMode = false,
  asPicture = false,
  onViewSettled,
  background = false,
  moving = false,
  probe,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  /* The view lives in a ref so switching cameras never rebuilds the
     scene — the render loop just glides toward the new target. */
  const viewRef = useRef<AgoraView>(view);
  const onViewSettledRef = useRef(onViewSettled);
  /* Which vantage we've announced. Cleared on every view CHANGE (not on
     arrival at another vantage): a quick speaker→audience→speaker round
     trip never finishes arriving at audience, and a latch keyed only on
     arrivals would stay stuck on "speaker" and never re-fire. */
  const settledNotifiedRef = useRef<AgoraView | null>(null);
  useEffect(() => {
    viewRef.current = view;
    settledNotifiedRef.current = null;
  }, [view]);

  /* ── Speaker queue members ────────────────────────────────────────
     One Group per person, diffed by id: joining teleports you in (short
     ground glow), advancing walks you to the next slot (a few steps, in
     the render loop), leaving removes you. Whoever holds the mic has no
     figure: the mic spot's light is theirs (MIC_FOCUS). */
  const queueGroupRef = useRef<THREE.Group | null>(null);
  const queueMembersRef = useRef<Map<string, THREE.Group>>(new Map());
  const micStateRef = useRef({ occupied: false, live: false });
  const queueRef = useRef<SeatedPerson[]>(queue ?? []);
  const micHolderRef = useRef<SeatedPerson | null>(micHolder ?? null);

  const applyQueue = () => {
    const group = queueGroupRef.current;
    if (!group) return;
    const members = queueMembersRef.current;

    // Desired members: the capped queue line, each with a target spot.
    // The mic holder is deliberately NOT rendered at the medallion any
    // more — from the low speaker camera the lone figure read as a stick
    // with a ball planted mid-stage (user: "remove this stick thing").
    // The DOM stage boxes already show who holds the floor; the marble
    // stays clean. Their queue-line figure still leaves the line when
    // promoted, so the aisle thins as it should.
    const wanted = new Map<string, { person: SeatedPerson; x: number; y: number; z: number }>();
    const holder = micHolderRef.current;
    const line = queueRef.current;
    for (let i = 0; i < renderedCount(line.length); i++) {
      const p = line[i];
      if (!wanted.has(p.id)) wanted.set(p.id, { person: p, ...slotPosition(i) });
    }
    micStateRef.current.occupied = !!holder;

    // Remove the departed.
    for (const [id, g] of members) {
      if (wanted.has(id)) continue;
      g.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
        }
      });
      group.remove(g);
      members.delete(id);
    }

    // Add newcomers (teleport + glow) and retarget everyone else (they walk).
    for (const [id, w] of wanted) {
      const existing = members.get(id);
      if (existing) {
        existing.userData.target = new THREE.Vector3(w.x, w.y, w.z);
        continue;
      }
      const g = new THREE.Group();
      const tint = AVATAR_COLORS[hashString(id) % AVATAR_COLORS.length];
      const bodyMat = new THREE.MeshStandardMaterial({ color: tint, flatShading: true });
      const torso = new THREE.Mesh(new THREE.SphereGeometry(0.4, 10, 8), bodyMat);
      torso.scale.set(1, 0.85, 0.9);
      torso.position.y = 0.72;
      torso.castShadow = true;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), bodyMat.clone());
      (head.material as THREE.MeshStandardMaterial).color.multiplyScalar(1.15);
      head.position.y = 1.28;
      head.castShadow = true;
      const glow = new THREE.Mesh(
        new THREE.CircleGeometry(0.75, 20),
        new THREE.MeshBasicMaterial({
          color: tint,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      glow.rotation.x = -Math.PI / 2;
      glow.position.y = 0.05;
      g.add(torso, head, glow);
      g.position.set(w.x, w.y, w.z); // teleport: appear at the slot
      g.userData.target = new THREE.Vector3(w.x, w.y, w.z);
      g.userData.spawnGlow = glow;
      g.userData.spawnAt = performance.now();
      group.add(g);
      members.set(id, g);
    }
  };
  const applyQueueRef = useRef(applyQueue);

  /* Content-keyed: identical refetches change nothing. Order matters (it
     IS the queue), so the key is the joined id sequence. */
  const queueKey = `${micHolder?.id ?? ""}|${(queue ?? [])
    .slice(0, renderedCount((queue ?? []).length))
    .map((p) => p.id)
    .join(",")}`;
  useEffect(() => {
    applyQueueRef.current();
  }, [queueKey]);

  /* The long-lived world (renderer, scene, camera, render loop) is built once
     per room. The crowd is the only data-driven part, so it lives in its own
     group that a second effect rebuilds in place — data refetches (30s
     heartbeat, realtime events) never tear down the WebGL context anymore,
     which is what used to hitch the animation every refresh. */
  const sceneRef = useRef<THREE.Scene | null>(null);
  const crowdRef = useRef<THREE.Group | null>(null);
  /* A row that thickened eases to its new size over the next frames. */
  const crowdTickRef = useRef<((now: number) => boolean) | null>(null);
  /* The figures' idle clock — seconds since the scene mounted, stopped
     under reduced motion. */
  const figureTimeRef = useRef({ value: 0 });
  const crowdPrevRef = useRef<{ seats: Seat3D[]; layout: BowlLayout } | null>(null);
  const audienceRef = useRef(audience);
  const backgroundRef = useRef(background);
  const movingRef = useRef(moving);
  const viewerCountRef = useRef(viewerCount);
  /* Who sits where, as the crowd was last built: members by id, and the
     figures with no name (people listening without an account). */
  const seatOfRef = useRef<Map<string, Seat3D>>(new Map());
  const namelessSeatsRef = useRef<Seat3D[]>([]);
  const probeRef = useRef(probe);
  /* Draws the scene again, where it is only a picture. */
  const redrawRef = useRef<(() => void) | null>(null);
  /* The render loop and the effects read the latest props through these
     refs. They are written after every commit — before any effect or
     frame runs — never during render. */
  useLayoutEffect(() => {
    onViewSettledRef.current = onViewSettled;
    queueRef.current = queue ?? [];
    micHolderRef.current = micHolder ?? null;
    micStateRef.current.live = !!micLive;
    applyQueueRef.current = applyQueue;
    audienceRef.current = audience;
    backgroundRef.current = background;
    movingRef.current = moving;
    viewerCountRef.current = viewerCount;
    probeRef.current = probe;
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    /* ── Renderer / scene / camera ──
       Fill rate dominates on weak GPUs: cap the buffer at 1.5× and skip
       MSAA when the display is dense enough to hide jaggies on its own. */
    const dpr = performanceMode ? 1 : Math.min(window.devicePixelRatio, 1.5);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: performanceMode ? false : dpr < 1.5,
        powerPreference: "high-performance",
        /* A picture is copied out a moment after it is drawn. */
        preserveDrawingBuffer: asPicture,
      });
    } catch (e) {
      /* No 3D in this browser at all. A film goes on without it: whoever
         shows the scene as a picture has a still of it to put here. */
      if (!asPicture) throw e;
      console.warn("[scene] no WebGL here: showing a still of the amphitheater");
      host.dataset.drawn = "still";
      return;
    }
    renderer.setPixelRatio(dpr);
    /* ACES filmic tone mapping is most of the difference between "render"
       and "photograph": without it every point light clips linearly to a
       flat orange plateau, which is exactly the cheap look. With it,
       highlights roll off, warm light stays warm as it brightens, and
       the marble's baked bloom reads like exposure instead of paint.
       Custom ShaderMaterials (sky dome, queue portal) skip tone mapping
       by construction, so the night sky keeps its exact tuned values. */
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.55;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    /* As a picture, what is on the page is a copy of each drawing: plain
       pixels, which stay put and cost the page nothing to show again. */
    const picture = asPicture ? document.createElement("canvas") : null;
    const shown = picture ?? renderer.domElement;
    host.appendChild(shown);

    /* Reduced motion is read once per world build: it stills the camera
       breathe, the star twinkle and the stage flicker, leaving the scene
       composed but static. So does being a picture. */
    const stillMotion = asPicture || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const scene = new THREE.Scene();
    /* The gradient dome paints the sky now; the background and fog just
       need to agree with its horizon so the ground melts into it. */
    scene.background = new THREE.Color(SKY.zenith);
    scene.fog = new THREE.FogExp2(SKY.horizon, 0.013);

    /* Two vantages, one camera:
       - audience: high and far, narrow lens — the level, symmetric bowl.
       - speaker: low in the orchestra, eye-level with the screens, open
         sky filling the frame behind them.
       The loop lerps position and look target, so switching views is a
       glide, not a cut. */

    const STAGE_ANCHOR = { y: 5.6, z: 4.2, halfW: 7.6 };
    const anchorC = new THREE.Vector3();
    const anchorE = new THREE.Vector3();
    const anchorG = new THREE.Vector3();
    const at = (v: readonly [number, number, number]) => new THREE.Vector3(v[0], v[1], v[2]);
    const CAMS: Record<AgoraView, { pos: THREE.Vector3; look: THREE.Vector3 }> = {
      audience: { pos: at(VANTAGE.audience.pos), look: at(VANTAGE.audience.look) },
      speaker: { pos: at(VANTAGE.speaker.pos), look: at(VANTAGE.speaker.look) },
    };
    /* Where the camera is headed: the view's vantage. */
    const aim = (): { pos: THREE.Vector3; look: THREE.Vector3 } => CAMS[viewRef.current];
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 300);
    const camPos = aim().pos.clone();
    const camLook = aim().look.clone();
    camera.position.copy(camPos);
    camera.lookAt(camLook);

    /* ── Lights ── */
    scene.add(new THREE.HemisphereLight(0x24344a, 0x0c130c, 0.85));
    /* Down from 0.7 — the moon was most of what made the empty bowl glow
       blue. The seats keep a cool edge; the night keeps the frame. */
    const moon = new THREE.DirectionalLight(0x8ab4ff, 0.55);
    moon.position.set(-24, 38, -20);
    moon.castShadow = true;
    moon.shadow.mapSize.set(1024, 1024);
    moon.shadow.camera.left = moon.shadow.camera.bottom = -45;
    moon.shadow.camera.right = moon.shadow.camera.top = 45;
    scene.add(moon);

    /* ── Build the world ──
       Environment first (sky, ground, platform), then the bowl, then the
       product surfaces. The scaenae frons and the stage torches that used
       to sit between the two are gone: behind the screens there is now
       only open sky. */
    buildGround(scene);
    const starMats = buildSky(scene);
    buildTerraces(scene);
    buildRimLanterns(scene);
    buildSideStairs(scene);
    buildOrchestra(scene);
    const lanternLights = buildClassicStone(scene);
    buildTrees(scene);
    const orchestraGlow = buildOrchestraGlow(scene);
    const [stageGlow] = buildStageGlow(scene);
    const warmLights = [stageGlow, orchestraGlow.light, ...lanternLights];
    /* Speaker queue: slot path + the members group. The mic totem that
       used to stand at the medallion is gone by request, and so is the
       figure of whoever holds the mic: the marble center stays clean.
       What marks the mic now is light (MIC_FOCUS): the ring they stand
       in glows, and the pool warms, while they talk. */
    const micFocus = buildMicFocus(scene);
    let micLit = 0;
    const toSlot = new THREE.Vector3();
    buildQueuePath(scene);
    const queueGroup = new THREE.Group();
    scene.add(queueGroup);
    queueGroupRef.current = queueGroup;
    applyQueueRef.current();

    /* Crowd container — populated (and re-populated) by the crowd effect. */
    const crowd = new THREE.Group();
    scene.add(crowd);
    sceneRef.current = scene;
    crowdRef.current = crowd;

    /* ── Resize ── */
    /* The lens is solved for the frame, not fixed: see lensFor. */
    /* The canvas now spans the whole viewport, including behind the chat
       rail, so the amphitheatre shows through the rail's glass instead of
       the rail being a dark box cut out of the scene.

       Filling the width naively would re-centre the composition on the
       viewport and push the participants behind the chat panel. Instead
       the camera renders an off-axis frustum: the projection is built for
       a virtual image wider than the canvas, and `setViewOffset` selects
       the window of it that lands on screen. The optical axis stays over
       the middle of the *main column*, so the framing is exactly what it
       was — the extra width is pure bleed behind the rail. */
    let sized = { w: 0, h: 0, mainW: 0 };
    const resize = () => {
      /* Out of sight (the room hidden under the call's card) there is no
         size to take: keep the picture as it was. Coming back at the same
         size is no change at all — resizing would clear the canvas, and
         the room would grow back out of the card with a blank stage. */
      if (!host.clientWidth || !host.clientHeight) return;
      const w = host.clientWidth;
      const h = host.clientHeight;
      /* The host is fixed to the viewport; its parent (.ag-theater) still
         measures the main column, which is what the shot is composed for. */
      const mainW = host.parentElement?.clientWidth || w;
      if (w === sized.w && h === sized.h && mainW === sized.mainW) return;
      /* Only a new canvas size resizes the renderer. Sizing it throws its
         picture away and allocates a fresh one, even at the same size, and
         the chat rail sliding in or out changes the main column on every
         frame of the slide: the shot re-frames (below) each frame, the
         canvas must not be rebuilt each frame. */
      const canvasSized = w !== sized.w || h !== sized.h;
      sized = { w, h, mainW };
      const railW = Math.max(0, w - mainW);
      /* Widening by the rail on the far side keeps world x=0 at the main
         column's centre once the offset window is applied. */
      const virtualW = w + railW;

      if (canvasSized) renderer.setSize(w, h, false);
      camera.aspect = virtualW / h;

      /* Framing is solved against the main column, not the canvas — the
         panels have to fit the part of the screen the viewer is actually
         watching, not the part hidden behind chat. */
      const mainAspect = mainW / h;
      camera.fov = lensFor(mainAspect);

      /* railW is 0 when the layout stacks (the rail moves below the
         stage), which makes this the identity transform. */
      camera.setViewOffset(virtualW, h, railW, 0, w, h);
      camera.updateProjectionMatrix();
      redrawRef.current?.();
    };
    resize();
    /* Watch BOTH boxes. The canvas host is fixed to the viewport, so its
       size only changes when the window does — collapsing the chat rail
       never touches it. What does change is the main column (the host's
       parent), and that is what the shot is framed against: when the rail
       folds away the column widens, the camera re-fits, and the panels
       travel out into the reclaimed space. Observing only the host meant
       that recompute never fired and the composition sat still. */
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    if (host.parentElement) observer.observe(host.parentElement);

    /* ── Animate: torch flicker, camera glide + vertical breathing ──
       The camera glide uses exponential damping scaled by real frame time,
       so it moves at the same speed on a 60Hz laptop, a 120Hz display, or
       through a dropped-frame stutter — the fixed 0.045/frame lerp it
       replaces ran twice as fast at 120Hz and jerked when frames dropped. */
    /* Where a person is drawn, for what is drawn over them: the top of
       their head in the picture as it was last drawn. Someone waiting in
       the aisle is where they stand; a member is in their seat; someone
       with no account is given one of the nameless figures, the same
       one each time. Nobody else (a host or speaker is on the stage,
       not in the bowl), and nobody behind the camera or off the
       picture. */
    const headAt = new THREE.Vector3();
    const feetAt = new THREE.Vector3();
    /* On its way between the two vantages (the same half a unit that
       counts as having arrived, below). */
    const onTheMove = () => camPos.distanceToSquared(aim().pos) > 0.25;
    const locate = (id: string, out: Spot): boolean => {
      /* Only the bowl at rest: see CrowdProbe. Nor while the scene is a
         backdrop behind a gallery of windows or the call's small card. */
      if (viewRef.current !== "audience" || backgroundRef.current || onTheMove()) return false;
      const standing = id === STAGE_SPOT ? undefined : queueMembersRef.current.get(id);
      if (id === STAGE_SPOT) {
        feetAt.set(0, 0.17, 0);
        headAt.set(0, 1.87, 0);
      } else if (standing) {
        feetAt.copy(standing.position);
        headAt.copy(standing.position);
        headAt.y += 1.54;
      } else {
        const nameless = namelessSeatsRef.current;
        const seat = seatOfRef.current.get(id) ?? (nameless.length && isGuest(id) ? nameless[hashString(id) % nameless.length] : undefined);
        if (!seat) return false;
        // The figure sits on the cushion's top; its head ends 1.4 above that.
        feetAt.set(seat.x, seat.y + 0.32 * seat.scale, seat.z);
        headAt.set(seat.x, seat.y + (0.32 + 1.4) * seat.scale, seat.z);
      }
      headAt.project(camera);
      if (headAt.z < -1 || headAt.z > 1 || Math.abs(headAt.x) > 1 || Math.abs(headAt.y) > 1) return false;
      feetAt.project(camera);
      out.x = headAt.x * 0.5 + 0.5;
      out.y = 0.5 - headAt.y * 0.5;
      out.size = Math.abs(headAt.y - feetAt.y) * 0.5;
      return true;
    };
    const probed = probeRef.current;
    if (probed) {
      probed.locate = locate;
      probed.moving = onTheMove;
      probed.frame = () => host.getBoundingClientRect();
    }

    let raf = 0;
    const t0 = performance.now();
    let lastFrame = t0;
    const DAMP = 2.8; // ≈ the old 0.045/frame feel at 60fps

    /* Adaptive quality: if a device can't hold ~45fps over a ~3s window,
       step down once per window — first the glass frosting, then a 1×
       buffer, then shadows off. Steps are one-way; a machine that
       struggled once will struggle again, and oscillating quality is
       worse than stable-but-plainer.

       performanceMode (the egress compositor's software WebGL) starts at
       the floor: 1× buffer, no shadows — set at renderer init. */
    let quality = performanceMode ? 0 : 3;
    /* The pixel ratio the page is drawn at (the ladder's first rung
       lowers it); the card's window draws lower still (below). */
    let pageRatio = dpr;
    let frameAcc = 0;
    let frameN = 0;
    /* The floor under the floor: a machine that can't hold 24 fps with
       the buffer at 1× and the shadows off (a browser drawing WebGL in
       software) draws four frames a second from then on. The bowl barely
       moves; the CPU goes back to the call. */
    let still = false;
    let lastDraw = t0;
    /* When the room last moved, and whether it is being drawn small (both
       below). */
    let lastMoving = -Infinity;
    let small = false;
    /* The stage anchor as last written to the anchored panes (see below). */
    let castEl: HTMLElement | null = null;
    let wroteAx = NaN, wroteGy = NaN, wroteScale = NaN;
    /* The 4 fps floor is for a browser drawing WebGL in software (and the
       recorder). A real graphics card never goes that low: one bad stretch
       (another heavy tab, a hot laptop) used to leave an M3 at 4 fps for
       the rest of the room, every glide a crawl. */
    const canStill = performanceMode || softwareWebGL();
    const stepDown = () => {
      if (quality <= 0 && !canStill) return;
      quality -= 1;
      /* The first rung used to kill the holo panels' transmission; the
         panels are gone (video is DOM now — see AgoraStage), so the
         ladder starts at the pixel-ratio drop. */
      if (quality === 2) {
        pageRatio = 1;
      } else if (quality < 0) {
        still = true;
      } else {
        renderer.shadowMap.enabled = false;
        scene.traverse((o) => {
          const mat = (o as THREE.Mesh).material;
          if (!mat) return;
          (Array.isArray(mat) ? mat : [mat]).forEach((m) => (m.needsUpdate = true));
        });
      }
    };

    const animate = () => {
      if (!asPicture) raf = requestAnimationFrame(animate);
      const now = performance.now();
      const tickDt = Math.min((now - lastFrame) / 1000, 0.1); // clamp tab-return spikes
      lastFrame = now;
      const t = (now - t0) / 1000;
      /* Judged only after the first seconds: shaders compiling, video
         starting and the page settling hitch every machine once, and a
         step down is for good. */
      if (!asPicture && quality >= 0 && now - t0 > 6000) {
        frameAcc += tickDt;
        frameN += 1;
        if (frameAcc >= 3) {
          const fps = frameN / frameAcc;
          if (quality > 0 ? fps < 45 : fps < 24) stepDown();
          frameAcc = 0;
          frameN = 0;
        }
      }
      /* Frames nobody needs: under a flat layout, or minimized to the call
         card's window, the scene is a backdrop (15 fps); on a machine that
         has stepped all the way down, 4 fps. On the stage it draws every
         frame: a 30 fps cap at rest was tried and read as stutter. A glide
         between vantages draws every frame too, backdrop or not (the floor
         keeps its 4), and so does the moment after the room moves into the
         card or out of it: the browser rebuilds the page's layers as the
         room lands (and as the page underneath is let go), which can drop
         the scene's picture until its next draw — a backdrop's next draw
         was 66 ms away, and that blank was the skip as the window landed.
         The wait is a few ms short of its interval, because frame times
         jitter: a wait of exactly 4 frames sometimes lands on the 5th, and
         the rhythm goes 4-5-4, a visible hitch. */
      if (movingRef.current) lastMoving = now;
      const gliding = camPos.distanceToSquared(aim().pos) > 0.01;
      const settling = now - lastMoving < 400;
      const budget = still ? 250 : backgroundRef.current && !settling && !gliding ? 66 : 0;
      if (budget && now - lastDraw < budget - 8) return;
      /* Drawn at about the size it is seen. On its way into the call
         card's window the room passes 40% of its size early, while it moves
         too fast for a change of sharpness to show; from there the scene
         is drawn at 0.6 of a pixel per point (a sixth of the pixels on a
         sharp screen), and at the page's ratio again once it passes half
         size on the way back out. (Switched at the landing instead, the
         sharpness changed at once in a window at rest.) Read before this
         frame writes anything to the page, so it forces no extra layout. */
      if (movingRef.current || backgroundRef.current) {
        const el = renderer.domElement;
        const seen = el.clientWidth ? el.getBoundingClientRect().width / el.clientWidth : 1;
        if (seen < 0.4) small = true;
        else if (seen > 0.5) small = false;
      } else {
        small = false;
      }
      /* Motion runs on the time since the last drawn frame. It used the
         last tick's time instead, so whenever frames were skipped a glide
         crawled: a quarter speed behind the gallery, a fifteenth at the
         4 fps floor ("slow motion when switching views"). */
      const dt = Math.min((now - lastDraw) / 1000, 0.3);
      lastDraw = now;
      if (crowdTickRef.current?.(now)) crowdTickRef.current = null;
      if (!stillMotion) {
        figureTimeRef.current.value = t;
        /* A slow breath in the warm pool, an order of magnitude calmer
           than the old torch flicker (0.9s vs 9s harmonics). */
        warmLights.forEach((light, i) => {
          const { base, flick } = light.userData as { base: number; flick: number };
          light.intensity = base + Math.sin(t * 0.9 + i * 2.4) * flick;
        });
        rimGlow.value = RIM.strength * (1 + Math.sin(t * 0.7) * RIM.breath);
        micLit = easeMicFocus(micLit, micFocusWanted(micStateRef.current), dt);
        stageGlow.intensity *= 1 + MIC_FOCUS.lift * micLit;
        /* Twinkle: each layer breathes on its own long period, and the
           amplitude is a tenth of base opacity — visible only if you stare
           at one star and wait. */
        starMats.forEach((m, i) => {
          const base = (m.userData as { base: number }).base;
          const period = STARS.twinklePeriods[i % STARS.twinklePeriods.length];
          m.opacity = base * (1 + Math.sin((t / period) * Math.PI * 2) * STARS.twinkleAmount);
        });
      }
      const target = aim();
      const k = 1 - Math.exp(-DAMP * dt);
      camPos.lerp(target.pos, k);
      camLook.lerp(target.look, k);
      /* Announce arrival once per vantage: the exponential glide never
         mathematically lands, so "close enough to be still" is arrival. */
      if (camPos.distanceTo(target.pos) < 0.5 && settledNotifiedRef.current !== viewRef.current) {
        settledNotifiedRef.current = viewRef.current;
        onViewSettledRef.current?.(viewRef.current);
      }
      camera.position.copy(camPos);
      if (!stillMotion) camera.position.y += Math.sin(t * 0.07) * 0.35;
      camera.lookAt(camLook);

      anchorC.set(0, STAGE_ANCHOR.y, STAGE_ANCHOR.z).project(camera);
      anchorE.set(STAGE_ANCHOR.halfW, STAGE_ANCHOR.y, STAGE_ANCHOR.z).project(camera);

      anchorG.set(0, 0.17, STAGE_ANCHOR.z).project(camera);
      if (anchorC.z < 1) {
        const ax = (anchorC.x * 0.5 + 0.5) * window.innerWidth;
        const gy = (1 - (anchorG.y * 0.5 + 0.5)) * window.innerHeight;
        const ex = (anchorE.x * 0.5 + 0.5) * window.innerWidth;

        const scale = Math.min(1.5, Math.max(0.12, (Math.abs(ex - ax) * 2) / 1000));

        /* The panes that stand on the stage (.ag-cast--anchored) are the
           only thing that reads the anchor, so it's written on them, not
           the root: a change on the root restyled the whole page every
           frame. Only when they're showing, and only when it has moved:
           at rest the camera's slow bob moves it well under a pixel a
           frame. A newly mounted pane gets it at once. */
        if (!castEl?.isConnected || !castEl.classList.contains("ag-cast--anchored")) {
          castEl = document.querySelector<HTMLElement>(".ag-cast--anchored");
          wroteAx = NaN;
        }
        if (
          castEl &&
          (Number.isNaN(wroteAx) || Math.abs(ax - wroteAx) >= 0.25 ||
            Math.abs(gy - wroteGy) >= 0.25 || Math.abs(scale - wroteScale) >= 0.0005)
        ) {
          wroteAx = ax; wroteGy = gy; wroteScale = scale;
          castEl.style.setProperty("--ag-anchor-x", `${ax.toFixed(1)}px`);
          castEl.style.setProperty("--ag-anchor-ground", `${gy.toFixed(1)}px`);
          castEl.style.setProperty("--ag-anchor-scale", scale.toFixed(4));
        }
      }
      /* Speaker queue: everyone walks to their place when the line moves
         up (a pace and the lift of a step: walkFrame), where it used to
         slide; under reduced motion it still slides. Spawn glows fade. */
      const slideK = 1 - Math.exp(-6 * dt);
      queueGroupRef.current?.children.forEach((g) => {
        const target = g.userData.target as THREE.Vector3 | undefined;
        if (target && stillMotion) g.position.lerp(target, slideK);
        else if (target) {
          /* Where they are on the floor, apart from the lift of a step. */
          const at = (g.userData.at ??= g.position.clone()) as THREE.Vector3;
          const left = toSlot.subVectors(target, at).length();
          const walk = walkFrame(left, (g.userData.walked as number | undefined) ?? 0, dt);
          if (left > 1e-3) at.addScaledVector(toSlot, walk.step / left);
          g.userData.walked = left > 1e-3 ? ((g.userData.walked as number | undefined) ?? 0) + walk.step : 0;
          g.position.set(at.x, at.y + walk.lift, at.z);
          g.rotation.z = walk.rock;
        }
        const glow = g.userData.spawnGlow as THREE.Mesh | undefined;
        if (glow) {
          const age = (performance.now() - (g.userData.spawnAt as number)) / 1000;
          const m = glow.material as THREE.MeshBasicMaterial;
          m.opacity = Math.max(0, 0.85 * (1 - age / 0.6));
          if (m.opacity === 0) {
            g.remove(glow);
            glow.geometry.dispose();
            m.dispose();
            delete g.userData.spawnGlow;
          }
        }
      });
      /* The mic spot: its ring is lit as far as micLit says, with a slow
         breath while they talk. Under reduced motion it is on or off, and
         the pool (which does not breathe then either) warms with it. */
      if (stillMotion) {
        micLit = micFocusWanted(micStateRef.current);
        stageGlow.intensity = STAGE_LIGHT.intensity * (1 + MIC_FOCUS.lift * micLit);
      }
      const breath = stillMotion || !micStateRef.current.live ? 0 : Math.sin(t * 2.2) * MIC_FOCUS.breath;
      micFocus.material.opacity = MIC_FOCUS.opacity * micLit * (1 + breath);
      micFocus.visible = micFocus.material.opacity > 0.004;

      orchestraGlow.embers.visible = viewRef.current === "audience";
      /* The resolution chosen above, set just before a draw: resizing
         clears the canvas, and it is never shown cleared. */
      const ratio = small ? Math.min(pageRatio, 0.6) : pageRatio;
      if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
      renderer.render(scene, camera);
      if (picture) copyWhenDrawn(picture);
    };
    /* The drawing goes on after `render` has returned, and to copy it out
       before it is done would hold the whole page up until it was: a
       second and a half in software, the captions stuck. So it is asked
       after, and copied once it is there. */
    let copying = 0;
    const copyWhenDrawn = (to: HTMLCanvasElement) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const done = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const look = () => {
        if (done && gl.clientWaitSync(done, 0, 0) === gl.TIMEOUT_EXPIRED) {
          copying = window.setTimeout(look, PICTURE_CHECK_MS);
          return;
        }
        gl.deleteSync(done);
        to.width = renderer.domElement.width;
        to.height = renderer.domElement.height;
        to.getContext("2d")?.drawImage(renderer.domElement, 0, 0);
        host.dataset.drawn = "scene";
      };
      window.clearTimeout(copying);
      copying = window.setTimeout(look, PICTURE_CHECK_MS);
    };
    /* As a picture: drawn when something in it changes, and never twice
       in a short while, however fast people come and go. The first waits
       for the seats to be filled (the crowd effect below, this same
       moment). */
    let due = 0;
    let drewAt = -Infinity;
    if (asPicture) {
      redrawRef.current = () => {
        if (due) return;
        due = window.setTimeout(() => {
          due = 0;
          drewAt = performance.now();
          animate();
        }, Math.max(0, drewAt + PICTURE_GAP_MS - performance.now()));
      };
      redrawRef.current();
    } else {
      animate();
    }

    /* ── Teardown ── */
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(due);
      window.clearTimeout(copying);
      redrawRef.current = null;
      if (probed?.locate === locate) probed.locate = probed.moving = probed.frame = null;
      observer.disconnect();
      queueGroupRef.current = null;
      queueMembersRef.current.clear();
      sceneRef.current = null;
      crowdRef.current = null;
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => m.dispose());
        }
      });
      renderer.dispose();
      host.removeChild(shown);
      delete host.dataset.drawn;
    };
  }, [roomId]);

  /* ── Crowd occupancy — rebuilds only its own group, keyed by content so
     identical refetches (new array, same people) are complete no-ops. ── */
  const crowdKey = `${roomId}|${viewerCount}|${audience.map((a) => a.id).join(",")}`;
  useEffect(() => {
    const crowd = crowdRef.current;
    if (!crowd) return;

    // Dispose the previous crowd's GPU resources before repopulating.
    crowd.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => m.dispose());
      } else if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose();
        obj.material.dispose();
      }
    });
    crowd.clear();
    crowdTickRef.current = null;

    /* Occupancy: the whole bowl tightens together — more rows on each
       step, then smaller chairs — until everyone fits, and fills front
       and centre first. */
    const people = audienceRef.current;
    const count = Math.max(viewerCountRef.current, people.length);
    const layout = layoutFor(count);
    const seats = generateSeats(layout);
    const take = seatTaker(seats);
    const occupancy = new Map<number, SeatedPerson | number>();
    const seatOf = new Map<string, Seat3D>();
    const namelessSeats: Seat3D[] = [];
    people.forEach((person, i) => {
      const idx = take(i % 2 === 0 ? "pro" : "con");
      if (idx !== undefined) {
        occupancy.set(idx, person);
        seatOf.set(person.id, seats[idx]);
      }
    });
    const remaining = Math.max(0, count - people.length);
    for (let i = 0; i < remaining; i++) {
      const idx = take(i % 2 === 0 ? "pro" : "con");
      if (idx === undefined) break;
      occupancy.set(idx, i);
      namelessSeats.push(seats[idx]);
    }
    /* Who has just sat down, against who was here at the last draw:
       they rise into their seats. Not where every frame is counted (the
       recorder's browser, a machine drawing in software), nor for anyone
       who asked for less motion, nor behind a gallery of windows. */
    const plain =
      performanceMode || asPicture || backgroundRef.current || softwareWebGL() || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fresh = plain
      ? new Set<number>()
      : arrivals(occupancy, crowdPrevRef.current ? { ids: new Set(seatOfRef.current.keys()), nameless: namelessSeatsRef.current.length } : null);
    seatOfRef.current = seatOf;
    namelessSeatsRef.current = namelessSeats;

    crowdTickRef.current = buildChairsAndCrowd(crowd, seats, occupancy, figureTimeRef.current, asPicture ? null : crowdPrevRef.current, fresh);
    crowdPrevRef.current = { seats, layout };
    /* Nobody is dropped at the door: past every seat, the rest stand. */
    const extra = count - seats.length;
    if (extra > 0) {
      buildCrowdField(crowd, extra, hashString(roomId));
      buildCountLabel(crowd, extra);
    }
    redrawRef.current?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crowdKey]);

  return <div ref={hostRef} className="ag-scene3d" />;
}
