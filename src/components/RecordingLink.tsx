"use client";

/* A link to a recording from a page drawn on the server (/replays).

   Drawn in the browser too, so the browser hears what the card had: the
   recording's whole id, its title and its picture (lib/urls replayPath
   keeps them). The page the link opens then has nothing to look up and
   can show that picture and title the instant it is pressed, where a
   link made on the server alone left it starting from grey boxes
   (Jordan, 2026-12-09: opening a recording should feel like YouTube). */

import type { ReactNode } from "react";
import Link from "next/link";
import { replayPath, type KnownRecording } from "@/lib/urls";
import { progressOnClick } from "@/lib/progress";

export default function RecordingLink({ room, className, children }: { room: KnownRecording; className?: string; children: ReactNode }) {
  return (
    <Link href={replayPath(room)} onClick={progressOnClick} className={className}>
      {children}
    </Link>
  );
}
