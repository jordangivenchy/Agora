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
import HostControls from "./HostControls";
import { aisleLine, outOfSeat, runsLine, stageRefusalText, type StageParticipant } from "./stage";
import type { User } from "@supabase/supabase-js";
import type { DebateRoom } from "@/types/database";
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

/* `stage`: a made-up room run as a line ("queue"), as a panel ("panel"),
   or by a database without the mode ("legacy"), with four hands up and,
   in a line, someone at the mic; and the host's controls over it. The
   seats, the aisle and the controls all read the same rules (stage.ts),
   so this is where to see that a raised hand walks out in a line and
   stays seated in a panel. Nothing here is in the database: the
   controls' buttons are refused there (nobody is signed in). */
const HANDS = [3, 7, 11, 5];
const ME = "host-me";

/* `move`: the room's small motions on a loop, a beat every so many
   seconds. Four people stand in line; on every other beat the one in
   front goes up to the mic and the rest walk up a place; whoever is at
   the mic talks for a beat and is quiet for a beat (the mic spot's
   light); and one more listener sits down each beat. */
const IN_LINE = 4;
const SEATED_AT_FIRST = 20;

export default function CrowdPreview({ people, guests, emoji, chat, about = "", invite = "", stage = "", move = 0 }: { people: number; guests: number; emoji: number; chat: number; about?: string; invite?: string; stage?: string; move?: number }) {
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    if (!move) return;
    const t = window.setInterval(() => setBeat((b) => b + 1), Math.max(1, move) * 1000);
    return () => clearInterval(t);
  }, [move]);
  const [aboutSlot, setAboutSlot] = useState<HTMLDivElement | null>(null);
  const [inviteUp, setInviteUp] = useState(true);
  const [supabase] = useState(() => createClient());
  const [bus] = useState(() => new VoiceBus());
  const [probe] = useState<CrowdProbe>(() => ({ locate: null, moving: null }));
  const [view, setView] = useState<AgoraView>("audience");
  const everyone = useMemo(
    () => Array.from({ length: people }, (_, i) => ({ id: `person-${i}`, username: `person${i}`, name: NAMES[i % NAMES.length], avatarUrl: null })),
    [people]
  );
  const staged = useMemo(() => {
    if (!stage) return null;
    const mode = stage === "queue" || stage === "panel" ? stage : undefined;
    const micId = mode === "panel" ? null : "person-1";
    const room = {
      id: NO_ROOM,
      host_id: ME,
      status: "live",
      stage_mode: mode,
      mic_user_id: micId,
      speaker_requests_locked: false,
      queue_auto_advance: false,
    } as unknown as DebateRoom & { stage_mode?: string | null; mic_user_id?: string | null };
    const seats = everyone.map((who, i) => {
      const hand = HANDS.indexOf(i);
      return {
        id: `row-${i}`,
        room_id: NO_ROOM,
        user_id: who.id,
        role: "spectator",
        stance: null,
        stage_role: who.id === micId || (mode === "panel" && i === 2) ? "speaker" : "audience",
        hand_raised_at: hand >= 0 ? new Date(Date.UTC(2026, 11, 13, 20, 0, hand)).toISOString() : null,
        left_at: null,
        mic_muted: false,
        user: { username: who.username, display_name: who.name, avatar_url: null },
      } as unknown as StageParticipant;
    });
    const face = (p: StageParticipant) => everyone.find((who) => who.id === p.user_id)!;
    const mic = runsLine(room) ? seats.find((p) => p.user_id === micId) : undefined;
    return {
      room,
      seats,
      seated: seats.filter((p) => p.stage_role === "audience" && !outOfSeat(p, room)).map(face),
      line: aisleLine(seats, room).map(face),
      mic: mic ? face(mic) : null,
    };
  }, [stage, everyone]);
  const moving = useMemo(() => {
    if (!move || staged || everyone.length < IN_LINE + 2) return null;
    const front = Math.floor(beat / 2) % (everyone.length - IN_LINE);
    return {
      line: everyone.slice(front, front + IN_LINE),
      mic: front > 0 ? everyone[front - 1] : null,
      talking: front > 0 && beat % 2 === 1,
      seated: everyone.slice(front + IN_LINE, front + IN_LINE + SEATED_AT_FIRST + beat),
    };
  }, [move, staged, everyone, beat]);
  const audience = staged ? staged.seated : moving ? moving.seated : everyone;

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
          viewerCount={moving ? moving.seated.length + guests : people + guests}
          probe={probe}
          view={view}
          onSwitchView={() => setView((v) => (v === "audience" ? "speaker" : "audience"))}
          speakerQueue={staged?.line ?? moving?.line}
          micHolder={staged?.mic ?? moving?.mic}
          micLive={moving?.talking}
        />
        <CrowdVoices bus={bus} probe={probe} />
        {staged && (
          <HostControls
            room={staged.room}
            participants={staged.seats}
            currentUser={{ id: ME } as User}
            myRole="host"
            onChanged={() => undefined}
          />
        )}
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
