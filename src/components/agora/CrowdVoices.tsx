"use client";

/* What the crowd says, drawn over the room: an emoji rising out of
   whoever sent it, and a line of chat over whoever wrote it. Where the
   bowl is in the picture, that is the person's own figure in their
   seat; where it is not (eye-level with the stage, a gallery of
   windows, a phone's flat stage), their emoji come up from one place
   along the bottom instead, so the people on stage still see the room
   react, and chat lines are left to the chat.

   Built for a crowd (crowdTalk.ts has the reasoning):
   - every emoji is drawn on one canvas, from a picture of each emoji
     made once. No element per emoji, and nothing passes through React.
   - the loop runs only while something is up.
   - a fixed number of emoji and of chat lines at once, whatever the
     size of the room. A line past the budget is a small mark over its
     writer; the chat itself has the words.

   A line's writer is ringed (2026-12-10, Jordan: "the chats are not
   connected to the individual in the crowd"): the line stood over the
   right figure on a hairline at a third strength, which among small
   figures read as a line floating over the room. The ring is sized to
   the figure, and the stem runs from it to the line. */

import { useEffect, useRef } from "react";
import { SayBudget, clipSay, edgeX, onLayer, sayMs, shownFor, type CrowdProbe, type Spot, type VoiceBus, type VoiceEvent } from "./crowdTalk";

/** Emoji up at once: a desktop, and anything narrower (a phone draws the
    room with less to spare). */
const CAP_WIDE = 240;
const CAP_NARROW = 110;
const NARROW = 640;
/** Chat lines up at once. */
const SAY_WIDE = 6;
const SAY_NARROW = 3;
/** How fast something pinned to a figure fades once the picture moves. */
const LET_GO_MS = 160;
const SPRITE = 72;
const EMOJI_FONT = `56px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;

interface Mote {
  sprite: CanvasImageSource;
  born: number;
  life: number;
  x: number;
  y: number;
  size: number;
  rise: number;
  sway: number;
  phase: number;
  /** It came out of a figure, not up from the bottom of the picture. */
  seated: boolean;
  /** When the picture began to move under it: it fades from then. */
  cut: number;
}

/** The ring round a line's writer, for a figure this tall on screen:
    how wide it is, and how far its top stands above the figure's head
    (where the stem starts). Never smaller than a ring can be seen at,
    never so large it reaches the line. */
export function ringFor(figure: number): { d: number; up: number } {
  const f = Math.max(0, figure);
  const d = Math.max(12, Math.min(f * 1.5, f + 12));
  return { d, up: Math.max(0, (d - f) / 2) };
}

export interface LinesWithin {
  left: number;
  right: number;
  top: number;
}
/** The whole picture is seen: a line keeps a finger's width from its sides. */
const WHOLE_PICTURE: LinesWithin = { left: 8, right: 8, top: 0 };

interface Line {
  id: string;
  el: HTMLDivElement;
  text: HTMLSpanElement;
  until: number;
  own: boolean;
  gone: boolean;
}

export default function CrowdVoices({
  bus,
  probe,
  lines = true,
  most,
  within,
}: {
  bus: VoiceBus;
  probe: CrowdProbe;
  lines?: boolean;
  /** Chat lines up at once, where the picture is too small for the usual
      number (the room cam beside a recording). */
  most?: number;
  /** Where only part of the picture is seen (an upright clip crops it):
      how far in from its left, right and top edges a line must stay. */
  within?: LinesWithin;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const linesRef = useRef(lines);
  const mostRef = useRef(most);
  const withinRef = useRef(within);
  useEffect(() => {
    linesRef.current = lines;
    mostRef.current = most;
    withinRef.current = within;
  }, [lines, most, within]);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const layer = layerRef.current;
    const ctx = canvas?.getContext("2d");
    if (!root || !canvas || !layer || !ctx) return;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = root.clientWidth;
    let h = root.clientHeight;
    let ratio = 1;
    const fit = () => {
      w = root.clientWidth;
      h = root.clientHeight;
      ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(w * ratio));
      canvas.height = Math.max(1, Math.round(h * ratio));
    };
    fit();
    const sized = new ResizeObserver(fit);
    sized.observe(root);

    /* One picture of each emoji, made the first time it is sent. */
    const sprites = new Map<string, HTMLCanvasElement>();
    const spriteOf = (emoji: string): HTMLCanvasElement => {
      let s = sprites.get(emoji);
      if (s) return s;
      s = document.createElement("canvas");
      s.width = s.height = SPRITE;
      const c = s.getContext("2d");
      if (c) {
        c.font = EMOJI_FONT;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(emoji, SPRITE / 2, SPRITE / 2 + 4);
      }
      sprites.set(emoji, s);
      return s;
    };
    /* The mark for a chat line that is not written out: a small speech
       shape, white on black like the lines themselves. */
    let markSprite: HTMLCanvasElement | null = null;
    const mark = (): HTMLCanvasElement => {
      if (markSprite) return markSprite;
      const s = document.createElement("canvas");
      s.width = s.height = SPRITE;
      const c = s.getContext("2d");
      if (c) {
        c.fillStyle = "#000";
        c.strokeStyle = "rgba(255,255,255,0.85)";
        c.lineWidth = 5;
        c.beginPath();
        c.roundRect(10, 14, 52, 36, 14);
        c.fill();
        c.stroke();
        c.fillStyle = "#fff";
        for (const x of [25, 36, 47]) {
          c.beginPath();
          c.arc(x, 32, 3.4, 0, Math.PI * 2);
          c.fill();
        }
      }
      markSprite = s;
      return s;
    };

    const motes: Mote[] = [];
    const said = new Map<string, Line>();
    const budget = new SayBudget(1.2, SAY_WIDE);
    const spot: Spot = { x: 0, y: 0, size: 0 };
    let raf = 0;

    /* Where a person is, on this layer. The scene's picture is not always
       this layer's box: in a room it runs the whole width of the window,
       behind the chat, and this layer covers the column beside the chat.
       A place in the picture used to be taken as the same place in this
       layer, so with the chat open everything a person sent came out of
       a seat to their left ("its coming from an empty seat", Jordan,
       2026-12-10, in a live room). */
    const here = { left: 0, top: 0, width: w, height: h };
    const picture = { left: 0, top: 0, width: w, height: h };
    const at = { x: 0, y: 0, figure: 0 };
    /* This layer's pixels to one of the screen's (1 unless a parent scales it). */
    let kx = 1;
    let ky = 1;
    const measure = () => {
      here.width = picture.width = w;
      here.height = picture.height = h;
      here.left = here.top = picture.left = picture.top = 0;
      const box = probe.frame?.();
      if (!box || box.width < 2 || box.height < 2) return;
      const mine = root.getBoundingClientRect();
      /* Both boxes are measured on the screen, and this layer is laid
         out in its own pixels: the two differ wherever a parent draws
         the picture at another size (the room cam beside a recording is
         scaled to its window, an upright clip enlarges it). Taken as the
         same, a line over the third seat of a cam at half size stood
         over the first, and in a clip enlarged two and a half times
         nearly every line was off the layer and never written. */
      kx = mine.width > 1 ? w / mine.width : 1;
      ky = mine.height > 1 ? h / mine.height : 1;
      here.left = mine.left * kx;
      here.top = mine.top * ky;
      picture.left = box.left * kx;
      picture.top = box.top * ky;
      picture.width = box.width * kx;
      picture.height = box.height * ky;
    };
    const find = (id: string): boolean => !!probe.locate?.(id, spot) && onLayer(spot, picture, here, at);

    const cap = () => (w < NARROW ? CAP_NARROW : CAP_WIDE);
    const wake = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };

    /* An emoji (or a mark) leaving a place in the picture. At a figure it
       is sized to the figure, so a far seat's is small and a near one's
       larger, and it climbs a few heads; from the bottom edge it is one
       size and climbs a quarter of the picture. */
    const launch = (sprite: CanvasImageSource, id: string, now: number, delay: number, seated: boolean) => {
      const figure = at.figure;
      const size = seated ? Math.max(14, Math.min(34, figure * 1.15)) : w < NARROW ? 24 : 28;
      motes.push({
        sprite,
        born: now + delay,
        life: seated ? 1500 + Math.random() * 500 : 1900 + Math.random() * 600,
        x: (seated ? at.x : edgeX(id) * w) + (Math.random() - 0.5) * size * 0.9,
        y: seated ? at.y - size * 0.35 : h * 0.84,
        size,
        rise: still ? 0 : seated ? Math.max(38, Math.min(120, figure * 3.4)) + Math.random() * 14 : h * (0.2 + Math.random() * 0.08),
        sway: still ? 0 : size * (0.25 + Math.random() * 0.3),
        phase: Math.random() * Math.PI * 2,
        seated,
        cut: 0,
      });
    };

    const retire = (line: Line) => {
      if (line.gone) return;
      line.gone = true;
      line.el.classList.add("is-leaving");
      window.setTimeout(() => {
        line.el.remove();
        if (said.get(line.id) === line) said.delete(line.id);
      }, 200);
    };

    const ring = (el: HTMLElement, figure: number) => {
      const { d, up } = ringFor(figure);
      el.style.setProperty("--who-d", `${d.toFixed(1)}px`);
      el.style.setProperty("--who-y", `${(figure / 2).toFixed(1)}px`);
      el.style.setProperty("--who-up", `${up.toFixed(1)}px`);
    };

    /* A line over its writer. One per person: a second replaces the
       first. Kept inside the picture, and lifted clear of a line it
       would cover. */
    const write = (e: Extract<VoiceEvent, { kind: "say" }>, now: number) => {
      const text = clipSay(e.text);
      if (!text) return;
      const had = said.get(e.id);
      if (had && !had.gone) {
        had.text.textContent = text;
        had.until = now + sayMs(text);
        return;
      }
      const atOnce = mostRef.current ?? (w < NARROW ? SAY_NARROW : SAY_WIDE);
      const up = [...said.values()].filter((l) => !l.gone);
      if (up.length >= atOnce) retire(up.find((l) => !l.own) ?? up[0]);

      const el = document.createElement("div");
      el.className = `ag-say${e.own ? " ag-say--own" : ""}`;
      const box = document.createElement("div");
      box.className = "ag-say-box";
      const name = document.createElement("b");
      name.className = "ag-say-name";
      name.textContent = e.name;
      const words = document.createElement("span");
      words.className = "ag-say-text";
      words.textContent = text;
      const both = document.createElement("div");
      both.className = "ag-say-words";
      both.append(name, words);
      box.append(both);
      const who = document.createElement("i");
      who.className = "ag-say-who";
      el.append(box, who);
      const x = at.x;
      const y = at.y;
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      ring(el, at.figure);
      layer.append(el);

      const bw = box.offsetWidth;
      const bh = box.offsetHeight;
      const edge = withinRef.current ?? WHOLE_PICTURE;
      const shift = Math.max(edge.left + bw / 2 - x, Math.min(0, w - edge.right - bw / 2 - x));
      let lift = 0;
      for (let pass = 0; pass < 2; pass++) {
        for (const other of said.values()) {
          if (other.gone) continue;
          const o = other.el.firstElementChild?.getBoundingClientRect();
          const mine = box.getBoundingClientRect();
          if (!o) continue;
          /* The screen's boxes, in this layer's pixels (as shift and lift are). */
          const apart =
            mine.right * kx + shift < o.left * kx ||
            mine.left * kx + shift > o.right * kx ||
            mine.bottom * ky - lift < o.top * ky ||
            mine.top * ky - lift > o.bottom * ky;
          if (!apart) lift += (mine.bottom - o.top) * ky - lift + 6;
        }
      }
      lift = Math.min(lift, Math.max(0, y - bh - 24 - edge.top));
      el.style.setProperty("--say-shift", `${shift.toFixed(1)}px`);
      el.style.setProperty("--say-lift", `${lift.toFixed(1)}px`);
      said.set(e.id, { id: e.id, el, text: words, until: now + sayMs(text), own: e.own, gone: false });
    };

    const hear = (e: VoiceEvent) => {
      if (document.hidden || w < 2 || h < 2) return;
      const now = performance.now();
      measure();
      const seated = find(e.id);
      if (e.kind === "react") {
        const n = shownFor(e.n, motes.length, cap());
        if (!n) return;
        const sprite = spriteOf(e.emoji);
        for (let i = 0; i < n; i++) launch(sprite, e.id, now, i * 70, seated);
      } else {
        /* A line belongs over a figure. With none in the picture the
           chat has it. */
        if (!seated || !linesRef.current) return;
        const had = said.get(e.id);
        if (e.own || (had && !had.gone) || budget.take(now)) write(e, now);
        else if (motes.length < cap()) launch(mark(), e.id, now, 0, true);
      }
      wake();
    };

    function frame(now: number) {
      raf = 0;
      ctx!.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx!.clearRect(0, 0, w, h);
      /* The picture is swinging to the other vantage: what came out of
         a figure is over a place the figure has left. It lets go, fast,
         where it would otherwise hang in the air (and a line of chat
         would be dragged across the screen after its writer). */
      const moving = !!probe.moving?.();
      for (let i = motes.length - 1; i >= 0; i--) {
        const m = motes[i];
        const t = (now - m.born) / m.life;
        if (m.seated && moving && !m.cut) m.cut = now;
        const hold = m.cut ? 1 - (now - m.cut) / LET_GO_MS : 1;
        if (t >= 1 || hold <= 0 || (t < 0 && m.cut)) {
          motes[i] = motes[motes.length - 1];
          motes.pop();
          continue;
        }
        if (t < 0) continue;
        const pop = still ? 1 : t < 0.12 ? 0.45 + 0.65 * (t / 0.12) : t < 0.2 ? 1.1 - 0.1 * ((t - 0.12) / 0.08) : 1;
        const size = m.size * pop;
        const up = 1 - (1 - t) * (1 - t);
        ctx!.globalAlpha = (t < 0.08 ? t / 0.08 : t > 0.62 ? Math.max(0, (1 - t) / 0.38) : 1) * hold;
        ctx!.drawImage(m.sprite, m.x + Math.sin(m.phase + t * 5.5) * m.sway - size / 2, m.y - m.rise * up - size / 2, size, size);
      }
      ctx!.globalAlpha = 1;
      if (said.size) measure();
      for (const line of said.values()) {
        if (line.gone) continue;
        if (now > line.until || !find(line.id)) {
          retire(line);
          continue;
        }
        line.el.style.transform = `translate3d(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px, 0)`;
      }
      if (motes.length || said.size) raf = requestAnimationFrame(frame);
    }

    const off = bus.on(hear);
    return () => {
      off();
      sized.disconnect();
      cancelAnimationFrame(raf);
      said.forEach((l) => l.el.remove());
      said.clear();
    };
  }, [bus, probe]);

  return (
    <div className="ag-voices" ref={rootRef} aria-hidden>
      <canvas ref={canvasRef} className="ag-voices-canvas" />
      <div ref={layerRef} className="ag-voices-lines" />
    </div>
  );
}
