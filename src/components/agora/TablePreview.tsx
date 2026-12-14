"use client";

/* The roundtable with a made-up panel talking at it, for looking at the
   table, the gallery and the camera's cuts without a call, an account
   or the database (app/dev/table). The conversation is a script: who
   talks from when to when, with a "yeah", a stretch of two people
   talking over each other, and a silence in it, so every rule of
   tableCam is on show. Live, the scene directs itself from the script
   as it would from a call; held (`at`), the picture is the one the same
   rules give a finished discussion at that second. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Amphitheater from "./Amphitheater";
import { TABLE_CUTS, WIDE, shotsFor, type Shot } from "./tableCam";
import { seatPeople } from "./tableLayout";
import type { TablePerson } from "./TableScene3D";
import type { Turn } from "@/lib/floor";
import CreateRoomModal from "@/components/CreateRoomModal";
import "@/app/agora/agora.css";

const NAMES = ["Ana Reyes", "Ben Okafor", "Cy Tanaka", "Dee Marsh", "Eli Novak", "Fay Lindqvist", "Gus Ferreira", "Hana Suzuki"];

/** A panel of `n`, the first of them the host. */
function panel(n: number): TablePerson[] {
  return NAMES.slice(0, n).map((name, i) => ({ id: `p${i}`, name, side: i === 0 ? null : i % 2 ? "pro" : "con" }));
}

/** Forty-odd seconds of talk for a panel of `n`. Seconds. */
export function sampleTalk(n: number): { turns: Turn[]; length: number } {
  const id = (i: number) => `p${i % n}`;
  const turns: Turn[] = [
    { id: id(0), from: 1.5, to: 9, text: "Opening." },
    { id: id(1), from: 5, to: 5.4, text: "Yeah." }, // no cut
    { id: id(1), from: 9.3, to: 16, text: "A reply." },
    { id: id(2), from: 13.5, to: 20.5, text: "Talking over the reply, then alone." }, // wide, then close
    // 20.5 to 25: nobody (wide)
    { id: id(3), from: 25, to: 28.6, text: "First sentence." },
    { id: id(3), from: 29, to: 33, text: "Second sentence, after a breath." }, // one shot
    { id: id(0), from: 31, to: 31.5, text: "Mm." }, // no cut
    { id: id(4), from: 33.4, to: 34.6, text: "A quick remark." }, // long enough to take the picture
    { id: id(0), from: 34.8, to: 41, text: "Closing." }, // talking at once, but the cut waits out the hold
  ];
  return { turns, length: 44 };
}

const who = (people: TablePerson[], id: string) => people.find((p) => p.id === id)?.name.split(" ")[0] ?? id;
const shotText = (people: TablePerson[], shot: Shot) => (shot.kind === "wide" ? "Wide" : `Close on ${who(people, shot.id)}`);

export default function TablePreview({ people: n, audience, at, form = false }: { people: number; audience: number; at: number | null; form?: boolean }) {
  const [formOpen, setFormOpen] = useState(form);
  const people = useMemo(() => seatPeople(panel(n), "p0"), [n]);
  const { turns, length } = useMemo(() => sampleTalk(n), [n]);
  const cuts = useMemo(() => shotsFor(turns, length), [turns, length]);
  const held = at != null;

  /* The script's clock: held at `at`, or running round. */
  const startRef = useRef<number | null>(null);
  const clock = useCallback(() => {
    if (at != null) return at;
    if (typeof performance === "undefined") return 0;
    startRef.current ??= performance.now();
    return ((performance.now() - startRef.current) / 1000) % length;
  }, [at, length]);
  const talking = useCallback(() => {
    const t = clock();
    return turns.filter((turn) => turn.id && turn.from <= t && t < turn.to).map((turn) => turn.id as string);
  }, [clock, turns]);

  const heldShot = useMemo(() => {
    if (at == null) return null;
    let shot: Shot = WIDE;
    for (const cut of cuts) if (cut.at <= at) shot = cut.shot;
    return shot;
  }, [at, cuts]);

  /* The readout under the picture, a few times a second. */
  const [now, setNow] = useState({ t: at ?? 0, talking: [] as string[] });
  const [liveShot, setLiveShot] = useState<Shot>(WIDE);
  useEffect(() => {
    const tick = () => setNow({ t: clock(), talking: talking() });
    const first = window.setTimeout(tick, 0);
    if (held) return () => window.clearTimeout(first);
    const timer = window.setInterval(tick, 100);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [clock, talking, held]);
  const shot = heldShot ?? liveShot;
  const table = useMemo(() => ({ people, talking, shot: heldShot, onShot: setLiveShot }), [people, talking, heldShot]);

  const rows = people.filter((p) => turns.some((turn) => turn.id === p.id));
  return (
    <div style={{ position: "fixed", inset: 0, background: "#000", display: "flex", flexDirection: "column" }}>
      <div className="ag-root" style={{ position: "relative", flex: "1 1 auto", minHeight: 0 }}>
        <Amphitheater
          roomId="table-preview"
          proSpeakers={[]}
          conSpeakers={[]}
          stageStrip={[]}
          audience={[]}
          viewerCount={audience}
          view="audience"
          onSwitchView={() => undefined}
          table={table}
        />
      </div>
      {/* The "Start a room" form over it, to look at the format choice
          (shown while lib/features ROUNDTABLE is on). Do not press Create
          here: a development server writes to the real database. */}
      {form && <CreateRoomModal open={formOpen} onClose={() => setFormOpen(false)} />}
      <div style={{ flex: "0 0 auto", borderTop: "1px solid var(--edge)", padding: "10px 16px 12px", color: "#f5f5f0", fontSize: 13 }}>
        <div style={{ display: "flex", gap: 18, alignItems: "baseline", marginBottom: 8 }}>
          <strong style={{ fontWeight: 600 }}>{shotText(people, shot)}</strong>
          <span style={{ color: "rgba(245,245,240,0.6)" }}>
            {now.talking.length ? `Talking: ${now.talking.map((id) => who(people, id)).join(", ")}` : "Nobody talking"}
          </span>
          <span style={{ marginLeft: "auto", color: "rgba(245,245,240,0.6)", fontVariantNumeric: "tabular-nums" }}>
            {now.t.toFixed(1)} s of {length} · {audience} listening · hold {TABLE_CUTS.hold / 1000} s
          </span>
        </div>
        {/* Who talked when (a bar each), the cuts the rules make (the lines), and now. */}
        <div style={{ position: "relative" }}>
          {rows.map((p) => (
            <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 8, height: 14 }}>
              <span style={{ width: 34, fontSize: 11, color: "rgba(245,245,240,0.6)" }}>{who(people, p.id)}</span>
              <div style={{ position: "relative", flex: 1, height: 6 }}>
                {turns
                  .filter((turn) => turn.id === p.id)
                  .map((turn) => (
                    <span
                      key={turn.from}
                      style={{
                        position: "absolute",
                        left: `${(turn.from / length) * 100}%`,
                        width: `${((turn.to - turn.from) / length) * 100}%`,
                        top: 0,
                        bottom: 0,
                        borderRadius: 3,
                        background: shot.kind === "close" && shot.id === p.id ? "#ffb700" : "rgba(245,245,240,0.45)",
                      }}
                    />
                  ))}
              </div>
            </div>
          ))}
          <div style={{ position: "absolute", left: 42, right: 0, top: 0, bottom: 0, pointerEvents: "none" }}>
            {cuts.slice(1).map((cut) => (
              <span key={cut.at} title={shotText(people, cut.shot)} style={{ position: "absolute", left: `${(cut.at / length) * 100}%`, top: 0, bottom: 0, width: 1, background: "rgba(245,245,240,0.55)" }} />
            ))}
            <span style={{ position: "absolute", left: `${(now.t / length) * 100}%`, top: -2, bottom: -2, width: 2, background: "#2f7fe0" }} />
          </div>
        </div>
      </div>
    </div>
  );
}
