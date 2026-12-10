"use client";

/* The emoji tray above the React button. It stays open: tap as often as
   you like, or hold one down and it keeps going. That is only bearable
   because of where the emoji go: out of your own figure in the crowd, at
   its size, not across everyone's screen (CrowdVoices.tsx), and to the
   room in a few packets a second however fast you tap (crowdTalk.ts).
   It closes on the React button, on Escape (the page's), or on a press
   anywhere else. */

import { useEffect, useRef } from "react";
import { REACTIONS } from "./crowdTalk";

/** Held this long, an emoji starts repeating; then one every so often. */
const HOLD_MS = 320;
const REPEAT_MS = 110;

export default function ReactionPicker({ onPick, onClose }: { onPick: (emoji: string) => void; onClose: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const holdRef = useRef<{ wait: ReturnType<typeof setTimeout> | null; every: ReturnType<typeof setInterval> | null }>({ wait: null, every: null });
  const pickRef = useRef(onPick);
  const closeRef = useRef(onClose);
  useEffect(() => {
    pickRef.current = onPick;
    closeRef.current = onClose;
  });

  const stop = () => {
    const h = holdRef.current;
    if (h.wait) clearTimeout(h.wait);
    if (h.every) clearInterval(h.every);
    h.wait = h.every = null;
  };
  const start = (emoji: string) => {
    stop();
    pickRef.current(emoji);
    holdRef.current.wait = setTimeout(() => {
      holdRef.current.every = setInterval(() => pickRef.current(emoji), REPEAT_MS);
    }, HOLD_MS);
  };

  useEffect(() => {
    const away = (e: PointerEvent) => {
      const box = boxRef.current;
      const at = e.target as Node | null;
      /* The tray, or the button it belongs to (which closes it itself). */
      if (!box || (at && box.parentElement?.contains(at))) return;
      closeRef.current();
    };
    document.addEventListener("pointerdown", away, true);
    const h = holdRef.current;
    return () => {
      document.removeEventListener("pointerdown", away, true);
      if (h.wait) clearTimeout(h.wait);
      if (h.every) clearInterval(h.every);
    };
  }, []);

  return (
    <div className="ag-react-picker" ref={boxRef} role="group" aria-label="Send a reaction">
      {REACTIONS.map((e) => (
        <button
          key={e}
          type="button"
          className="ag-react-emoji"
          aria-label={`React with ${e}`}
          onPointerDown={(ev) => {
            if (ev.button === 0) start(e);
          }}
          onPointerUp={stop}
          onPointerCancel={stop}
          onPointerLeave={stop}
          onContextMenu={(ev) => ev.preventDefault()}
          /* A press already sent it; this is the keyboard's. */
          onClick={(ev) => {
            if (ev.detail === 0) onPick(e);
          }}
        >
          {e}
        </button>
      ))}
    </div>
  );
}
