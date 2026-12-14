/* A made-up upright clip, for looking at the frame without a recording
   (/clip/sample/vertical on a dev server; lib/clipVertical). The people
   and the question are the mockup's. No video: the page runs the clock. */

import type { Turn } from "@/lib/floor";
import { factCard } from "./factLine";
import type { ClipScript, ClipSpeaker } from "./script";

const NAMES = ["Maya", "Theo", "Amir", "Sofia", "Kenji", "Lena", "Omar", "Priya", "Noor", "Iris", "Ben", "Dara", "Jun"];
const SAID = [
  "Free for who? The people paying for it aren't here.",
  "Most countries have free college, and their graduates are doing fine.",
  "Yeah.",
  "That depends what you count. Germany charges fees for some degrees, and living costs are not covered anywhere.",
  "So the question is who pays, not whether it is free.",
  "Right.",
  "A graduate earns more over a lifetime. Asking them to pay some of it back is not unfair.",
  "Unless the debt keeps people out in the first place, which is what the numbers on first-generation students show.",
  "[laughs]",
  "Then fund the people it keeps out, and leave the rest alone.",
  "That is the best argument anyone has made tonight.",
];
const CHAT = ["he didn't answer the question", "source?", "this is the best one so far", "no way", "agreed", "wait what", "fair point", "lol"];
const EMOJI = ["😂", "🔥", "👏", "😂", "🤔", "🔥"];

/** `people` on stage, `seats` in the audience, `length` seconds. */
export function sampleScript(people: number, seats = 80, length = 30): ClipScript {
  const n = Math.max(1, Math.min(NAMES.length, Math.floor(people)));
  const speakers: ClipSpeaker[] = Array.from({ length: n }, (_, i) => ({
    id: `speaker-${i}`,
    name: NAMES[i],
    avatar: null,
    side: i % 2 ? "con" : "pro",
  }));
  /* The talk goes round the first few, and reaches someone further down
     now and then: with more than nine, someone from the "+N" tile. */
  const who = (i: number) => (i % 4 === 3 ? (i * 5 + 3) % n : i % Math.min(n, 3));
  const turns: Turn[] = [];
  let at = 0.4;
  for (let i = 0; at < length; i++) {
    const text = SAID[i % SAID.length];
    const words = text.split(/\s+/).length;
    const takes = Math.max(0.6, words / 2.9);
    turns.push({ id: speakers[who(i)].id, from: at, to: Math.min(length, at + takes), text });
    at += takes + 0.25;
  }
  const audience = Array.from({ length: Math.max(0, Math.floor(seats)) }, (_, i) => ({
    id: `seat-${i}`,
    from: -600_000 + i * 1000,
    to: null,
  }));
  const names: [string, string][] = audience.slice(0, 40).map((p, i) => [p.id, NAMES[(i * 7 + 11) % NAMES.length]]);
  /* A busy chat, from all over the room: the frame shows a few of them. */
  const notes = audience.length
    ? Array.from({ length: Math.floor(length / 0.7) }, (_, i) => ({
        id: audience[(i * 7 + 1) % Math.min(audience.length, i % 3 === 2 ? 60 : 12)].id,
        at: 500 + i * 700,
        text: CHAT[i % CHAT.length],
      }))
    : [];
  const reactions = audience.length
    ? Array.from({ length: Math.floor(length / 0.9) }, (_, i) => ({
        id: audience[(i * 17 + 3) % audience.length].id,
        at: 300 + i * 900,
        e: EMOJI[i % EMOJI.length],
        n: 1 + (i % 2),
      }))
    : [];
  const claim = turns.find((t) => (t.text ?? "").startsWith("Most countries"));
  return {
    clipId: "sample",
    roomId: "sample-room",
    topic: "Should college be free for everyone?",
    video: null,
    length,
    speakers,
    turns,
    cards: claim
      ? [
          factCard(
            {
              verdict: "misleading",
              quote: "Most countries have free college",
              claim: "Most countries have free college",
              offset_seconds: claim.from,
              end_seconds: claim.to,
              sources: [
                { title: "Tuition fees", url: "https://en.wikipedia.org/wiki/Tuition_payments" },
                { title: "Education at a Glance", url: "https://www.oecd.org/education/" },
                { title: "Free education", url: "https://en.wikipedia.org/wiki/Free_education" },
                { title: "Higher education in Germany", url: "https://en.wikipedia.org/wiki/Education_in_Germany" },
                { title: "Student debt", url: "https://en.wikipedia.org/wiki/Student_debt" },
              ],
            },
            claim.from
          ),
        ]
      : [],
    showAudience: true,
    audience,
    notes,
    names,
    reactions,
  };
}
