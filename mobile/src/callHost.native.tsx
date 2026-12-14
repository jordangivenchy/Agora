/* The whole app sits inside the LiveKit room, so any screen (the room,
   the mini-player) can read participants and drive the mic, and audio
   carries on wherever you navigate. The room connects while there is an
   active call; the native audio session is opened for the call's
   lifetime so playback continues with the screen off. */
import { useEffect, type ReactNode } from "react";
import { ConnectionState, RoomEvent, type RoomOptions } from "livekit-client";
import { loadLiveKit, type LiveKit } from "./livekit";
import { useCall } from "./callSession";
import { noteCall, noteCallGone } from "./callPresence";
import { countGuests } from "../../src/components/agora/roomPresence";

/* What is sent of the microphone, as the site has it since 2026-12-10
   (useAgoraCall; the site's lib/micSound.ts has why): sound keeps being
   sent while the mic is quiet (`dtx` off), so a word after a pause
   doesn't have to wake the line up and lose its start. Everything else
   stays the library's own.

   One object for the app's lifetime, never built in the render: the room
   component makes a new room whenever its options read differently, and
   a new room is a dropped call.

   The site's other half, "Original mic sound" (no noise suppression, no
   automatic volume), has no switch here, because on an iPhone nothing
   JavaScript can reach makes it true:
   - the browser-style asks (noiseSuppression: false and the rest) are
     read as "on" whatever is sent (@livekit/react-native-webrtc,
     ios/RCTWebRTC/WebRTCModule+RTCMediaStream.m, convertBoolToString
     tests the object, not its value);
   - the phone's own switches (AudioDeviceModule.setVoiceProcessingAGCEnabled
     and setVoiceProcessingBypassed) don't hold: the call engine sets them
     back from those same asks whenever it applies the microphone's
     settings, which it does when the mic starts sending and on unmute.
   It needs a change on the native side and a new build. */
const ROOM_OPTIONS: RoomOptions = { publishDefaults: { dtx: false } };

export function CallHost({ children }: { children: ReactNode }) {
  const { active, dropCall } = useCall();
  const lk = loadLiveKit();
  const roomId = active?.roomId ?? null;
  useEffect(() => {
    if (!lk || !roomId) return;
    /* A room is listened to out loud: the speaker by default, the
       phone's own route picker for headphones and AirPlay. */
    void lk.AudioSession.configureAudio({ ios: { defaultOutput: "speaker" }, android: { preferredOutputList: ["speaker", "bluetooth", "headset", "earpiece"], audioTypeOptions: lk.AndroidAudioTypePresets.communication } })
      .catch(() => undefined)
      .then(() => lk.AudioSession.startAudioSession());
    return () => {
      void lk.AudioSession.stopAudioSession();
    };
  }, [lk, roomId]);
  if (!lk) return <>{children}</>;
  /* The LiveKit room stays in the tree whether or not a call is on:
     swapping it in around the app would remount everything under it,
     the navigator included, and every join would land back on the home
     tab. With no token it simply doesn't connect. */
  const Room = lk.LiveKitRoom;
  return (
    <Room serverUrl={active?.serverUrl} token={active?.token} connect={!!active} audio={false} video={false} options={ROOM_OPTIONS} onDisconnected={dropCall}>
      <Presence lk={lk} roomId={roomId} />
      {children}
    </Room>
  );
}

/* What the call knows that the seats don't, told to the rest of the app
   (callPresence): which connection is this phone's, and how many people
   are listening without an account. */
function Presence({ lk, roomId }: { lk: LiveKit; roomId: string | null }) {
  const room = lk.useRoomContext();
  useEffect(() => {
    if (!roomId) return;
    const note = () => {
      if (room.state !== ConnectionState.Connected) return;
      noteCall(roomId, room.localParticipant.sid, countGuests([room.localParticipant.identity, ...[...room.remoteParticipants.values()].map((p) => p.identity)]));
    };
    const changed = (state: ConnectionState) => {
      if (state === ConnectionState.Disconnected) noteCallGone();
      else note();
    };
    note();
    room.on(RoomEvent.ConnectionStateChanged, changed).on(RoomEvent.ParticipantConnected, note).on(RoomEvent.ParticipantDisconnected, note);
    return () => {
      room.off(RoomEvent.ConnectionStateChanged, changed).off(RoomEvent.ParticipantConnected, note).off(RoomEvent.ParticipantDisconnected, note);
      noteCallGone();
    };
  }, [room, roomId]);
  return null;
}
