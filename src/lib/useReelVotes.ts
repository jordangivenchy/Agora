"use client";

import { useEffect } from "react";
import { REEL_VOTE_EVENT, type ReelVote } from "@/lib/clipReel";

/** A vote cast in the full-screen clips (components/clips/ClipReel), for
    the page under them to show on its own card of the same post. */
export default function useReelVotes(onVote: (v: ReelVote) => void) {
  useEffect(() => {
    const hear = (e: Event) => onVote((e as CustomEvent<ReelVote>).detail);
    window.addEventListener(REEL_VOTE_EVENT, hear);
    return () => window.removeEventListener(REEL_VOTE_EVENT, hear);
  }, [onVote]);
}
