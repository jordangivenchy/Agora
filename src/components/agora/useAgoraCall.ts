"use client";

/* The amphitheater's live-call layer, on the same LiveKit room the classic
   debate stage uses. One hook owns the whole lifecycle:

     • connect everyone who enters (on-stage roles publish; audience and
       signed-out guests get subscribe-only tokens — the token API enforces
       that server-side, so a tampered client still can't broadcast)
     • play remote speakers' audio through hidden <audio> elements
     • expose real mic/camera toggles for the control bar
     • surface live camera tracks for the video dock
     • track active speakers so the stage rings show who is ACTUALLY talking
     • carry emoji reactions over the data channel

   Publish rights follow the stage model: when a listener is promoted (or a
   speaker demoted) the hook reconnects with a re-scoped token. */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { logRoomEvent, noteRoomAction } from "@/lib/roomDiag";
import { syncStagePermissions } from "@/lib/stagePermissions";
import { micCapture, readOriginalMic, useOriginalMic } from "@/lib/micSound";
import {
  ConnectionState,
  createLocalAudioTrack,
  DisconnectReason,
  RemoteTrack,
  RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
  VideoQuality,
  type ScreenShareCaptureOptions,
  type TrackPublishOptions,
} from "livekit-client";
import { countGuests } from "./roomPresence";
import { FLUSH_MS, ReactionOutbox, SenderGate, VoiceBus, isEmoji, type ReactionMsg } from "./crowdTalk";

/* iOS unlocks audio without LiveKit's startAudio(). LiveKit's iOS path
   builds a silent MediaStream track out of a Web Audio oscillator and
   plays it beside the call; on iOS 18.7 / Safari 26 that kills the tab
   the moment it is played inside a gesture (the room telemetry showed
   the crash right after the "tap to listen" prompt, or after the first
   touch anywhere, which is the same unlock). A plain silent <audio>
   element played in the gesture unlocks the audio session just as well,
   with no Web Audio at all. */
export const IOS_TOUCH =
  typeof navigator !== "undefined" &&
  (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

let silentWav: string | null = null;
function silentWavUrl(): string {
  if (silentWav) return silentWav;
  const rate = 8000, samples = 800; // 0.1s of 16-bit mono silence
  const buf = new ArrayBuffer(44 + samples * 2);
  const v = new DataView(buf);
  const str = (o: number, t: string) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + samples * 2, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, samples * 2, true);
  silentWav = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  return silentWav;
}

/* Screen shares: smooth first. LiveKit's defaults sent 1080p at 15 fps,
   which stutters through every scroll and video. So: 1080p (all anyone
   needs) at 30 fps, and when a connection tightens the encoder keeps the
   frame rate and gives up sharpness instead (motion hint,
   maintain-framerate). LiveKit adds a half-size copy at the same rate
   for small tiles and weak connections; adaptive stream sends each
   viewer the one their tile needs. Safari already captures at full
   size, and a set size makes it capture small (a Safari 17 bug), so
   Safari gets no size. */
const SAFARI =
  typeof navigator !== "undefined" &&
  /^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent);
const SCREEN_CAPTURE: ScreenShareCaptureOptions = {
  ...(SAFARI ? {} : { resolution: { width: 1920, height: 1080, frameRate: 30 } }),
  contentHint: "motion",
};
const SCREEN_PUBLISH: TrackPublishOptions = {
  screenShareEncoding: { maxBitrate: 4_500_000, maxFramerate: 30 },
  degradationPreference: "maintain-framerate",
};

/* Disconnects that are a verdict, not an accident — no automatic reconnect. */
const NO_RECONNECT = new Set<DisconnectReason>([
  DisconnectReason.CLIENT_INITIATED,
  DisconnectReason.DUPLICATE_IDENTITY,
  DisconnectReason.PARTICIPANT_REMOVED,
  DisconnectReason.ROOM_DELETED,
  DisconnectReason.ROOM_CLOSED,
  DisconnectReason.JOIN_FAILURE,
  DisconnectReason.USER_REJECTED,
  DisconnectReason.USER_UNAVAILABLE,
]);

export interface VideoTile {
  identity: string;
  username: string;
  track: Track;
  local: boolean;
  /** Camera feed or a shared screen. Screens are routed to the cast stage
      and must never land on a holo panel, so the two are distinguished at
      the source rather than guessed at downstream. */
  source: "camera" | "screen";
}

/** Stable React key for a tile. Identity alone collides the moment someone
    shares a screen while their camera is on — they are two tiles from one
    participant — so the source is part of the key. */
export function tileKey(t: VideoTile) {
  return `${t.identity}:${t.local ? "l" : "r"}:${t.source}`;
}

interface Options {
  roomId: string;
  /** Signed-in user id, or null — guests get a throwaway identity. */
  userId: string | null;
  username: string;
  /** True for host / cohost / speaker: on the stage, by their seat. May
      change during a call; the call's own permission then follows it in
      place (no leaving and rejoining). */
  canPublish: boolean;
  /** Viewer is in the close-up speaker view — pull full-res video.
      In the distant audience view the medium layer is indistinguishable. */
  highQuality?: boolean;
  /** Gate connection until the page has loaded the room. */
  ready: boolean;
  /** Egress compositor mode: connect with the recorder token LiveKit put in
      the page URL instead of minting our own (hidden, subscribe-only — and
      it doesn't need the beta cookie our token API sits behind). */
  external?: { serverUrl: string; token: string } | null;
}

type DataMsg = ReactionMsg;

export function useAgoraCall({ roomId, userId, username, canPublish, ready, highQuality = false, external = null }: Options) {
  const [connected, setConnected] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [screenOn, setScreenOn] = useState(false);

  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [activeCameraId, setActiveCameraId] = useState<string | null>(null);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [activeMicId, setActiveMicId] = useState<string | null>(null);
  const [speakers, setSpeakers] = useState<MediaDeviceInfo[]>([]);
  const [activeSpeakerId, setActiveSpeakerId] = useState<string | null>(null);
  const [outputVolume, setOutputVolumeState] = useState(1);
  const outputVolumeRef = useRef(1);
  /** Human-readable reason the last mic/camera toggle failed (toast fodder). */
  const [mediaError, setMediaError] = useState<string | null>(null);
  /* Browser refused audio autoplay — the UI shows a tap-to-listen prompt. */
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [speakingIds, setSpeakingIds] = useState<Set<string>>(new Set());
  /* Audience overflow: the token API answered "watch the broadcast"
     instead of minting a token — no WebRTC connection exists; the page
     renders the HLS stream on the stage surface instead. Cleared the
     moment a later request (promotion, egress death) yields a token. */
  const [hlsMode, setHlsMode] = useState<{ url: string; viewerCount?: number } | null>(null);
  /* Bumping this re-runs the connect effect — the page uses it to
     escape HLS mode when the stream dies (hls_url goes null). */
  const [connectNonce, setConnectNonce] = useState(0);
  /* A drop that was not ours (screen locked, app backgrounded, a blip
     that outlasted LiveKit's own reconnect window). The visibility
     handler below reconnects on return; the page re-takes its seat. */
  const droppedRef = useRef(false);
  /* A connection is being made right now (token asked for, not yet up). */
  const connectingRef = useRef(false);
  const everConnectedRef = useRef(false);
  const retriesRef = useRef(0);
  const [reconnects, setReconnects] = useState(0);
  const [lastDropAt, setLastDropAt] = useState<number | null>(null);
  /* Reactions as they happen, to whatever draws them (CrowdVoices), and
     never through this hook's state: each one used to redraw the room
     page twice. The room's chat speaks on the same bus. */
  const [voices] = useState(() => new VoiceBus());
  const [senderGate] = useState(() => new SenderGate());
  const outboxRef = useRef<{ box: ReactionOutbox; sentAt: number; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const [videoTiles, setVideoTiles] = useState<VideoTile[]>([]);
  const hqRef = useRef(highQuality);
  const roomRef = useRef<Room | null>(null);

  /* Switching views, or coming on or off the stage, retunes
     already-subscribed video layers. */
  useEffect(() => {
    const room = roomRef.current;
    if (!room) return;
    const q = canPublish || highQuality ? VideoQuality.HIGH : VideoQuality.MEDIUM;
    room.remoteParticipants.forEach((p) => {
      p.videoTrackPublications.forEach((pub) => {
        if (pub.isSubscribed) pub.setVideoQuality(q);
      });
    });
  }, [highQuality, canPublish]);

  /* Who else the call knows of that the seats don't: people listening
     without an account. And which connection is ours, kept after it ends,
     so leaving can say which one left (components/agora/roomPresence). */
  const [guests, setGuests] = useState(0);
  const sidRef = useRef<string | null>(null);

  const unlockRef = useRef<() => void>(() => {});
  /* One guest identity per mount, so reconnects don't multiply "viewers". */
  const [guestId] = useState(() => `guest-${Math.random().toString(36).slice(2, 10)}`);
  /* Display name only — read through a ref so it settling (Guest → real
     username as data loads) never tears down and rebuilds the call. */
  const usernameRef = useRef(username);
  /* Whether this person is on the stage, read the same way: being
     brought up or sent back changes what the call lets them send, in
     place, and never rebuilds the call. */
  const canPublishRef = useRef(canPublish);
  /* The connection's own callbacks read these; written after each
     commit, never during render. */
  useLayoutEffect(() => {
    hqRef.current = highQuality;
    usernameRef.current = username;
    canPublishRef.current = canPublish;
  }, [highQuality, username, canPublish]);

  /* What the call itself allows this connection to send, as the call
     says it: from the token at first, then whenever the server changes
     it (api/stage/sync). `canPublish` is what the seat says; the two
     agree a moment after a seat changes. */
  const [granted, setGranted] = useState(false);
  const grantedRef = useRef(false);
  const grantWaiters = useRef<(() => void)[]>([]);
  const noteGranted = useCallback((g: boolean) => {
    grantedRef.current = g;
    setGranted(g);
    if (g) grantWaiters.current.splice(0).forEach((done) => done());
  }, []);
  /* For a press on the mic or camera in the moment between coming up
     and the call allowing it: wait for the permission (a second at
     most, usually) instead of failing with "no publish rights". */
  const untilGranted = useCallback(
    () =>
      grantedRef.current
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            grantWaiters.current.push(resolve);
            setTimeout(resolve, 4000);
          }),
    []
  );

  /* Rebuild the tile list from every live video track in the room.

     Two bugs lived here and both made screen sharing invisible:

     1. Remote publications were filtered to Track.Source.Camera, so a
        screen share published by anyone else reached the wire and was then
        dropped on the floor — every viewer saw nothing. Sharing only ever
        appeared to work because the sharer saw their own local track.
     2. The local side used .find() across Camera *or* ScreenShare, which
        returns exactly one. Sharing with your camera already on silently
        replaced your face with your screen instead of yielding both.

     Both are fixed by treating the two sources as peers and collecting
     every matching publication rather than the first. */
  const refreshTiles = useCallback(() => {
    const room = roomRef.current;
    if (!room) {
      setVideoTiles([]);
      return;
    }
    const tiles: VideoTile[] = [];

    const sourceOf = (s: Track.Source): VideoTile["source"] | null =>
      s === Track.Source.Camera ? "camera" : s === Track.Source.ScreenShare ? "screen" : null;

    const collect = (
      pubs: { source: Track.Source; track?: Track | null; isMuted: boolean }[],
      identity: string,
      username: string,
      local: boolean
    ) => {
      pubs.forEach((pub) => {
        const source = sourceOf(pub.source);
        /* A muted *screen* publication is still worth showing: LiveKit
           reports isMuted on a screen track that is merely paused, and
           dropping it would blank the cast stage mid-share. Cameras keep
           the muted check — a muted camera is one that is off. */
        if (!source || !pub.track) return;
        if (source === "camera" && pub.isMuted) return;
        tiles.push({ identity, username, track: pub.track, local, source });
      });
    };

    collect(
      room.localParticipant.getTrackPublications(),
      room.localParticipant.identity,
      room.localParticipant.name || "You",
      true
    );
    room.remoteParticipants.forEach((rp) => {
      collect(rp.getTrackPublications(), rp.identity, rp.name || rp.identity, false);
    });

    setVideoTiles(tiles);
  }, []);

  /* While the room is still loading: open the network path to the call
     server (DNS, TLS), so the real connection, once the room and your
     place in it are known, doesn't start with a handshake. */
  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_LIVEKIT_URL;
    if (!roomId || !url || external) return;
    new Room().prepareConnection(url).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  useEffect(() => {
    if (!ready || !roomId) return;

    const identity = userId ?? guestId;
    /* Cost controls: dynacast stops the publisher encoding simulcast
       layers nobody is subscribed to; capture capped at 720p; audience
       subscribers cap themselves at the medium layer below — together
       these keep per-viewer bandwidth a fraction of full-res. */
    /* Phones: 540p, one H.264 encode (the hardware path on iOS) instead
       of three VP8 software simulcast layers — a Safari tab publishing
       three encoders next to the call's decodes is what tips it over. */
    const phone = typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches;
    const room = new Room({
      dynacast: true,
      /* Remote video is decoded at the size it is shown, not the size it
         is sent — on a phone with several tiles that is the difference
         between a call and a tab crash. */
      adaptiveStream: true,
      videoCaptureDefaults: { resolution: (phone ? VideoPresets.h360 : VideoPresets.h720).resolution },
      /* The microphone, and what is sent of it (lib/micSound has why):
         no "voice isolation", and sound is sent while the mic is quiet
         too (`dtx` off), so a word after a pause is not clipped. */
      audioCaptureDefaults: micCapture(readOriginalMic()),
      publishDefaults: phone ? { simulcast: false, videoCodec: "h264", dtx: false } : { simulcast: true, dtx: false },
    });
    roomRef.current = room;
    connectingRef.current = true;
    let cancelled = false;
    const audioEls: HTMLMediaElement[] = [];
    const recovering = everConnectedRef.current;

    /* Browsers block autoplaying audio until a gesture, and iOS counts
       only real activation events (touchend / click / keydown — not a
       pointerdown alone). Listen for all of them, unlock once, and re-arm
       whenever playback reports blocked again (a reconnect, a locked
       screen). The UI shows a tap-to-listen prompt while blocked. */
    const gestures = ["pointerdown", "touchend", "click", "keydown"] as const;
    let armed = false;
    function disarm() {
      armed = false;
      gestures.forEach((g) => document.removeEventListener(g, unlock));
    }
    async function unlock() {
      disarm();
      if (!IOS_TOUCH) {
        room.startAudio().catch(() => {});
        return;
      }
      try {
        const el = document.createElement("audio");
        el.setAttribute("playsinline", "");
        el.src = silentWavUrl();
        el.volume = 0.01;
        await el.play();
        setTimeout(() => { el.pause(); el.remove(); }, 400);
      } catch {
        /* the gesture may not count; the remote elements below decide */
      }
      let blocked = false;
      for (const el of audioEls) {
        el.muted = false;
        try { await el.play(); } catch { blocked = true; }
      }
      setAudioBlocked(blocked);
      if (blocked) arm();
    }
    unlockRef.current = () => { void unlock(); };
    function arm() {
      if (armed) return;
      armed = true;
      gestures.forEach((g) => document.addEventListener(g, unlock, { passive: true }));
    }
    function watchPlayback() {
      setAudioBlocked(!room.canPlaybackAudio);
      if (!room.canPlaybackAudio) arm();
      room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
        setAudioBlocked(!room.canPlaybackAudio);
        if (!room.canPlaybackAudio) arm();
      });
      if (!IOS_TOUCH) room.startAudio().catch(() => {});
    }

    const notePeople = () => {
      if (cancelled || room.state !== ConnectionState.Connected) return;
      sidRef.current = room.localParticipant.sid || sidRef.current;
      setGuests(countGuests([room.localParticipant.identity, ...[...room.remoteParticipants.values()].map((p) => p.identity)]));
    };

    const attachAudio = (track: RemoteTrack) => {
      if (track.kind !== Track.Kind.Audio) return;
      const el = track.attach();
      el.style.display = "none";
      el.volume = outputVolumeRef.current;
      document.body.appendChild(el);
      audioEls.push(el);
    };

    (async () => {
      try {
        /* Track/data handlers are wired BEFORE either connect path. The
           egress compositor used to skip these entirely (its branch
           connected and returned early), so the recorder never attached
           audio elements and only showed whichever video tracks happened
           to be subscribed at the moment of its single refresh — i.e.
           recordings with one missing camera and NO audio. */
        room
          .on(RoomEvent.TrackSubscribed, (track, publication) => {
            /* Audience members render video on the distant holo screens or
               small dock tiles — the 360p simulcast layer is all they can
               see. On-stage participants (and the recorder, which runs
               with highQuality) keep full quality. */
            if (!canPublishRef.current && track.kind === Track.Kind.Video) {
              (publication as RemoteTrackPublication).setVideoQuality(
                hqRef.current ? VideoQuality.HIGH : VideoQuality.MEDIUM
              );
            }
            attachAudio(track);
            refreshTiles();
          })
          .on(RoomEvent.TrackUnsubscribed, (track) => {
            track.detach().forEach((el) => el.remove());
            refreshTiles();
          })
          .on(RoomEvent.LocalTrackPublished, refreshTiles)
          .on(RoomEvent.LocalTrackUnpublished, refreshTiles)
          .on(RoomEvent.TrackMuted, refreshTiles)
          .on(RoomEvent.TrackUnmuted, refreshTiles)
          .on(RoomEvent.ParticipantDisconnected, refreshTiles)
          .on(RoomEvent.ParticipantConnected, notePeople)
          .on(RoomEvent.ParticipantDisconnected, notePeople)
          .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
            setSpeakingIds(new Set(speakers.map((s) => s.identity)));
          })
          .on(RoomEvent.DataReceived, (payload, from) => {
            try {
              const msg = JSON.parse(new TextDecoder().decode(payload)) as DataMsg;
              /* Who sent it is the call's word (`from`), never the
                 packet's: it is what finds their seat, and what holds
                 one sender to a few packets a second. */
              const sender = from?.identity ?? `name:${String(msg.u ?? "").slice(0, 40)}`;
              if (msg.t === "reaction" && isEmoji(msg.e) && senderGate.allow(sender, performance.now())) {
                voices.react(sender, msg.e, typeof msg.n === "number" ? msg.n : 1);
              }
            } catch {
              /* forwarded garbage — ignore */
            }
          })
          .on(RoomEvent.ParticipantPermissionsChanged, (_prev, participant) => {
            /* The server changed what this connection may send: brought
               up, or sent back to the audience. */
            if (participant.identity !== room.localParticipant.identity) return;
            noteGranted(!!room.localParticipant.permissions?.canPublish);
          })
          .on(RoomEvent.ConnectionStateChanged, (s) => {
            setConnected(s === ConnectionState.Connected);
            if (s === ConnectionState.Connected) {
              notePeople();
              /* After the library's own reconnect the call may be going
                 by the token again. */
              noteGranted(!!room.localParticipant.permissions?.canPublish);
              retriesRef.current = 0;
              if (everConnectedRef.current && recovering) setReconnects((n) => n + 1);
              everConnectedRef.current = true;
            }
          })
          .on(RoomEvent.Disconnected, (reason) => {
            /* Ours, or the server's verdict (removed, room closed, a second
               tab took our identity): stay down. Anything else is a lost
               connection — iOS cuts the page's sockets the moment the
               screen locks — so remember it for the return handler and,
               if we're still on screen, come straight back. */
            if (cancelled) return;
            setGuests(0); // out of the call, this page can't see who is listening
            logRoomEvent(roomId, "disconnected", reason === undefined ? "unknown" : DisconnectReason[reason] ?? String(reason), {
              retries: retriesRef.current, everConnected: everConnectedRef.current,
            });
            if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
              setMediaError("This room is open on another device or tab — the call moved there.");
              return;
            }
            if (reason === DisconnectReason.PARTICIPANT_REMOVED) {
              setMediaError("You were removed from the call.");
              return;
            }
            if (reason !== undefined && NO_RECONNECT.has(reason)) return;
            droppedRef.current = true;
            setLastDropAt(Date.now());
            if (document.visibilityState === "visible" && retriesRef.current < 5) {
              retriesRef.current += 1;
              setTimeout(() => {
                if (!cancelled && droppedRef.current) {
                  droppedRef.current = false;
                  setConnectNonce((n) => n + 1);
                }
              }, 1500);
            }
          });

        if (external) {
          await room.connect(external.serverUrl, external.token);
          if (cancelled) {
            room.disconnect();
            return;
          }
          setConnected(true);
          notePeople();
          refreshTiles();
          watchPlayback();
          return;
        }
        const res = await fetch("/api/livekit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            roomId,
            userId: identity,
            username: usernameRef.current,
            /* The token API grants publish only to "debater"; guests are
               forced subscribe-only server-side regardless. */
            role: canPublishRef.current ? "debater" : "spectator",
          }),
        });
        if (!res.ok) {
          logRoomEvent(roomId, "token_fail", `http ${res.status}`, { canPublish: canPublishRef.current });
          throw new Error(`livekit token ${res.status}`);
        }
        const body = await res.json();
        if (cancelled) return;
        if (body.mode === "hls" && typeof body.url === "string") {
          /* The room is over the audience ceiling: watch the broadcast
             instead of connecting. The effect's cleanup still runs (the
             Room was never connected — disconnect is a no-op). */
          connectingRef.current = false;
          setHlsMode({ url: body.url, viewerCount: body.viewerCount });
          return;
        }
        const { token } = body;
        if (!token) return;
        setHlsMode(null);

        await room.connect(process.env.NEXT_PUBLIC_LIVEKIT_URL!, token);
        if (cancelled) {
          room.disconnect();
          return;
        }
        connectingRef.current = false;
        setConnected(true);
        notePeople();
        noteGranted(!!room.localParticipant.permissions?.canPublish);
        logRoomEvent(roomId, "connected", null, { canPublish: canPublishRef.current, nonce: connectNonce, recovering });
        refreshTiles();

        watchPlayback();
      } catch (e) {
        connectingRef.current = false;
        console.warn("agora call connect failed", e);
        logRoomEvent(roomId, "connect_fail", e instanceof Error ? e.message : String(e), { canPublish: canPublishRef.current, nonce: connectNonce });
        setMediaError("Couldn't connect to the live call — reload to retry.");
      }
    })();

    return () => {
      cancelled = true;
      if (everConnectedRef.current) logRoomEvent(roomId, "call_teardown", null, { canPublish: canPublishRef.current, nonce: connectNonce });
      disarm();
      audioEls.forEach((el) => el.remove());
      room.disconnect();
      roomRef.current = null;
      connectingRef.current = false;
      setConnected(false);
      noteGranted(false);
      setMicOn(false);
      setCamOn(false);
      setScreenOn(false);
      setSpeakingIds(new Set());
      setVideoTiles([]);
      setGuests(0);
    };
    /* `canPublish` is deliberately not here: it is read through its ref.
       A seat changing used to tear this whole call down and build it
       again with a new token, which is what made coming up on stage slow
       and, on a poor connection, fail. The effect below changes the
       permission in place instead. */
    // `external` is stable for the life of a broadcast page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, roomId, userId, guestId, voices, senderGate, refreshTiles, noteGranted, external?.token, connectNonce]);

  /* The seat and the call disagree: this person was just brought up (or
     took an invite, or reached the front of the line), or was just sent
     back to the audience. Ask the server to make the call match the seat
     (api/stage/sync); the call then tells this connection, above, and
     nothing is torn down.

     Sent back: stop sending at once, here, without waiting to be told.

     If the answer has not come in four seconds (the route is not deployed
     yet, or LiveKit did not take the change), fall back to what this did
     before: rejoin with a new token, once. So this is never slower than
     it was. */
  const rejoinedFor = useRef<boolean | null>(null);
  useEffect(() => {
    if (!connected || external || !userId) return;
    if (canPublish === granted) {
      rejoinedFor.current = null;
      return;
    }
    const room = roomRef.current;
    if (!room) return;
    if (!canPublish) {
      const mine = [...room.localParticipant.trackPublications.values()];
      for (const pub of mine) {
        if (pub.track) room.localParticipant.unpublishTrack(pub.track, true).catch(() => {});
      }
    }
    logRoomEvent(roomId, "stage_sync", canPublish ? "up" : "down");
    void syncStagePermissions(roomId);
    const again = setTimeout(() => void syncStagePermissions(roomId), 1200);
    const rejoin = setTimeout(() => {
      if (rejoinedFor.current === canPublish) return;
      rejoinedFor.current = canPublish;
      logRoomEvent(roomId, "stage_sync_rejoin", canPublish ? "up" : "down");
      setConnectNonce((n) => n + 1);
    }, 4000);
    return () => {
      clearTimeout(again);
      clearTimeout(rejoin);
    };
  }, [connected, canPublish, granted, external, userId, roomId]);

  /* Off the stage, by the seat or by the call (a host's press reaches
     the call before this page reads its seat): nothing is being sent,
     and the buttons say so. Coming back up starts muted, as the first
     time did. */
  useEffect(() => {
    if (canPublish && granted) return;
    queueMicrotask(() => {
      setMicOn(false);
      setCamOn(false);
      setScreenOn(false);
    });
  }, [canPublish, granted]);

  /* Brought up with no call to change a permission in: watching the
     broadcast (a room over its audience ceiling), or the call is down.
     Ask for a token now; the server sees the seat and lets this person
     into the call, able to speak. A connection already on its way is left
     alone: the effect above puts it right once it is up.

     Once per time it happens. If the server still answers "watch the
     broadcast", the seat is not what the page thinks, and asking again
     would only loop. */
  const inBroadcast = hlsMode !== null;
  useEffect(() => {
    if (!canPublish || external) return;
    const up = roomRef.current?.state === ConnectionState.Connected;
    if (up || (connectingRef.current && !inBroadcast)) return;
    logRoomEvent(roomId, inBroadcast ? "stage_from_broadcast" : "stage_from_down");
    queueMicrotask(() => setConnectNonce((n) => n + 1));
  }, [canPublish, inBroadcast, external, roomId]);

  /* Back on screen (unlocked, foregrounded, restored from the back-forward
     cache): if the call died while we were away, reconnect. */
  useEffect(() => {
    const back = () => {
      if (document.visibilityState !== "visible") return;
      /* Only a drop we classified as ours to recover from. A room that is
         down because the server said so — the same person joined from
         another device (DUPLICATE_IDENTITY), a removal, a closed room —
         must stay down: reconnecting here would kick the other device,
         which would reconnect on its next visibility change and kick us
         back, forever. */
      if (!droppedRef.current) return;
      droppedRef.current = false;
      logRoomEvent(roomId, "visibility_reconnect");
      setConnectNonce((n) => n + 1);
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pageshow", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("pageshow", back);
    };
  }, []);

  /* Turn a getUserMedia / publish failure into something a user can act on.
     Swallowing these (the old behavior) made the buttons look dead. */
  const explainMediaError = (
    kind: "microphone" | "camera" | "screen share" | "speaker",
    e: unknown
  ): string => {
    const name = e instanceof Error ? e.name : "";
    const msg = e instanceof Error ? e.message : String(e);
    if (name === "NotAllowedError" || /permission/i.test(msg))
      return `${kind === "camera" ? "Camera" : kind === "screen share" ? "Screen share" : "Mic"} access is blocked — click the camera icon in your browser's address bar (or System Settings on macOS) and allow it, then try again.`;
    if (name === "NotFoundError" || /requested device not found/i.test(msg))
      return `No ${kind} found on this device.`;
    if (name === "NotReadableError" || /could not start|in use/i.test(msg))
      return `Your ${kind} is in use by another app — close it and try again.`;
    if (/insufficient permissions|not allowed to publish/i.test(msg))
      return "You don't have publish rights in this room — rejoining the stage should fix it.";
    return `Could not start the ${kind}: ${msg || "unknown error"}`;
  };

  /* "Original mic sound" (the call's settings, lib/micSound): what the
     microphone is opened with from here on, and, changed during a call,
     the microphone opened again that way. A muted mic stays muted
     through it (the library keeps a restarted track as it was). Before
     the warm-up below, so a choice made while the call was connecting is
     the one the first capture uses. */
  const originalMic = useOriginalMic();
  const micAsOpened = useRef<boolean | null>(null);
  useEffect(() => {
    const room = roomRef.current;
    if (!room || !connected || external) return;
    room.options.audioCaptureDefaults = { ...room.options.audioCaptureDefaults, ...micCapture(originalMic) };
    const before = micAsOpened.current;
    micAsOpened.current = originalMic;
    if (before === null || before === originalMic) return;
    const track = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack;
    if (!track) return;
    /* A copy: the library writes the device it settles on into what it
       is handed. */
    track.restartTrack({ ...room.options.audioCaptureDefaults }).catch((e) => {
      console.warn("mic restart failed", e);
      setMediaError(explainMediaError("microphone", e));
    });
  }, [originalMic, connected, external]);

  /* The mic works like Discord's: once you can speak, it's captured and
     published muted, so the button is an instant mute/unmute rather than
     a second of starting the microphone on every first press. The browser
     asks for the mic when you come on stage. A capture that fails here
     (permission, no device) leaves the first press to try again and say
     why. */
  useEffect(() => {
    const room = roomRef.current;
    if (!room || !connected || !canPublish || !granted || external) return;
    if (room.localParticipant.getTrackPublication(Track.Source.Microphone)) return;
    let cancelled = false;
    (async () => {
      try {
        const track = await createLocalAudioTrack(room.options.audioCaptureDefaults);
        if (cancelled || room.state !== ConnectionState.Connected || room.localParticipant.getTrackPublication(Track.Source.Microphone)) {
          track.stop();
          return;
        }
        await track.mute();
        await room.localParticipant.publishTrack(track, { source: Track.Source.Microphone });
      } catch (e) {
        console.warn("mic warm-up failed", e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connected, canPublish, granted, external]);

  /* Mute and unmute answer at once; the track follows. Its own lock, so
     a camera still starting never holds the mic. */
  const micBusyRef = useRef(false);
  const toggleMic = useCallback(async () => {
    const room = roomRef.current;
    if (!room || micBusyRef.current) return;
    micBusyRef.current = true;
    setMediaError(null);
    const next = !micOn;
    setMicOn(next);
    try {
      noteRoomAction(roomId, next ? "mic_on" : "mic_off");
      if (next) await untilGranted();
      await room.localParticipant.setMicrophoneEnabled(next);
      logRoomEvent(roomId, next ? "mic_on" : "mic_off");
    } catch (e) {
      console.warn("mic toggle failed", e);
      setMicOn(!next);
      setMediaError(explainMediaError("microphone", e));
    } finally {
      micBusyRef.current = false;
    }
  }, [micOn, roomId, untilGranted]);

  /* Screen share rides the same publish path as the camera, so it obeys
     the same canPublish grant — a spectator cannot start one. Browsers
     also give the user a "Stop sharing" control of their own, so the
     track can end without us: the room's LocalTrackUnpublished event is
     what keeps our state honest when that happens. */
  const toggleScreenShare = useCallback(async () => {
    const room = roomRef.current;
    if (!room || mediaBusy) return;
    setMediaBusy(true);
    const next = !screenOn;
    try {
      if (next) await untilGranted();
      await room.localParticipant.setScreenShareEnabled(next, next ? SCREEN_CAPTURE : undefined, next ? SCREEN_PUBLISH : undefined);
      setScreenOn(next);
      setMediaError(null);
      refreshTiles();
    } catch (e) {
      /* Cancelling the OS picker throws — that is a choice, not a fault. */
      const name = e instanceof Error ? e.name : "";
      if (name !== "NotAllowedError" && name !== "AbortError") {
        setMediaError(explainMediaError("screen share", e));
      }
      setScreenOn(false);
    } finally {
      setMediaBusy(false);
    }
  }, [mediaBusy, screenOn, refreshTiles, untilGranted]);

  const refreshCameras = useCallback(
    () =>
      Promise.all([
        Room.getLocalDevices("videoinput", false),
        Room.getLocalDevices("audioinput", false),
        Room.getLocalDevices("audiooutput", false),
      ])
        .then(([cams, audio, outs]) => {
          setCameras(cams);
          setMics(audio);
          setSpeakers(outs);
          const room = roomRef.current;
          setActiveCameraId(room?.getActiveDevice("videoinput") ?? null);
          setActiveMicId(room?.getActiveDevice("audioinput") ?? null);
          setActiveSpeakerId(room?.getActiveDevice("audiooutput") ?? null);
        })
        .catch(() => {
          /* no-op */
        }),
    []
  );

  useEffect(() => {
    refreshCameras();
    const md = navigator.mediaDevices;
    if (!md?.addEventListener) return;
    md.addEventListener("devicechange", refreshCameras);
    return () => md.removeEventListener("devicechange", refreshCameras);
  }, [refreshCameras]);

  const switchCamera = useCallback(
    async (deviceId: string) => {
      const room = roomRef.current;
      if (!room) return;
      try {
        await room.switchActiveDevice("videoinput", deviceId);
        setActiveCameraId(deviceId);
      } catch (e) {
        console.warn("camera switch failed", e);
        setMediaError(explainMediaError("camera", e));
      }
    },
    []
  );

  const switchMic = useCallback(
    async (deviceId: string) => {
      const room = roomRef.current;
      if (!room) return;
      try {
        await room.switchActiveDevice("audioinput", deviceId);
        setActiveMicId(deviceId);
      } catch (e) {
        console.warn("mic switch failed", e);
        setMediaError(explainMediaError("microphone", e));
      }
    },
    []
  );

  const switchSpeaker = useCallback(async (deviceId: string) => {
    const room = roomRef.current;
    if (!room) return;
    try {
      await room.switchActiveDevice("audiooutput", deviceId);
      setActiveSpeakerId(deviceId);
    } catch (e) {
      console.warn("speaker switch failed", e);
      setMediaError(explainMediaError("speaker", e));
    }
  }, []);

  const setOutputVolume = useCallback((v: number) => {
    const clamped = Math.max(0, Math.min(1, v));
    outputVolumeRef.current = clamped;
    setOutputVolumeState(clamped);
    document.querySelectorAll<HTMLMediaElement>("audio[data-lk-track-id], audio").forEach((el) => {
      if (el.srcObject) el.volume = clamped;
    });
  }, []);

  const getMicStreamTrack = useCallback((): MediaStreamTrack | null => {
    const room = roomRef.current;
    const pub = room?.localParticipant.getTrackPublication(Track.Source.Microphone);
    return pub?.track?.mediaStreamTrack ?? null;
  }, []);

  const toggleCam = useCallback(async () => {
    const room = roomRef.current;
    if (!room || mediaBusy) return;
    setMediaBusy(true);
    setMediaError(null);
    try {
      const next = !camOn;
      noteRoomAction(roomId, next ? "camera_on" : "camera_off");
      if (next) await untilGranted();
      await room.localParticipant.setCameraEnabled(next);
      setCamOn(next);
      logRoomEvent(roomId, next ? "camera_on" : "camera_off");
      refreshTiles();

      refreshCameras();
    } catch (e) {
      console.warn("camera toggle failed", e);
      setMediaError(explainMediaError("camera", e));
    } finally {
      setMediaBusy(false);
    }
  }, [camOn, mediaBusy, refreshTiles, refreshCameras, roomId, untilGranted]);

  /* A tap on an emoji: on your own screen at once, every one. To the
     room in packets: the first tap after a pause goes straight out, and
     taps after it travel together every FLUSH_MS, so tapping as fast as
     you like is a few packets a second (crowdTalk.ts). */
  const sendReaction = useCallback(
    (emoji: string) => {
      const room = roomRef.current;
      voices.react(room?.localParticipant.identity || userId || guestId, emoji);
      if (!room || room.state !== ConnectionState.Connected) return;
      const out = (outboxRef.current ??= { box: new ReactionOutbox(), sentAt: -Infinity, timer: null });
      out.box.add(emoji);
      const flush = () => {
        out.timer = null;
        out.sentAt = performance.now();
        const live = roomRef.current;
        const packets = out.box.flush();
        if (!live || live.state !== ConnectionState.Connected) return;
        for (const { e, n } of packets) {
          const msg: DataMsg = { t: "reaction", e, u: usernameRef.current, n };
          live.localParticipant
            .publishData(new TextEncoder().encode(JSON.stringify(msg)), { reliable: false })
            .catch(() => {});
        }
      };
      const wait = out.sentAt + FLUSH_MS - performance.now();
      if (wait <= 0) flush();
      else out.timer ??= setTimeout(flush, wait);
    },
    [voices, userId, guestId]
  );
  useEffect(
    () => () => {
      if (outboxRef.current?.timer) clearTimeout(outboxRef.current.timer);
    },
    []
  );

  const sid = useCallback(() => sidRef.current, []);
  /* The call itself, for what reads it frame by frame without a render
     (useVoiceOutlines); null between calls. */
  const liveRoom = useCallback(() => roomRef.current, []);

  /* For the recorder (lib/filming.ts): is a camera or a shared screen
     that someone has on still on its way here? The people in a call and
     what they are sending are known the moment it connects; the pictures
     themselves arrive a little after. */
  const videoWaiting = useCallback(() => {
    const room = roomRef.current;
    if (!room) return false;
    for (const rp of room.remoteParticipants.values()) {
      for (const pub of rp.getTrackPublications()) {
        const camera = pub.source === Track.Source.Camera;
        if (!camera && pub.source !== Track.Source.ScreenShare) continue;
        if (camera && pub.isMuted) continue; // a muted camera is one that is off
        if (!pub.track) return true;
      }
    }
    return false;
  }, []);

  return {
    connected,
    /* People in the call without an account (they hold no seat). */
    guests,
    /* Our own connection to the call, the last one if it has ended; null
       if there never was one. */
    sid,
    liveRoom,
    videoWaiting,
    /* Non-null → the audience-overflow broadcast view is in effect. */
    hlsMode,
    /* Re-run the token request / connection attempt (used to leave HLS
       mode when the live playlist dies — the server will hand out a
       WebRTC token once hls_url is gone). */
    retryConnect: useCallback(() => setConnectNonce((n) => n + 1), []),
    micOn,
    camOn,
    mediaBusy,
    mediaError,
    audioBlocked,
    /* Bumps each time the call comes back after a drop; when it happened. */
    reconnects,
    lastDropAt,
    /* ?avdebug=1 overlay: where in the chain audio/video is breaking. */
    debugSnapshot: () => {
      const room = roomRef.current;
      if (!room) return { state: "no-room" };
      return {
        state: room.state,
        me: room.localParticipant?.identity,
        canPublish,
        granted,
        canPlayAudio: room.canPlaybackAudio,
        localTracks: [...room.localParticipant.trackPublications.values()].map(
          (p) => `${p.kind}:${p.isMuted ? "muted" : "LIVE"}`
        ),
        remotes: [...room.remoteParticipants.values()].map((p) => ({
          id: p.identity,
          tracks: [...p.trackPublications.values()].map(
            (t) => `${t.kind}:${t.isSubscribed ? "sub" : "NOT-SUB"}:${t.isMuted ? "muted" : "LIVE"}`
          ),
        })),
      };
    },
    enableAudio: () => {
      unlockRef.current();
    },
    clearMediaError: () => setMediaError(null),
    toggleMic,
    toggleCam,
    cameras,
    activeCameraId,
    switchCamera,
    mics,
    activeMicId,
    switchMic,
    speakers,
    activeSpeakerId,
    switchSpeaker,
    outputVolume,
    setOutputVolume,
    getMicStreamTrack,
    screenOn,
    toggleScreenShare,
    sendReaction,
    voices,
    speakingIds,
    videoTiles,
  };
}
