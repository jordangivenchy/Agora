/* ── Agora environment design tokens ─────────────────────────────────
   Every colour and dimension the *environment* uses, in one place, so the
   night/ground/platform look can be tuned without reading the geometry.

   The scene deliberately keeps two identities:
   - `speaker` — a modern digital forum under the stars. Open sky behind
     the participant screens, a shallow stone hint underfoot.
   - `audience` — the amphitheatre proper: terraces, crowd, queue. That
     bowl is unchanged; these tokens only govern the shared environment
     and the stage area both cameras look at.

   The glass values here and `.ag-switch-view` in agora.css share the same
   translucent-navy treatment, so the WebGL screens and what's left of the
   HTML controls read as one system. */

export const SKY = {
  /** Straight overhead — near-black with a blue undertone. */
  zenith: 0x05070f,
  /** At the horizon, so ground and sky meet without a hard seam. */
  horizon: 0x0d1526,
  /** Dome radius; comfortably outside the terraces and the tree ring. */
  radius: 150,
} as const;

/* Three sparse star layers instead of one uniform field: a few bright
   ones carry the eye, the faint majority give depth. Counts stay low —
   the field should read as sparse, never as a Milky Way texture. */
export const STARS = {
  layers: [
    { count: 130, size: 1.0, opacity: 0.95, color: 0xe6ecff },
    { count: 300, size: 0.62, opacity: 0.7, color: 0xbfd0ff },
    { count: 460, size: 0.4, opacity: 0.42, color: 0x9fb2e0 },
  ],
  /** Twinkle amplitude as a fraction of base opacity — deliberately tiny. */
  twinkleAmount: 0.12,
  /** Seconds per twinkle cycle, per layer. Long and out of phase. */
  twinklePeriods: [17, 23, 31],
} as const;

export const GROUND = {
  /** Lit olive directly under the discussion area. */
  lit: "#1b2a1c",
  /** Mid falloff. */
  mid: "#101a12",
  /** Far edge — effectively the night itself. */
  far: "#070b09",
  /** Far enough out that its edge is lost in the fog from every vantage,
      a tall phone frame looking down from the seats included; inside
      the sky dome (SKY.radius). */
  radius: 140,
  /** Radial-gradient texture resolution. One 512² canvas, no tiling. */
  textureSize: 512,
} as const;

/* Marble Agora — the discussion floor as one flat circular tablet of
   pale marble slabs, photoreal-leaning: the slab pattern, the veining,
   the joints and the warm center light are all BAKED into a procedural
   texture at build time (see buildClassicStone), because that soft
   lit-from-within look is a global-illumination effect no real-time
   point light can produce. Real lights still add the pools and flicker
   on top. */
export const STONE = {
  /** Main tablet: radius and the (flat, low) top height. MIC_POS.y in
      queueLayout must equal topY — the mic stands on this surface. */
  radius: 7.0,
  topY: 0.17,
  /** Outer step ring beneath the tablet's edge. */
  stepRadius: 7.55,
  stepRise: 0.085,
  /** How far out the slabs reach, as a share of the tablet's radius;
      past it is the dark edge band. (The texture bake's 0.985.) */
  slabShare: 0.985,
  /** The ring inlaid around the mic spot, as a share of the tablet's
      radius: the first joint ring of the slab layout, so the inlay sits
      where a joint already runs. The worn path ends at it. */
  micRing: 0.13,
  /** Marble palette, HSL-ish anchors used by the texture bake. */
  sideColor: 0x6a6355,
  stepColor: 0x847c6c,
  /** How much the baked-light albedo self-illuminates. This is the "GI"
      dial: 0 = floor only visible where real lights reach; 0.5 = glows
      like a screenshot regardless of scene light. */
  emissive: 0.42,
  /** Perimeter lanterns. */
  lanternPost: 0x241f18,
  lanternFlame: 0xffc985,
  lanternLight: 0xffb570,
  /** Grass-and-rock fringe around the rim. */
  grass: 0x16281a,
  rockDark: 0x3a362e,
  rockPale: 0x5e584c,
} as const;

/* Cool night + one small warm pool at the centre. No torches, no lamps —
   the light has no visible source, which is what keeps it from reading as
   a video-game scene. */
export const STAGE_LIGHT = {
  color: 0xffb570,
  intensity: 26,
  distance: 22,
  decay: 1.9,
  position: { x: 0, y: 2.4, z: -1.2 },
  /** Flicker amplitude. Near-still; a warm pool, not a campfire. */
  flicker: 1.4,
} as const;

/* The person at the mic as the room's focus, with nothing added to the
   stage but light: while they are talking the pool over the mic spot
   warms, and the bronze ring they stand in glows. Someone holding the
   mic in silence keeps a faint ring; an empty mic has none. */
export const MIC_FOCUS = {
  /** How much brighter the pool is while they talk, as a share of itself. */
  lift: 0.18,
  /** The ring for someone holding the mic and not talking, against talking. */
  held: 0.3,
  color: 0xffb060,
  /** The ring's glow at its strongest. More than this and the middle of
      the marble, which the pool already lights hard, goes white. */
  opacity: 0.42,
  /** How far its soft edge reaches, against the bronze ring's own radius. */
  reach: 1.7,
  /** Up fast (a word should light it), down slowly (a breath should not put it out): per second. */
  warm: 7,
  cool: 1.8,
  /** A slow breath while talking, as a share of the glow. */
  breath: 0.12,
} as const;

/* The upper rows, lit. The warm pool at the centre reaches the first
   few rows and stops; above them the bowl was a dark slope, and the top
   of the amphitheater was lost against the night. A row of the stage's
   own lanterns now stands along the top of the back wall, and their
   light comes down over the rows under them, strongest at the top and
   gone by the middle, where the stage's glow takes over. Two warm places
   with a cooler band between them is what makes the bowl read as a bowl.

   The lanterns are drawn; their light is not twenty more lights. It is
   one sum in the stone's, the seats' and the figures' own shading: how
   far a spot is from the line of lanterns, and whether it faces it
   (AgoraScene3D `rimLit`). It costs a frame about what one light does,
   which is what the recorder's browser, drawing without a graphics
   card, can afford. */
export const RIM = {
  /** Lanterns along the top of the wall, first to last, in degrees round
      the bowl (90 is the middle of the back). */
  count: 20,
  from: 14,
  to: 166,
  /** How far above the wall's top the light is taken to come from. */
  lift: 1.0,
  color: 0xffbf80,
  /** How bright, at a spot right under a lantern and facing it. */
  strength: 2.2,
  /** How far the light carries before it is gone, in world units: from
      the top row down to the second, where little of it is left. Long,
      so there is no dark trough half way down between this light and
      the stage's. */
  reach: 20,
  /** What a surface facing away still gets, as a share: the stone under
      the lanterns throws some of it back, so a face is not a silhouette. */
  wrap: 0.38,
  /** How much darker the stone is half way between two lanterns than
      under one, close to the wall: pools, not a strip. */
  bead: 0.34,
  /** A lantern here against one of the stage's: they are seen from much
      further off. */
  size: 1.7,
  /** How wide the soft glow round a flame is, in world units. */
  halo: 4.2,
  /** A slow breath in all of them together, as a share. */
  breath: 0.05,
} as const;

/** Where the wall's lanterns stand, in degrees: evenly spaced, the same
    on both sides of the middle (lanternRing.test). */
export const RIM_ANGLES: readonly number[] = Array.from(
  { length: RIM.count },
  (_, i) => RIM.from + (i * (RIM.to - RIM.from)) / (RIM.count - 1)
);

/* The line stepping forward: a pace, and the small lift and rock of a
   step, in place of a slide. */
export const QUEUE_WALK = {
  /** World units a second. A place in line is 1.3 apart: under a second. */
  speed: 1.7,
  /** One step's length. */
  stride: 0.42,
  /** How high a step lifts the figure, and how far it rocks (radians). */
  lift: 0.07,
  rock: 0.06,
} as const;

/* Someone taking a seat: their figure rises into it and comes up out of
   the dark over this long, and does not pop. */
export const ARRIVAL = {
  ms: 650,
  /** The size it starts at, against full. */
  from: 0.5,
  /** How dark it starts, against its own colour. */
  dim: 0.12,
} as const;


/* Vertical breathing room so the screens float clear of the platform
   rather than sitting on it (brief §8). */
export const SCREEN = {
  /* Lowered from 7.9 when the scene went full-bleed: the canvas grew
     upward behind the topbar, which pushed the panels into it. */
  y: 7.1,
  z: 8.4,
  spreadX: 8.1,
} as const;

/* Lantern ring around the stage: 10 fixtures, one every 36°, a complete
   uniform circle at a single radius. Generated (never hand-listed) and
   unit-tested for uniformity — hand-tuned lists drifted off-axis twice
   and read as unevenly placed lights from the audience seats. */
export const LANTERN_ANGLES: readonly number[] = Array.from({ length: 10 }, (_, i) => i * 36);
