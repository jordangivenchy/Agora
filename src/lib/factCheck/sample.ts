/* Sample fact checks for looking at the fact-check UI on a dev server,
   before any recording has been checked for real. Opened with
   ?sample=factchecks on a recording's page; development builds only
   (DebateReplay on the site, app/replay/[id] in the app). Never stored.

   One of each verdict, placed on real moments of the recording (its
   transcript lines) and given to whoever spoke there, so the card, the
   seek-bar marks and the list line up with the video. */

import type { FactCheck } from "./verdicts";

const SAMPLES: Omit<FactCheck, "id" | "offset_seconds" | "end_seconds" | "speaker_id">[] = [
  {
    quote: "the Eiffel Tower went up in 1889, for the World's Fair",
    claim: "The Eiffel Tower was finished in 1889, for the World's Fair.",
    verdict: "true",
    explanation: "Wikipedia says construction finished on 31 March 1889, in time for the Exposition Universelle.",
    sources: [{ title: "Eiffel Tower", url: "https://en.wikipedia.org/wiki/Eiffel_Tower" }],
  },
  {
    quote: "you can see the Great Wall from the Moon",
    claim: "The Great Wall of China can be seen from the Moon with the naked eye.",
    verdict: "false",
    explanation: "Wikipedia says it can't be seen from the Moon, and is hard to make out even from low Earth orbit.",
    sources: [{ title: "Great Wall of China", url: "https://en.wikipedia.org/wiki/Great_Wall_of_China" }],
  },
  {
    quote: "Napoleon was famously tiny",
    claim: "Napoleon was unusually short.",
    verdict: "misleading",
    explanation: "He was about 1.69 m (5 ft 7 in), average for his time. The idea comes partly from French inches being longer than English ones.",
    sources: [{ title: "Napoleon complex", url: "https://en.wikipedia.org/wiki/Napoleon_complex" }],
  },
  {
    quote: "bus ridership here doubled last year",
    claim: "Bus ridership in the city doubled last year.",
    verdict: "unclear",
    explanation: "The sources found don't settle this either way.",
    sources: [],
  },
  {
    quote: "water boils at a lower temperature up a mountain",
    claim: "Water boils at a lower temperature at high altitude.",
    verdict: "true",
    explanation: "Wikipedia says the boiling point falls as air pressure drops, so water boils below 100 °C at altitude.",
    sources: [
      { title: "Boiling point", url: "https://en.wikipedia.org/wiki/Boiling_point" },
      { title: "High-altitude cooking", url: "https://en.wikipedia.org/wiki/High-altitude_cooking" },
    ],
  },
];

/** Five sample checks spread over the recording's transcript, one per
    line picked; a transcript with fewer lines than that gets them every
    24 s from its first line (or from 0:08 with no transcript at all).
    Lines said after the recorder stopped are passed over. */
export function sampleFactChecks(
  lines: { offset_seconds: number | null; user_id: string | null; content?: string }[],
  recording?: { recording_started_at: string | null; recording_ended_at: string | null } | null
): FactCheck[] {
  const length = recording?.recording_started_at && recording.recording_ended_at
    ? (Date.parse(recording.recording_ended_at) - Date.parse(recording.recording_started_at)) / 1000
    : NaN;
  const timed = lines
    .filter((l): l is { offset_seconds: number; user_id: string | null; content?: string } => typeof l.offset_seconds === "number" && Number.isFinite(l.offset_seconds))
    .filter((l) => !(length > 0) || l.offset_seconds <= length - 6)
    .sort((a, b) => a.offset_seconds - b.offset_seconds);
  const enough = timed.length >= SAMPLES.length;
  return SAMPLES.map((s, i) => {
    const offset = enough
      ? timed[Math.floor(((i + 0.5) / SAMPLES.length) * timed.length)].offset_seconds
      : (timed[0]?.offset_seconds ?? 8) + i * 24;
    /* Whoever was speaking then: the last line that started by it. Its
       first words stand in for the quote, so the transcript shows them
       marked (the claim itself stays made up). */
    const line = timed.filter((l) => l.offset_seconds <= offset).at(-1);
    const words = line?.content?.split(/\s+/).filter(Boolean) ?? [];
    const quote = enough && words.length >= 2 ? words.slice(0, 6).join(" ") : s.quote;
    return { ...s, quote, id: `sample-${i + 1}`, offset_seconds: offset, end_seconds: offset + 6, speaker_id: line?.user_id ?? null };
  });
}
