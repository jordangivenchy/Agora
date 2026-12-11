"use client";

/* The home carousel's "What's new" slide: a path of stops (lib/updates,
   pathStops), the ones behind you added, the one ahead on the way. Pick
   a stop and the column beside the path says what it is; "See every
   update" opens /updates, where everything is listed.

   Which stop is picked is the carousel's to hold (HeroCarousel), not
   this slide's: the strip draws a second copy of its first and last
   slides so it can loop, and the copy must show the same stop.

   On a phone there is no room for the column or the stops' names: the
   path is its dots, the picked stop is written under it, and a tap
   anywhere off a dot opens the page (the carousel's own tap rule). */

import type { MouseEvent as ReactMouseEvent } from "react";
import { dayLabel, type Update } from "@/lib/updates";

const when = (u: Update, full = false) => (u.state === "next" ? "On the way" : dayLabel(u.date, full));

export default function UpdatesSlide({ stops, shown, i, total, phone, onPick, onOpen, onTap }: {
  stops: Update[];
  shown: Update;
  i: number;
  total: number;
  phone: boolean;
  onPick: (id: string) => void;
  /** Open /updates, behind the loading screen. */
  onOpen: () => void;
  onTap: (e: ReactMouseEvent) => void;
}) {
  /* A plain click goes the carousel's way (the loading screen first, a
     live call kept); a new tab or a modified click is the browser's. */
  const open = (e: ReactMouseEvent) => {
    e.stopPropagation();
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onOpen();
  };
  return (
    <div
      className="carousel-item updates"
      role="group"
      aria-label={`Slide ${i + 1} of ${total}`}
      style={phone ? { cursor: "pointer" } : undefined}
      onClick={phone ? onTap : undefined}
    >
      <div className="upd-main">
        <div className="upd-head">
          <div className="upd-title">What&apos;s new on AgoraSphere</div>
          <div className="upd-sub">What we&apos;ve added lately, and what&apos;s on the way.</div>
        </div>
        <ol className="upd-path" aria-label="Updates, oldest first">
          {stops.map((s, n) => {
            const on = s.id === shown.id;
            const toNext = stops[n + 1]?.state === "next";
            return (
              <li key={s.id} className={`upd-stop${s.state === "next" ? " next" : ""}${on ? " on" : ""}${toNext ? " to-next" : ""}`}>
                <button
                  type="button"
                  className="upd-stop-btn"
                  aria-pressed={on}
                  aria-label={`${when(s, true)}: ${s.title}`}
                  onClick={(e) => { e.stopPropagation(); onPick(s.id); }}
                >
                  <span className="upd-stop-when">{when(s)}</span>
                  <span className="upd-stop-dot" aria-hidden="true" />
                  <span className="upd-stop-name">{s.title}</span>
                </button>
              </li>
            );
          })}
        </ol>
        {/* Narrow screens, where the column is gone: the picked stop. */}
        <div className="upd-picked">
          <div className="upd-picked-name"><span>{when(shown)}</span> · {shown.title}</div>
          <p className="upd-picked-text">{shown.text}</p>
          <a className="upd-more" href="/updates" onClick={open}>See every update</a>
        </div>
      </div>
      <div className="carousel-panel upd-panel" aria-live="polite">
        <div className="upd-panel-when">{shown.state === "next" ? "On the way" : `Added ${dayLabel(shown.date, true)}`}</div>
        <div className="upd-panel-title">{shown.title}</div>
        <p className="upd-panel-text">{shown.text}</p>
        <a className="carousel-watch-btn upd-all" href="/updates" onClick={open}>See every update</a>
      </div>
    </div>
  );
}
