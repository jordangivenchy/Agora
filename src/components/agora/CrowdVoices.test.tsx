// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import CrowdVoices, { ringFor } from "./CrowdVoices";
import { VoiceBus, type CrowdProbe } from "./crowdTalk";

/* What is drawn over the crowd, against a stand-in screen: a canvas that
   counts what it is asked to draw, a picture 1000 by 600, a scene that
   says where people sit, and a clock the test turns a frame at a time. */
const SEATS: Record<string, { x: number; y: number }> = { ana: { x: 0.3, y: 0.5 }, ben: { x: 0.6, y: 0.4 }, cy: { x: 0.05, y: 0.5 } };
for (let i = 0; i < 12; i++) SEATS[`p${i}`] = { x: 0.1 + i * 0.07, y: 0.3 + (i % 3) * 0.2 };

let now = 0;
let frames: Map<number, FrameRequestCallback>;
let handle = 0;
let drawn: number[];
const run = (ms: number) => {
  for (let at = 0; at < ms; at += 16) {
    now += 16;
    vi.advanceTimersByTime(16);
    const due = [...frames.values()];
    frames.clear();
    drawn = [];
    due.forEach((cb) => cb(now));
  }
};

let host: HTMLDivElement;
let root: Root;
let bus: VoiceBus;
let probe: CrowdProbe;
/** The picture is on its way to the other vantage. */
let swinging = false;
const mount = (lines = true) => act(async () => root.render(createElement(CrowdVoices, { bus, probe, lines })));
const lines = () => [...host.querySelectorAll<HTMLElement>(".ag-say:not(.is-leaving)")];
const textOf = (el: Element) => el.querySelector(".ag-say-text")?.textContent;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  now = 5000;
  frames = new Map();
  handle = 0;
  drawn = [];
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++handle, cb); return handle; });
  vi.stubGlobal("cancelAnimationFrame", (h: number) => { frames.delete(h); });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(30);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ({
    setTransform() {}, clearRect() {}, fillText() {}, beginPath() {}, roundRect() {}, fill() {}, stroke() {}, arc() {},
    drawImage(_s: unknown, _x: number, y: number) { drawn.push(y); },
    globalAlpha: 1,
  })) as unknown as HTMLCanvasElement["getContext"]);
  bus = new VoiceBus();
  swinging = false;
  probe = {
    moving: () => swinging,
    locate: (id, out) => {
      const seat = SEATS[id];
      if (!seat || swinging) return false;
      out.x = seat.x;
      out.y = seat.y;
      out.size = 0.03;
      return true;
    },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("emoji out of whoever sent them", () => {
  it("rises from the sender's own figure, then is gone and the loop rests", async () => {
    await mount();
    expect(frames.size).toBe(0); // nothing up: nothing running
    bus.react("ana", "🔥");
    run(32);
    expect(drawn).toHaveLength(1);
    const start = drawn[0];
    expect(start).toBeGreaterThan(0.5 * 600 - 60); // at their head (y 0.5 of 600)
    expect(start).toBeLessThan(0.5 * 600);
    run(800);
    expect(drawn[0]).toBeLessThan(start - 20); // climbing
    run(2000);
    expect(drawn).toHaveLength(0);
    expect(frames.size).toBe(0);
  });

  it("comes up from the bottom of the picture for someone with no place in it", async () => {
    await mount();
    bus.react("host-on-stage", "👏");
    run(32);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toBeGreaterThan(0.75 * 600);
  });

  it("draws a few for a burst of taps, and never more than the screen is given", async () => {
    await mount();
    bus.react("ana", "🔥", 8);
    run(400);
    expect(drawn).toHaveLength(3);
    for (let i = 0; i < 3000; i++) bus.react(`p${i % 12}`, "😂", 8);
    run(400);
    expect(drawn.length).toBeLessThanOrEqual(240);
    expect(drawn.length).toBeGreaterThan(200);
  });

  it("still draws them where no scene is up (a phone's flat stage)", async () => {
    probe.locate = probe.moving = null;
    await mount();
    bus.react("ana", "❤️");
    run(32);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toBeGreaterThan(0.75 * 600);
  });
});

describe("switching between the two views", () => {
  it("lets go of what came out of a figure, and of every chat line, as the picture starts to move", async () => {
    await mount();
    bus.react("ana", "🔥", 3);
    bus.react("host-on-stage", "👏"); // up from the bottom edge: not pinned to anyone
    bus.say("ben", "Ben", "hello");
    run(400);
    expect(drawn).toHaveLength(4);
    expect(lines()).toHaveLength(1);
    const lineAt = lines()[0].style.transform;
    swinging = true;
    run(16);
    expect(lines()).toHaveLength(0); // fading where it stood, not dragged along
    expect(host.querySelector<HTMLElement>(".ag-say")?.style.transform).toBe(lineAt);
    run(200);
    expect(drawn).toHaveLength(1); // only the one from the bottom edge is left
    expect(drawn[0]).toBeGreaterThan(0.5 * 600);
  });

  it("sends emoji up from the bottom, and no lines, until the bowl is back at rest", async () => {
    await mount();
    swinging = true;
    bus.react("ana", "🔥");
    bus.say("ana", "Ana", "hello");
    run(32);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toBeGreaterThan(0.75 * 600);
    expect(lines()).toHaveLength(0);
    swinging = false;
    run(3000);
    bus.react("ana", "🔥");
    bus.say("ana", "Ana", "back");
    run(32);
    expect(drawn[0]).toBeLessThan(0.5 * 600);
    expect(lines()).toHaveLength(1);
  });
});

describe("a chat line over its writer", () => {
  it("stands over the writer with their name, as text and never as markup", async () => {
    await mount();
    bus.say("ana", "Ana", `<img src=x onerror="alert(1)"> hi`);
    run(32);
    expect(lines()).toHaveLength(1);
    expect(lines()[0].querySelector(".ag-say-name")?.textContent).toBe("Ana");
    expect(textOf(lines()[0])).toBe(`<img src=x onerror="alert(1)"> hi`);
    expect(host.querySelector("img")).toBeNull();
    expect(lines()[0].style.transform).toContain("300.0px, 300.0px");
  });

  it("rings its writer, sized to their figure, with the stem starting at the ring", async () => {
    await mount();
    bus.say("ana", "Ana", "hello");
    run(32);
    const line = lines()[0];
    expect(line.querySelector(".ag-say-who")).not.toBeNull();
    /* A figure 18 px tall (3% of 600): a ring 27 across, centred half a
       figure below the head, its top 4.5 above it. */
    expect(line.style.getPropertyValue("--who-d")).toBe("27.0px");
    expect(line.style.getPropertyValue("--who-y")).toBe("9.0px");
    expect(line.style.getPropertyValue("--who-up")).toBe("4.5px");
  });

  it("keeps the ring visible round a speck and clear of the line round a large figure", () => {
    expect(ringFor(5)).toEqual({ d: 12, up: 3.5 });
    expect(ringFor(0).d).toBe(12);
    expect(ringFor(20)).toEqual({ d: 30, up: 5 });
    expect(ringFor(60)).toEqual({ d: 72, up: 6 });
    for (const f of [0, 3, 8, 16, 24, 40, 90]) expect(ringFor(f).up).toBeLessThanOrEqual(6);
  });

  it("stands over its writer where the picture is wider than what is drawn over it (a room with the chat open)", async () => {
    /* The scene runs the whole 1320 px of the window, behind the chat;
       this layer is the 1000 px column beside the chat. Ana, at 0.3 of
       the picture, is 396 px in, not 300. */
    probe.frame = () => ({ left: 0, top: 0, width: 1320, height: 600 });
    await mount();
    bus.say("ana", "Ana", "hello");
    run(32);
    expect(lines()[0].style.transform).toBe("translate3d(396.0px, 300.0px, 0)");
    /* Someone whose seat is behind the chat has no place on this layer:
       no line, and their emoji come up from the bottom. */
    SEATS.far = { x: 0.9, y: 0.5 };
    bus.say("far", "Far", "over here");
    bus.react("far", "🔥", 1);
    run(160);
    expect(lines().map(textOf)).toEqual(["hello"]);
    expect(Math.max(...drawn)).toBeGreaterThan(400);
    delete SEATS.far;
  });

  it("is placed by where the picture is on the page, not only by its size (the room cam, set into a page)", async () => {
    probe.frame = () => ({ left: 700, top: 200, width: 1000, height: 600 });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 700, top: 200, right: 1700, bottom: 800, width: 1000, height: 600, x: 700, y: 200, toJSON() {} } as DOMRect);
    await mount();
    bus.say("ana", "Ana", "hello");
    run(32);
    expect(lines()[0].style.transform).toBe("translate3d(300.0px, 300.0px, 0)");
  });

  it("stands over its writer when a parent draws the picture at another size (the room cam scaled to its window, an upright clip enlarging it)", async () => {
    /* The layer is laid out 1000 by 600 and drawn at half that: on the
       screen the picture is 500 wide. Ana, at 0.3 of it, is 300 of the
       layer's own pixels in, not 150. */
    const onScreen = (k: number) => ({ left: 700, top: 200, width: 1000 * k, height: 600 * k });
    let k = 0.5;
    probe.frame = () => onScreen(k);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ ...onScreen(k), right: 700 + 1000 * k, bottom: 200 + 600 * k, x: 700, y: 200, toJSON() {} }) as DOMRect);
    await mount();
    bus.say("ana", "Ana", "hello");
    run(32);
    expect(lines()[0].style.transform).toBe("translate3d(300.0px, 300.0px, 0)");
    /* Enlarged two and a half times, Ben (0.6 across) was 1500 px in by
       the old sum: off the layer, and his line was never written. */
    k = 2.5;
    bus.say("ben", "Ben", "and me");
    run(32);
    expect(lines().map(textOf)).toEqual(["hello", "and me"]);
    expect(lines()[1].style.transform).toBe("translate3d(600.0px, 240.0px, 0)");
  });

  it("keeps to the part of the picture that is seen, where it is told only part is (an upright clip crops it)", async () => {
    await act(async () => root.render(createElement(CrowdVoices, { bus, probe, within: { left: 200, right: 300, top: 0 } })));
    bus.say("cy", "Cy", "at the left");
    run(32);
    // Cy is 50px in; the seen part starts at 200, and half the 120px box is 60: moved right by 210.
    expect(lines()[0].style.getPropertyValue("--say-shift")).toBe("210.0px");
    SEATS.right = { x: 0.68, y: 0.5 };
    bus.say("right", "Right", "at the right");
    run(32);
    // 680px in; the seen part ends at 700, less half the box: moved left by 40.
    expect(lines()[1].style.getPropertyValue("--say-shift")).toBe("-40.0px");
    delete SEATS.right;
  });

  it("is replaced by the writer's next line, and leaves once it has been read", async () => {
    await mount();
    bus.say("ana", "Ana", "first");
    run(500);
    bus.say("ana", "Ana", "second");
    run(32);
    expect(lines()).toHaveLength(1);
    expect(textOf(lines()[0])).toBe("second");
    run(4000);
    expect(lines()).toHaveLength(0);
    run(400);
    expect(host.querySelector(".ag-say")).toBeNull();
    expect(frames.size).toBe(0);
  });

  it("is left to the chat when the writer has no figure in the picture, or lines are off", async () => {
    await mount();
    bus.say("host-on-stage", "Host", "welcome");
    run(32);
    expect(lines()).toHaveLength(0);
    await mount(false);
    bus.say("ana", "Ana", "hello");
    run(32);
    expect(lines()).toHaveLength(0);
  });

  it("shows a few at once in a busy chat and marks the rest over their writers", async () => {
    await mount();
    for (let i = 0; i < 12; i++) bus.say(`p${i}`, `P${i}`, `line ${i}`);
    run(32);
    expect(lines()).toHaveLength(6);
    expect(drawn).toHaveLength(6); // the other six: a mark each, no words
  });

  it("always shows your own line, in place of the oldest", async () => {
    await mount();
    for (let i = 0; i < 12; i++) bus.say(`p${i}`, `P${i}`, `line ${i}`);
    bus.say("ana", "Ana", "mine", true);
    run(32);
    expect(lines()).toHaveLength(6);
    expect(lines().some((l) => textOf(l) === "mine")).toBe(true);
    expect(lines().some((l) => textOf(l) === "line 0")).toBe(false);
  });

  it("is kept inside the picture at its edge", async () => {
    await mount();
    bus.say("cy", "Cy", "at the left edge");
    run(32);
    // The writer is 50px in; half the 120px box would hang off, so it is moved right by 18.
    expect(lines()[0].style.getPropertyValue("--say-shift")).toBe("18.0px");
  });

  it("goes when its writer leaves their seat", async () => {
    await mount();
    bus.say("ben", "Ben", "brb");
    run(32);
    expect(lines()).toHaveLength(1);
    delete SEATS.ben;
    run(32);
    expect(lines()).toHaveLength(0);
    SEATS.ben = { x: 0.6, y: 0.4 };
  });
});
