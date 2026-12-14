/* Emoji on their way to the screen. They go straight to whatever draws
   them (reactions.tsx) and never through the call's own state: an emoji
   used to be a state change in the call, so each one drew the whole room
   screen again, twice (in, and out three seconds later). With a tray
   that stays open and a finger held on it, that is some twenty redraws
   a second. The site made the same move on 2026-12-10
   (components/agora/crowdTalk.ts, its VoiceBus). */

/** `from` is who sent it (the call's identity for them), which decides
    where along the bottom it comes up; `n` is how many taps it stands
    for. */
type Listener = (emoji: string, from: string | null, n: number) => void;
const listeners = new Set<Listener>();

export function onReaction(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function floatReaction(emoji: string, from: string | null, n = 1): void {
  const taps = Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
  listeners.forEach((fn) => fn(emoji, from, taps));
}
