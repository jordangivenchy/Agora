/* Is this person talking? The arithmetic behind the ring around a person
   in a call, kept apart so it can be tested.

   The ring was first a switch thrown by the call server's list of who is
   speaking, which arrives a few times a second and half a second late.
   Then (2026-12-10, morning) it followed loudness itself: wider when
   louder, frame by frame. That wobbled, lit on a keyboard, and each
   viewer worked it out alone, so two people could see different rings
   (Jordan, the same day: "discords is like way better").

   Discord's ring is a switch, and the switch is thrown where the sound
   is made: the speaker's own app decides "I am talking" (the same
   decision that sends or holds back their audio) and tells everyone
   over the call's signalling. This is that decision. One gate per
   microphone: speech has to rise clearly over the quiet of that room,
   hold for a few hundredths of a second (a click does not), and the
   ring then stays up through the gaps between words. useVoiceOutlines
   runs it and passes the answer round. */

export const GATE = {
  /** Never quieter than this counts as speech, however silent the room. */
  onDb: -44,
  offDb: -50,
  /** …and never less than this far over the room's own quiet. */
  overFloorOn: 12,
  overFloorOff: 7,
  /** Loud for this long, unbroken, before it counts as a voice: a click
      or a key is shorter. It takes that much to bring the ring up, and
      that much again to keep it up (so typing can't hold up a ring that
      speech raised). */
  onMs: 55,
  /** This long with no voice before it goes: the gap between two words is not. */
  holdMs: 400,
  floorMin: -85,
  floorMax: -38,
  /** The room's quiet is the quietest it has been lately: speech dips to
      it between words, a fan or a fridge never leaves it. Looked for
      over one to two of these windows… */
  floorWindowMs: 800,
  /** …found fast when it gets quieter, and given up slowly when it gets
      louder, so one long vowel doesn't pass for the room. */
  floorFallMs: 200,
  floorRiseDbPerS: 10,
} as const;

const SILENT_DB = -100;
/** At or under this there is no sound at all: a track that has not
    started, a muted one, the nothing a noise filter leaves between
    words. No room is this quiet, so it teaches nothing about the room. */
const NO_SOUND_DB = -95;

/** Loudness in dB (0 = as loud as a signal gets) from an RMS of -1..1 samples. */
export function dbOfRms(rms: number): number {
  if (!(rms > 0)) return SILENT_DB;
  return Math.max(SILENT_DB, Math.min(0, 20 * Math.log10(rms)));
}

/** The same from a block of samples. */
export function dbOf(samples: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return dbOfRms(Math.sqrt(sum / (samples.length || 1)));
}

/** One microphone's gate. Feed it the loudness of each stretch of sound,
    in order; `talking` is the ring. */
export class VoiceGate {
  talking = false;
  /** How quiet this room is when nobody speaks, as far as heard, in dB. */
  floor: number = GATE.floorMin;
  private begun = false;
  private lowNow = 0;
  private lowBefore = 0;
  private windowMs = 0;
  private loudMs = 0;
  private quietMs = 0;

  /** `db` is how loud the last `dtMs` were. Where the loudness was read
      from less than all of that time (a reading once a frame covers only
      the last fiftieth of a second, however late the frame), `heardMs`
      says how much: sound is only credited for as long as it was heard. */
  step(db: number, dtMs: number, heardMs: number = dtMs): boolean {
    const dt = Math.max(0, dtMs);
    const level = Math.max(SILENT_DB, Math.min(0, db));

    if (level > NO_SOUND_DB) {
      /* The first sound of all. Under the least a voice can be, it is the
         room itself, and the gate starts out knowing so (a fan never
         rings, not even at first). Louder, it may be a voice: the room is
         taken to be quiet until the sound proves otherwise. */
      if (!this.begun) {
        this.begun = true;
        this.lowNow = this.lowBefore = level;
        this.floor = level < GATE.onDb ? level : GATE.onDb - GATE.overFloorOn;
      }
      /* The quietest of the last window or two. */
      if (level < this.lowNow) this.lowNow = level;
      if ((this.windowMs += dt) >= GATE.floorWindowMs) {
        this.lowBefore = this.lowNow;
        this.lowNow = level;
        this.windowMs = 0;
      }
      const quietest = Math.min(this.lowNow, this.lowBefore);
      if (quietest < this.floor) this.floor += (quietest - this.floor) * (1 - Math.exp(-dt / GATE.floorFallMs));
      else this.floor += Math.min(quietest - this.floor, (GATE.floorRiseDbPerS * dt) / 1000);
      this.floor = Math.max(GATE.floorMin, Math.min(GATE.floorMax, this.floor));
    }

    const on = Math.max(GATE.onDb, this.floor + GATE.overFloorOn);
    const off = Math.max(GATE.offDb, this.floor + GATE.overFloorOff);

    /* A voice is an unbroken stretch of loudness, not an instant of it. */
    this.loudMs = level >= (this.talking ? off : on) ? this.loudMs + Math.max(0, Math.min(dt, heardMs)) : 0;
    const voice = this.loudMs >= GATE.onMs;
    if (!this.talking) {
      if (voice) {
        this.talking = true;
        this.quietMs = 0;
      }
    } else if (voice) {
      this.quietMs = 0;
    } else if ((this.quietMs += dt) >= GATE.holdMs) {
      this.talking = false;
      this.loudMs = 0;
    }
    return this.talking;
  }

  /** The microphone was muted: the word in progress is forgotten. What
      was learned of the room is kept; it is the same room. */
  reset(): void {
    this.talking = false;
    this.loudMs = 0;
    this.quietMs = 0;
  }
}

/* ── What a speaker's browser tells the others ─────────────────────── */

/** 1 talking, 0 quiet, -1 "I can't tell just now, judge for yourselves"
    (this page is hidden and can't listen to its own microphone). */
export type TalkState = 1 | 0 | -1;
export type TalkMsg = { t: "talk"; s: TalkState };

/** How often the state is said again while nothing changes: a late
    joiner learns it, and a lost packet is made good. */
export const SAY_AGAIN_TALKING_MS = 2000;
export const SAY_AGAIN_QUIET_MS = 5000;
/** How long a speaker's word stands with nothing new from them. After
    that each viewer goes back to judging the sound for themselves. */
export const TALKING_STANDS_MS = 5000;
export const QUIET_STANDS_MS = 12000;

export function readTalk(msg: unknown): TalkState | null {
  if (!msg || typeof msg !== "object") return null;
  const m = msg as { t?: unknown; s?: unknown };
  if (m.t !== "talk") return null;
  return m.s === 1 || m.s === 0 || m.s === -1 ? m.s : null;
}

/** What one speaker last said about themselves, as a viewer holds it. */
export type Heard = { s: 1 | 0; at: number; sid: string };

/** Does their word still stand? `sid` is this stay in the call: someone
    back on another device has said nothing yet. */
export function stands(heard: Heard | undefined, sid: string, now: number): heard is Heard {
  if (!heard || heard.sid !== sid) return false;
  return now - heard.at < (heard.s ? TALKING_STANDS_MS : QUIET_STANDS_MS);
}

/** Should an element marked `data-voice="<identity> [<identity>…]"` wear
    the ring: is any of its people talking? */
export function anyTalking(ids: string, talking: ReadonlySet<string>): boolean {
  for (const id of ids.split(" ")) if (id && talking.has(id)) return true;
  return false;
}
