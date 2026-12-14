/* Cost scaling for big audiences: above a spectator threshold, NEW
   audience members watch the room over the HLS stream the default
   recording already produces (R2-delivered, free egress) instead of
   holding a LiveKit WebRTC seat. Stage roles always get WebRTC.

   Hysteresis note: the decision is evaluated fresh on every token
   request and is never cached, so only the ceiling matters — a viewer
   who already holds a WebRTC connection is never migrated (the client
   simply doesn't re-request), and a room dipping back under the
   threshold admits newcomers over WebRTC again automatically. There is
   deliberately no separate floor constant for that reason. */

export const DEFAULT_HLS_AUDIENCE_THRESHOLD = 300;

/* Raised-hand fast lane: a viewer asking to speak needs to be AT the
   live edge (the HLS broadcast runs ~10s behind — being brought up off
   it means reacting to a stale conversation), so the front of the
   raised-hand queue gets real-time WebRTC listen seats even over the
   audience ceiling. Capped so 20k raised hands can't turn the overflow
   tier back into 20k billed WebRTC connections. */
export const DEFAULT_HAND_FAST_LANE_CAP = 25;

export interface AudienceModeInput {
  /** True when the requester is on stage (host / cohost / speaker /
      debater) — stage roles publish and must always have WebRTC. */
  isStage: boolean;
  /** Current count of off-stage participants connected to the LiveKit
      room (from listParticipants, stage identities excluded). */
  audienceCount: number;
  /** The room's live HLS playlist, or null while no egress is running. */
  hlsUrl: string | null | undefined;
  /** Spectator ceiling; at or above this, new audience rides HLS. */
  threshold: number;
  /** 0-based position in the raised-hand queue (hand_raised_at asc,
      user_id tiebreak — the same line the host works), or null when the
      requester's hand is down. */
  handQueueRank?: number | null;
  /** How many raised hands get real-time WebRTC seats (fast lane). */
  handFastLaneCap?: number;
}

export type AudienceModeDecision =
  | { mode: "webrtc" }
  | { mode: "hls"; url: string };

export function decideAudienceMode({
  isStage,
  audienceCount,
  hlsUrl,
  threshold,
  handQueueRank = null,
  handFastLaneCap = DEFAULT_HAND_FAST_LANE_CAP,
}: AudienceModeInput): AudienceModeDecision {
  if (isStage) return { mode: "webrtc" };
  if (!hlsUrl) return { mode: "webrtc" }; // no stream to point at — let them in
  if (!Number.isFinite(handFastLaneCap) || handFastLaneCap < 0) {
    handFastLaneCap = DEFAULT_HAND_FAST_LANE_CAP;
  }
  if (handQueueRank !== null && handQueueRank >= 0 && handQueueRank < handFastLaneCap) {
    return { mode: "webrtc" }; // fast lane: near the front of the speaker queue
  }
  if (!Number.isFinite(threshold) || threshold < 0) threshold = DEFAULT_HLS_AUDIENCE_THRESHOLD;
  if (audienceCount >= threshold) return { mode: "hls", url: hlsUrl };
  return { mode: "webrtc" };
}

/* ── Who counts as audience ──────────────────────────────────────────
   Connected and not on stage. Publish rights follow the stage exactly
   (/api/livekit, /api/stage/sync), and the same test drops the hidden
   recorder and a host's own streaming app, so neither pads the count. */

export interface CountedPerson {
  permission?: { canPublish?: boolean; hidden?: boolean; recorder?: boolean } | null;
}

export function countAudience(people: readonly CountedPerson[]): number {
  return people.filter((p) => !p.permission?.canPublish && !p.permission?.hidden && !p.permission?.recorder).length;
}

/* ── The overflow broadcast starts itself ────────────────────────────
   The overflow above only works while the room has a stream, and until
   now the only stream was the recording's. A host who records nothing
   (their choice, or a full allowance) had no stream, so a big room of
   theirs put everyone on a WebRTC seat however large it grew. There was
   a button for it in the host's controls, which nobody running a room
   that size should have to know about (and which, pressed again, stopped
   the recording).

   Now the server starts one: when a room that may be filmed nears the
   ceiling and nothing is filming it, a broadcast-only stream begins
   (lib/overflowBroadcast). It is infrastructure, not a recording: it
   makes no recording, takes nothing from the host's allowance, and its
   files are deleted when it ends. It starts early, at a share of the
   ceiling, because a stream takes some seconds to have anything to
   show; and it runs until the room ends, because the people watching it
   are not in the call and so cannot be counted to know it is safe to
   stop. */

/** The share of the ceiling at which the stream is started. */
export const OVERFLOW_START_SHARE = 0.8;

/** The audience size at which the overflow broadcast starts. */
export function overflowStartAt(threshold: number): number {
  if (!Number.isFinite(threshold) || threshold < 0) threshold = DEFAULT_HLS_AUDIENCE_THRESHOLD;
  return Math.ceil(threshold * OVERFLOW_START_SHARE);
}

export interface OverflowInput {
  /** The room is live. */
  live: boolean;
  /** The stream the room already has (the recording's or an overflow
      broadcast's), or null while nothing is filming. */
  hlsUrl: string | null | undefined;
  /** Connected audience (countAudience). */
  audienceCount: number;
  /** The spectator ceiling (audienceThresholdFromEnv). */
  threshold: number;
  /** A signed-out browser can see the room (lib/filming recorderCanSee):
      the stream's address is public, so a room behind a gate is never
      broadcast, and the recorder could not open one anyway. */
  filmable: boolean;
  /** There is storage to write the stream to. */
  storage: boolean;
}

export type OverflowSkip = "not_live" | "streaming" | "small" | "private" | "no_storage";
export type OverflowDecision =
  | { start: true; startAt: number }
  | { start: false; why: OverflowSkip; startAt: number };

export function decideOverflowBroadcast({ live, hlsUrl, audienceCount, threshold, filmable, storage }: OverflowInput): OverflowDecision {
  const startAt = overflowStartAt(threshold);
  if (!live) return { start: false, why: "not_live", startAt };
  if (hlsUrl) return { start: false, why: "streaming", startAt };
  if (!Number.isFinite(audienceCount) || audienceCount < startAt) return { start: false, why: "small", startAt };
  if (!filmable) return { start: false, why: "private", startAt };
  if (!storage) return { start: false, why: "no_storage", startAt };
  return { start: true, startAt };
}

/** Whether new listeners are being sent to the broadcast right now: what
    the host's one status line says (HostControls). */
export function overflowOn(live: boolean, hlsUrl: string | null | undefined, audienceCount: number, threshold: number): boolean {
  if (!live || !hlsUrl) return false;
  if (!Number.isFinite(threshold) || threshold < 0) threshold = DEFAULT_HLS_AUDIENCE_THRESHOLD;
  return audienceCount >= threshold;
}

/** Parse the HLS_AUDIENCE_THRESHOLD env var (server-side only). */
export function audienceThresholdFromEnv(raw: string | undefined): number {
  if (!raw?.trim()) return DEFAULT_HLS_AUDIENCE_THRESHOLD; // Number("") is 0
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_HLS_AUDIENCE_THRESHOLD;
}

/** Parse the HLS_HAND_FAST_LANE_CAP env var (server-side only).
    0 is honored — it disables the fast lane entirely. */
export function handFastLaneCapFromEnv(raw: string | undefined): number {
  if (!raw?.trim()) return DEFAULT_HAND_FAST_LANE_CAP;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_HAND_FAST_LANE_CAP;
}
