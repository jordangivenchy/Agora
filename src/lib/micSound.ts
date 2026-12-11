/* How a speaker's microphone is treated before it is sent to the room.

   Until 2026-12-10 the call library's own defaults decided it, and
   Jordan, listening back to a recording: "I feel like there's an issue
   with picking up audio. And mic audio is not the best." Measured on
   three recordings: no room sound at all between words, and a few spots
   each half minute where the voice dropped out and snapped back. Three
   things cut a voice like that, and two of them are ours to turn off
   for everyone:

   - "voice isolation", a second, harder noise remover some browsers
     have (Safari). Off: the ordinary noise suppression is enough.
   - not sending anything while the mic is quiet (the call's `dtx`,
     set where the call is made, useAgoraCall). Off: the start of a word
     after a pause no longer has to wake the line up.
   - the browser's noise suppression and automatic volume. These stay on
     by default, because most people speak into a laptop in a room with a
     fan in it. "Original mic sound" turns both off, for someone with a
     good microphone in a quiet room: the voice goes out as the
     microphone hears it. Echo cancelling stays on either way, or anyone
     listening on speakers would send the room back to itself.

   The choice is the person's own, kept on their device across rooms. */

import { useSyncExternalStore } from "react";

const KEY = "agora:mic-original";

export interface MicCapture {
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  voiceIsolation: boolean;
}

/** What the browser is asked for when it opens the microphone. */
export function micCapture(original: boolean): MicCapture {
  return {
    echoCancellation: true,
    noiseSuppression: !original,
    autoGainControl: !original,
    voiceIsolation: false,
  };
}

const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  window.addEventListener("storage", l);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", l);
  };
};

/** The person asked for their microphone as it is. */
export function readOriginalMic(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setOriginalMic(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(KEY, "1");
    else window.localStorage.removeItem(KEY);
  } catch {
    /* private mode: the choice lasts as long as the page, through the listeners */
  }
  for (const l of listeners) l();
}

export function useOriginalMic(): boolean {
  return useSyncExternalStore(subscribe, readOriginalMic, () => false);
}
