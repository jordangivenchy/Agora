"use client";

/* A recording's fact checks on the replay page (DebateReplay): the card
   over the video while playback is at a checked claim, and the list in
   the side panel, each with what was said as the transcript has it, the
   verdict, why, and the pages it rests on. Made by AI from a transcript
   that can mishear (lib/factCheck): the list says so. */

import { Icon } from "@/components/icons";
import { VERDICT_COLOR, VERDICT_LABEL, hostOf, type FactCheck, type Verdict } from "@/lib/factCheck/verdicts";
import { quoteRange } from "@/lib/factCheck/inline";
import "./fact-checks.css";

/** The verdict: a dot and the word, in its colour. No tinted box (Jordan,
    2026-11-15: no tinted boxes anywhere). */
export function VerdictPill({ verdict }: { verdict: Verdict }) {
  const color = VERDICT_COLOR[verdict];
  return (
    <span className="fc-pill" style={{ color }}>
      <span className="fc-dot" style={{ background: color }} aria-hidden />
      {VERDICT_LABEL[verdict]}
    </span>
  );
}

/** A transcript line's words, with the words a check quotes underlined
    in its verdict's colour (lib/factCheck/inline). */
export function MarkedLine({ text, checks }: { text: string; checks: FactCheck[] }) {
  const ranges = checks
    .map((c) => ({ c, r: quoteRange(text, c.quote) }))
    .filter((x): x is { c: FactCheck; r: { start: number; end: number } } => !!x.r)
    .sort((a, b) => a.r.start - b.r.start);
  if (!ranges.length) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const { c, r } of ranges) {
    if (r.start < at) continue; // overlaps the one before
    parts.push(text.slice(at, r.start));
    parts.push(
      <span key={c.id} className="fc-said" style={{ textDecorationColor: VERDICT_COLOR[c.verdict] }}>
        {text.slice(r.start, r.end)}
      </span>
    );
    at = r.end;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}

/** Under the transcript line it was said in: the verdict, why, and the
    pages it rests on, as plain text on the page. */
export function InlineCheck({ check }: { check: FactCheck }) {
  const color = VERDICT_COLOR[check.verdict];
  return (
    <div className="fc-inline">
      <span className="fc-inline-verdict" style={{ color }}>
        <span className="fc-dot" style={{ background: color }} aria-hidden />
        {VERDICT_LABEL[check.verdict]}
      </span>
      <span className="fc-inline-why">{check.explanation ?? check.claim}</span>
      {check.sources.map((s) => (
        <a key={s.url} className="fc-inline-src" href={s.url} target="_blank" rel="noopener noreferrer nofollow" onClick={(e) => e.stopPropagation()}>
          {s.title}
        </a>
      ))}
    </div>
  );
}

/** Over the picture, top left, while its moment plays. */
export function FactCheckOverlay({ check, speaker, onOpen, onDismiss }: { check: FactCheck; speaker: string; onOpen: () => void; onDismiss: () => void }) {
  return (
    <div className="fc-overlay" role="status" aria-live="polite" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <div className="fc-overlay-head">
        <VerdictPill verdict={check.verdict} />
        <span className="fc-kicker">Fact check</span>
        <button className="fc-overlay-x" onClick={onDismiss} aria-label="Hide this fact check" title="Hide">
          <Icon name="x" size={13} />
        </button>
      </div>
      {/* The claim opens the details too: on a phone it's the only way there. */}
      <button className="fc-overlay-claim" onClick={onOpen}>
        {check.claim}
      </button>
      <button className="fc-overlay-more" onClick={onOpen}>
        <span>{speaker}</span>
        <span className="fc-overlay-why">
          Why <Icon name="chevron-right" size={12} />
        </span>
      </button>
    </div>
  );
}

/** One check in the side panel. */
export function FactCheckItem({
  check,
  speaker,
  time,
  current,
  onSeek,
  itemRef,
}: {
  check: FactCheck;
  speaker: string;
  time: string;
  current: boolean;
  /** Absent when the recording can't be played. */
  onSeek?: () => void;
  itemRef?: (el: HTMLElement | null) => void;
}) {
  return (
    <article ref={itemRef} className={`fc-item${current ? " current" : ""}`}>
      <div className="fc-item-head">
        <VerdictPill verdict={check.verdict} />
        <span className="dr-spacer" />
        {onSeek ? (
          <button className="fc-time" onClick={onSeek} title="Jump to this moment">
            <Icon name="play" size={10} style={{ fill: "currentColor" }} /> {time}
          </button>
        ) : (
          <span className="fc-time is-static">{time}</span>
        )}
      </div>
      <p className="fc-claim">{check.claim}</p>
      {check.quote && (
        <p className="fc-quote">
          <span className="fc-quote-who">{speaker}</span>, as transcribed: “{check.quote}”
        </p>
      )}
      {check.explanation && <p className="fc-why">{check.explanation}</p>}
      {check.sources.length > 0 && (
        <ul className="fc-sources">
          {check.sources.map((s) => (
            <li key={s.url}>
              <a href={s.url} target="_blank" rel="noopener noreferrer nofollow">
                {s.title}
              </a>
              <span className="fc-host">{hostOf(s.url)}</span>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

export const FACT_CHECK_NOTE =
  "Checked by AI against Wikipedia, from a transcript that can mishear what was said. It can be wrong.";
