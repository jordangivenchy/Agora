"use client";

/* A discussion as a video card: the home feed's rows and the Trending
   grid (Jordan, 2026-12-06: as YouTube has them, the picture large and
   whole, nothing laid over it but its length — or, for a room on now, a
   LIVE mark). The card is the /replays page's (rp-* in globals.css). */

import { useState, type ReactNode } from "react";
import Link from "next/link";
import VerifiedMark from "@/components/VerifiedMark";
import "./video-card.css";

export interface VideoCardProps {
  href: string;
  /** In-app navigation; the plain link is the fallback. */
  onOpen?: () => void;
  title: string;
  /** The room's own still, else the host's picture, else a plain tile. */
  thumbnail?: string | null;
  face?: string | null;
  /** Bottom right of the picture: a recording's length, or how many are watching. */
  corner?: ReactNode;
  /** Top left of the picture, for a room that is on now. */
  badge?: "live" | "open" | null;
  host?: { id?: string | null; username?: string | null; name: string } | null;
  community?: string | null;
  /** "12 views · 3 days ago", "watching now". */
  meta: string;
}

export default function VideoCard({ href, onOpen, title, thumbnail, face, corner, badge, host, community, meta }: VideoCardProps) {
  /* The page behind the card is fetched ahead once the pointer, a finger
     or the keyboard is on it, so opening it has nothing to wait for
     (Jordan, 2026-12-09: a recording should open as a YouTube video
     does). Not for every card on screen: only the one about to be
     pressed (Next's own hover-triggered pattern: false until then). */
  const [intent, setIntent] = useState(false);
  const want = () => setIntent(true);
  return (
    <Link
      href={href}
      prefetch={intent ? null : false}
      onPointerEnter={want}
      onTouchStart={want}
      onFocus={want}
      onClick={onOpen ? (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); onOpen(); } : undefined}
      className="rp-card-link vc-card"
    >
      <span className="rp-thumb">
        {thumbnail ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumbnail} alt="" loading="lazy" decoding="async" />
        ) : face ? (
          <span className="rp-thumb-face">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={face} alt="" loading="lazy" decoding="async" />
          </span>
        ) : (
          <span className="rp-thumb-empty" aria-hidden="true" />
        )}
        {badge === "live" && <span className="vc-badge is-live">LIVE</span>}
        {badge === "open" && <span className="vc-badge is-open">OPEN · JOIN</span>}
        {corner && <span className="rp-length">{corner}</span>}
      </span>
      <span className="rp-motion">{title || "Discussion"}</span>
      <span className="rp-meta">
        {host && (
          <span className="rp-host">
            {host.name}<VerifiedMark id={host.id ?? undefined} username={host.username ?? undefined} />
            {community && <span className="vc-community"> · {community}</span>}
          </span>
        )}
        <span>{meta}</span>
      </span>
    </Link>
  );
}
