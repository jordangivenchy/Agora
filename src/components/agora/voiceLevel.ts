/* How loud a voice is, as the outline around a person in a call draws it.

   The outline used to be a switch: on while the call server listed
   someone as speaking, a list that arrives a few times a second and half
   a second late, so the ring came on after the first words and sat there
   after the last (Jordan, 2026-12-10: "mic reactive moving outlines"
   was the first thing in a call that didn't really work). Now it is the
   voice itself: the loudness of each person's microphone, read from the
   sound as it plays (useVoiceOutlines), widens their ring frame by
   frame. This file is the arithmetic, kept apart so it can be tested. */

/** Quieter than this draws nothing; this loud is a full ring. Speech
    through a call's gain control sits around -35 to -18 dB. */
export const VOICE_FLOOR_DB = -52;
export const VOICE_CEIL_DB = -18;

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

/** 0..1 from a block of samples (-1..1), by loudness, the way it is heard. */
export function levelOf(samples: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = Math.sqrt(sum / (samples.length || 1));
  if (!(rms > 0)) return 0;
  return clamp01((20 * Math.log10(rms) - VOICE_FLOOR_DB) / (VOICE_CEIL_DB - VOICE_FLOOR_DB));
}

/** The call server's own figure for someone, on the same scale: what
    the ring falls back to where the sound can't be read (an iPhone, a
    browser that hands over silence). Coarse and late, but it moves. */
export function levelOfReported(audioLevel: number, speaking: boolean): number {
  if (!speaking) return 0;
  return clamp01(Math.max(0.35, Math.sqrt(Math.max(0, audioLevel))));
}

const ATTACK_MS = 45;   // up with the first syllable
const RELEASE_MS = 240; // down like a breath, not a flicker
const TALK_ON = 0.2;
const TALK_OFF = 0.1;
const HOLD_MS = 350;    // the gap between two words is not a silence

/** One person's ring over time. */
export class VoiceTrace {
  /** 0..1, smoothed. */
  level = 0;
  /** The ring is up. Stays up through the short gaps in speech. */
  talking = false;
  private quietMs = 0;

  step(raw: number, dtMs: number): void {
    const tau = raw > this.level ? ATTACK_MS : RELEASE_MS;
    this.level += (raw - this.level) * (1 - Math.exp(-Math.max(0, dtMs) / tau));
    if (this.level < 0.001) this.level = 0;
    if (this.level >= TALK_ON) {
      this.talking = true;
      this.quietMs = 0;
    } else if (this.talking) {
      if (this.level >= TALK_OFF) this.quietMs = 0;
      else if ((this.quietMs += dtMs) >= HOLD_MS) this.talking = false;
    }
  }
}

/** What an element marked `data-voice="<identity> [<identity>…]"` should
    show: the loudest of its people who are talking, as the text written
    to `--voice` ("" for no ring). Two decimals, so a ring is redrawn
    only when it would look different. */
export function voiceShown(ids: string, traces: ReadonlyMap<string, VoiceTrace>): string {
  let level = -1;
  for (const id of ids.split(" ")) {
    const t = id ? traces.get(id) : undefined;
    if (t?.talking && t.level > level) level = t.level;
  }
  return level < 0 ? "" : level.toFixed(2);
}
