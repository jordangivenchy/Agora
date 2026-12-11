/* A made-up audience for looking at the room cam (?sample=audience on a
   recording's page, and /dev/roomcam). Development only: real recordings
   so far have next to nobody in the seats. Nothing is stored; the same
   numbers give the same crowd every time, so two screenshots match. */

import { sortNotes, type CamNote, type CamPerson } from "@/components/agora/roomCamPlan";
import type { RoomCamData } from "./roomCamData";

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
  "hard disagree, the numbers from last year say the opposite",
];

function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `people` in the audience of a recording that began at `fromMs` and
    ran `seconds`: most there from the start, the rest arriving through
    the first two thirds, one in seven leaving early, and `chat` lines a
    second between them. */
export function sampleRoomCam(fromMs: number, seconds: number, people = 18, chat = 0.7): RoomCamData {
  const rnd = seeded(people * 7919 + 17);
  const length = Math.max(10, seconds) * 1000;
  const audience: CamPerson[] = Array.from({ length: people }, (_, i) => {
    const early = rnd() < 0.6;
    const from = early ? fromMs - 60_000 * rnd() : fromMs + length * 0.66 * rnd();
    const leaves = rnd() < 0.14;
    const to = leaves ? Math.max(from + 4000, fromMs + length * (0.3 + 0.6 * rnd())) : null;
    return { id: `sample-${i}`, from, to };
  }).sort((a, b) => a.from - b.from);
  const names = new Map(audience.map((p) => [p.id, NAMES[Number(p.id.slice(7)) % NAMES.length]]));
  const notes: CamNote[] = [];
  if (!audience.length) return { audience, notes, names };
  const every = 1000 / Math.max(0.05, chat);
  for (let at = fromMs + 600; at < fromMs + length && notes.length < 20_000; at += every * (0.4 + 1.2 * rnd())) {
    const who = audience[Math.floor(rnd() * audience.length)];
    const text = LINES[Math.floor(rnd() * LINES.length)];
    if (who.from <= at && (who.to === null || who.to > at)) notes.push({ id: who.id, at, text });
  }
  return { audience, notes: sortNotes(notes), names };
}
