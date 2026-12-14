"use client";

/* The bowl with a made-up crowd (app/dev/crowd): what CrowdVoices draws,
   driven by timers instead of a call and a chat. Development only. */

import { useEffect, useMemo, useState } from "react";
import Amphitheater from "./Amphitheater";
import CrowdVoices from "./CrowdVoices";
import type { AgoraView } from "./AgoraScene3D";
import { REACTIONS, VoiceBus, type CrowdProbe } from "./crowdTalk";
import AgoraSidebar from "./AgoraSidebar";
import RoomFrame from "./RoomFrame";
import InvitePrompt from "./InvitePrompt";
import { stageRefusalText } from "./stage";
import { createClient } from "@/lib/supabase-browser";
import "@/app/agora/agora.css";

const NAMES = ["Ana", "Ben", "Chidi", "Dara", "Eli", "Farah", "Gus", "Hana", "Ivo", "Jun", "Kemi", "Lior", "Mina", "Noor", "Otis", "Priya"];
const LINES = [
  "that's a fair point",
  "source?",
  "no way",
  "he didn't answer the question though",
  "lol",
  "can the next speaker talk about housing costs, that's what most of us came for",
  "agreed",
  "this is the best one so far",
  "wait what",
  "hard disagree, the numbers from last year say the opposite and everybody here knows it",
];

type Driver = { bus: VoiceBus; react: (person: number, emoji?: string, n?: number) => void; say: (person: number, text?: string, own?: boolean) => void };

/* A room that is not in the database: the chat reads nothing for it. */
const NO_ROOM = "00000000-0000-4000-8000-000000000000";
const ABOUT_SHORT = "Should cities cap rents? Two economists, twenty minutes each, then your questions.";
const ABOUT_LONG =
  "Should cities cap rents? Two economists, twenty minutes each, then your questions.\n\nHouse rules: one question per person, keep it under thirty seconds, and no reading out long quotes.\n\nSources both sides agreed to use are pinned in the community. We will stop on the hour, and the recording goes up tonight for anyone who has to leave early.";

export default function CrowdPreview({ people, guests, emoji, chat, about = "", invite = "" }: { people: number; guests: number; emoji: number; chat: number; about?: string; invite?: string }) {
  const [aboutSlot, setAboutSlot] = useState<HTMLDivElement | null>(null);
  const [inviteUp, setInviteUp] = useState(true);
  const [supabase] = useState(() => createClient());
  const [bus] = useState(() => new VoiceBus());
  const [probe] = useState<CrowdProbe>(() => ({ locate: null, moving: null }));
  const [view, setView] = useState<AgoraView>("audience");
  const audience = useMemo(
    () => Array.from({ length: people }, (_, i) => ({ id: `person-${i}`, username: `person${i}`, name: NAMES[i % NAMES.length], avatarUrl: null })),
    [people]
  );

  useEffect(() => {
    const total = people + guests;
    const idOf = (i: number) => (i < people ? `person-${i}` : `guest-${i}`);
    const nameOf = (i: number) => NAMES[i % NAMES.length];
    const anyone = () => Math.floor(Math.random() * Math.max(1, total));
    const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];
    const driver: Driver = {
      bus,
      react: (i, e = pick(REACTIONS), n = 1) => bus.react(idOf(i), e, n),
      say: (i, text = pick(LINES), own = false) => bus.say(idOf(i), nameOf(i), text, own),
    };
    (window as unknown as { __crowd?: Driver }).__crowd = driver;
    /* So many a second, on average, in ticks of a tenth of one. */
    const often = (perSecond: number, go: () => void) => {
      if (!perSecond) return null;
      return window.setInterval(() => {
        let due = perSecond / 10;
        while (due > 0) {
          if (Math.random() < due) go();
          due -= 1;
        }
      }, 100);
    };
    const reacting = often(emoji, () => driver.react(anyone(), undefined, 1 + Math.floor(Math.random() * 4)));
    const chatting = often(chat, () => driver.say(Math.floor(Math.random() * Math.max(1, people))));
    return () => {
      if (reacting) clearInterval(reacting);
      if (chatting) clearInterval(chatting);
      delete (window as unknown as { __crowd?: Driver }).__crowd;
    };
  }, [bus, people, guests, emoji, chat]);

  return (
    <div className="ag-root">
      <div className="ag-main">
        <Amphitheater
          roomId="crowd-preview"
          proSpeakers={[]}
          conSpeakers={[]}
          stageStrip={[]}
          audience={audience}
          viewerCount={people + guests}
          probe={probe}
          view={view}
          onSwitchView={() => setView((v) => (v === "audience" ? "speaker" : "audience"))}
        />
        <CrowdVoices bus={bus} probe={probe} />
        {invite && inviteUp && (
          <div className="ag-notices">
            <InvitePrompt
              inviterName="Dara"
              busy={false}
              refused={invite === "refused" ? stageRefusalText("invite_withdrawn") : null}
              onJoin={() => setInviteUp(false)}
              onDecline={() => setInviteUp(false)}
              onClose={() => setInviteUp(false)}
            />
          </div>
        )}
        {about && (
          <header className="ag-topbar" style={{ position: "absolute", top: 0, left: 0, right: 0, justifyContent: "flex-end" }}>
            <div className="ag-topbar-actions">
              <RoomFrame
                room={{ id: NO_ROOM, host_id: "host", framing: about === "host" ? null : { about: about === "2" ? ABOUT_LONG : ABOUT_SHORT } }}
                participants={[]}
                myRole={about === "host" ? "host" : "audience"}
                currentUserId={null}
                supabase={supabase}
                onChange={() => undefined}
                dockInto={aboutSlot}
              />
            </div>
          </header>
        )}
      </div>
      {about && <AgoraSidebar roomId={NO_ROOM} currentUser={null} aboutSlot={setAboutSlot} />}
    </div>
  );
}
