/* The crowd's voices: an emoji that rises out of whoever sent it, and a
   line of chat over whoever wrote it. This file is the part with no
   screen in it: what goes on the wire, how much one person may send,
   and how much is drawn when thousands send at once. The drawing is
   CrowdVoices.tsx; where each person sits is the scene's to say
   (AgoraScene3D fills in a CrowdProbe).

   The costs, for a room of thousands:
   - nothing here passes through React. A reaction used to be a state
     change in the call, so every emoji redrew the whole room page twice
     (in, and out three seconds later).
   - taps are sent in packets, a few a second per person however fast
     they tap, and a receiver drops what a sender sends past that.
   - the screen has a fixed budget of emoji and of chat lines. Past it
     the newest are thinned, so the cost of a frame does not grow with
     the crowd. */

export const REACTIONS = ["👏", "❤️", "😂", "🔥", "👍", "🤯"] as const;

/** One packet of reactions on the call's data channel. `n`, how many
    taps it stands for, is new on 2026-12-10: a client from before reads
    a packet as one emoji, and a packet from one has no `n`. */
export type ReactionMsg = { t: "reaction"; e: string; u: string; n?: number };

/** Something to draw as an emoji: one or more pictographs and their
    joiners, never letters. What arrives is drawn as text, so it has to
    be checked: anyone in a call can put any string in a packet. */
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}‍️]*$/u;
export function isEmoji(s: unknown): s is string {
  return typeof s === "string" && s.length > 0 && s.length <= 16 && EMOJI.test(s);
}

/* ── Sending ── */

/** Taps wait this long to travel together. */
export const FLUSH_MS = 300;
/** How many taps one packet may stand for. */
export const MAX_PER_PACKET = 8;
/** Different emoji sent per flush: the most tapped. */
export const KINDS_PER_FLUSH = 2;

/** One person's taps on their way out. They see every tap at once on
    their own screen; this decides what the room is told. */
export class ReactionOutbox {
  private pending = new Map<string, number>();
  add(emoji: string): void {
    this.pending.set(emoji, (this.pending.get(emoji) ?? 0) + 1);
  }
  get empty(): boolean {
    return this.pending.size === 0;
  }
  /** What to send now, most tapped first. The rest is let go. */
  flush(): { e: string; n: number }[] {
    const out = [...this.pending]
      .sort((a, b) => b[1] - a[1])
      .slice(0, KINDS_PER_FLUSH)
      .map(([e, n]) => ({ e, n: Math.min(n, MAX_PER_PACKET) }));
    this.pending.clear();
    return out;
  }
}

/* ── Receiving ── */

/** How many packets a second one sender is heard at, and how many at
    once. An honest sender stays under KINDS_PER_FLUSH every FLUSH_MS,
    under 7 a second; this is for the one who is not. */
export class SenderGate {
  private seen = new Map<string, { tokens: number; at: number }>();
  constructor(private rate = 8, private burst = 12) {}
  allow(id: string, now: number): boolean {
    let b = this.seen.get(id);
    if (!b) {
      /* A room of thousands: forget whoever has been quiet a while. */
      if (this.seen.size > 4000) {
        for (const [k, v] of this.seen) if (now - v.at > 10_000) this.seen.delete(k);
      }
      b = { tokens: this.burst, at: now };
      this.seen.set(id, b);
    }
    b.tokens = Math.min(this.burst, b.tokens + ((now - b.at) / 1000) * this.rate);
    b.at = now;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }
}

/* ── From the call and the chat to whatever draws them ── */

export type VoiceEvent =
  | { kind: "react"; id: string; emoji: string; n: number }
  | { kind: "say"; id: string; name: string; text: string; own: boolean };

/** Reactions and chat lines as they happen, to whoever is listening. */
export class VoiceBus {
  private listeners = new Set<(e: VoiceEvent) => void>();
  on(listener: (e: VoiceEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  react(id: string, emoji: string, n = 1): void {
    this.emit({ kind: "react", id, emoji, n: Math.max(1, Math.min(MAX_PER_PACKET, Math.floor(n) || 1)) });
  }
  say(id: string, name: string, text: string, own = false): void {
    this.emit({ kind: "say", id, name, text, own });
  }
  private emit(e: VoiceEvent): void {
    this.listeners.forEach((l) => l(e));
  }
}

/* ── Where someone is ── */

/** A place in the scene's picture, as fractions of it: `x` and `y` from
    its top left, `size` the height someone is drawn at there against
    the picture's height. */
export interface Spot {
  x: number;
  y: number;
  size: number;
}

/** Asks the scene where a person is drawn: the top of their head. The
    scene sets `locate` while it is up; it answers false for someone who
    has no place in the picture (on the stage, or in a room drawn
    without its bowl), and `out` is left alone.

    People have a place only while the picture is the bowl, at rest:
    from the audience's vantage. Eye-level with the stage the bowl is
    behind you (all that shows is a few large heads along the bottom,
    where the controls are), and on the way between the two every figure
    is sweeping across the screen, so nothing can be pinned to one:
    `moving` is true for that second, and what was pinned lets go. */
export interface CrowdProbe {
  locate: ((id: string, out: Spot) => boolean) | null;
  moving: (() => boolean) | null;
  /** The box the picture is drawn in, on the page. A Spot is a place in
      that box, which is not always the box of what is drawn over it: in
      a room the scene runs the whole width of the window, behind the
      chat, and the emoji and chat lines are drawn over the column beside
      the chat. Absent, the two are taken to be the same box. */
  frame?: (() => PictureBox) | null;
}

export interface PictureBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A place in the picture (a Spot) as a place, in pixels, on a layer
    whose top left corner is at `layer` on the page. False when it falls
    outside the layer (a seat behind the chat). */
export function onLayer(
  spot: Spot,
  picture: PictureBox,
  layer: { left: number; top: number; width: number; height: number },
  out: { x: number; y: number; figure: number }
): boolean {
  out.x = picture.left - layer.left + spot.x * picture.width;
  out.y = picture.top - layer.top + spot.y * picture.height;
  out.figure = spot.size * picture.height;
  return out.x >= 0 && out.x <= layer.width && out.y >= 0 && out.y <= layer.height;
}

/** Asked of a probe in place of a person: the middle of the stage, at
    the height of someone standing on it. For what the people on stage
    send where the picture has no figure of them (the room cam beside a
    recording: a host's emoji rise from the stage, not from the bottom
    of the window). Not an id anyone has. */
export const STAGE_SPOT = "@stage";

export function hashOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** For someone with no place in the picture: where along the bottom of
    it their emoji come up, the same place every time. */
export function edgeX(id: string): number {
  return 0.08 + (hashOf(id) % 8400) / 10000;
}

/* ── How much is drawn ── */

/** How many emoji a packet of `n` taps puts on screen with `live`
    already up, of the `cap` the screen is given. Three at most; fewer
    as it fills; none once it is full. So a frame costs the same for a
    crowd of fifty and of fifty thousand. */
export function shownFor(n: number, live: number, cap: number): number {
  if (cap <= 0 || live >= cap) return 0;
  const load = live / cap;
  const most = load > 0.85 ? 1 : load > 0.6 ? 2 : 3;
  return Math.max(1, Math.min(n, most, cap - live));
}

/** A chat line as it is shown over someone: one run of text, clipped. */
export const SAY_MAX = 90;
export function clipSay(text: string, max = SAY_MAX): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** How long a line stays up: long enough to read it. */
export function sayMs(text: string): number {
  return Math.min(6500, 2600 + text.length * 45);
}

/** How many lines may newly appear: `rate` a second, `burst` at once.
    Past it a line is marked over its writer without its words, and the
    chat itself has every one. */
export class SayBudget {
  private tokens: number;
  private at = -Infinity;
  constructor(private rate = 1.2, private burst = 6) {
    this.tokens = burst;
  }
  take(now: number): boolean {
    if (this.at !== -Infinity) this.tokens = Math.min(this.burst, this.tokens + ((now - this.at) / 1000) * this.rate);
    this.at = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
