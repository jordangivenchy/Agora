// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { HlsBroadcastSurface, turnSoundOn, useHlsSource } from "./HlsPlayer";

/* The broadcast has one voice: the minimized room keeps its own surface
   (and its sound), seen in the call card's window but out of reach
   there, so the card's sound button turns that sound on from outside. */
beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  HTMLMediaElement.prototype.canPlayType = () => "maybe"; // native HLS: no hls.js in the test
});

let root: Root;
beforeEach(() => {
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

const videos = () => [...document.querySelectorAll("video")];
const unmuteButtons = () => [...document.querySelectorAll("button")].filter((b) => b.textContent?.includes("Tap to unmute"));

describe("the broadcast surface", () => {
  it("starts muted, and the sound turned on from outside it (the call card) reaches it", () => {
    act(() => root.render(createElement(HlsBroadcastSurface, { src: "https://example.test/live.m3u8" })));
    const [room] = videos();
    expect(room.muted).toBe(true); // autoplay starts muted
    expect(unmuteButtons().length).toBe(1);
    act(() => turnSoundOn()); // the card's sound button
    expect(room.muted).toBe(false);
    expect(unmuteButtons().length).toBe(0); // the sound is on everywhere now
  });

  it("a surface that mounts after the sound is on starts with it on", () => {
    act(() => root.render(createElement(HlsBroadcastSurface, { src: "https://example.test/live.m3u8" })));
    expect(videos()[0].muted).toBe(false); // on from the earlier tap, for the page
  });
});

/* 2026-12-14: one piece of a recording that didn't arrive broke Chrome's
   reader, and the page said it couldn't be loaded until it was refreshed. */
describe("a recording that breaks while it is open", () => {
  const SRC = "https://example.test/recording.m3u8";
  let opened: number;
  let played: ReturnType<typeof vi.fn>;

  function Recording() {
    const ref = useRef<HTMLVideoElement>(null);
    const { error } = useHlsSource(ref, SRC, { live: false, autoplay: false });
    return createElement("div", null, createElement("video", { ref }), error);
  }
  /** A video of 36.37 s, at `at`, and what opening it again does to it. */
  const open = (at: number, playing: boolean) => {
    act(() => root.render(createElement(Recording)));
    const video = document.querySelector("video")!;
    const state = { currentTime: at, readyState: 4, paused: !playing, duration: 36.37, playbackRate: 1.5, error: null as object | null };
    for (const key of Object.keys(state) as (keyof typeof state)[]) {
      Object.defineProperty(video, key, { configurable: true, get: () => state[key], set: (v) => void Object.assign(state, { [key]: v }) });
    }
    Object.defineProperty(video, "src", { configurable: true, get: () => SRC, set: () => { opened += 1; Object.assign(state, { currentTime: 0, readyState: 0, paused: true, playbackRate: 1, error: null }); } });
    video.play = played as unknown as HTMLVideoElement["play"];
    const fire = (type: string) => act(() => void video.dispatchEvent(new Event(type)));
    /* As Chrome does it: the error, and a pause nobody asked for. */
    const breaks = () => {
      Object.assign(state, { error: {}, paused: true });
      fire("pause");
      fire("error");
    };
    if (playing) fire("play");
    return { state, fire, breaks };
  };
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  beforeEach(() => {
    vi.useFakeTimers();
    opened = 0;
    played = vi.fn(() => Promise.resolve());
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });

  it("opens again where it was, at the same speed, playing if it was playing", async () => {
    const { state, fire, breaks } = open(12, true);
    breaks();
    await wait(0);
    expect(opened).toBe(1);
    state.readyState = 1;
    fire("loadedmetadata");
    expect(state.currentTime).toBe(12);
    expect(state.playbackRate).toBe(1.5);
    expect(played).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toBe("");
  });

  it("one broken at its very end opens just before it, and stays paused", async () => {
    const { state, fire, breaks } = open(36.37, false);
    breaks();
    await wait(0);
    state.readyState = 1;
    fire("loadedmetadata");
    expect(state.currentTime).toBeCloseTo(36.07, 5);
    expect(played).not.toHaveBeenCalled();
  });

  it("keeps its place when opening it again fails the first time", async () => {
    const { state, fire, breaks } = open(12, true);
    breaks();
    await wait(0);
    breaks();
    await wait(1000);
    expect(opened).toBe(2);
    state.readyState = 1;
    fire("loadedmetadata");
    expect(state.currentTime).toBe(12);
    expect(played).toHaveBeenCalledTimes(1);
  });

  it("says so when it will not open", async () => {
    const { breaks } = open(12, true);
    for (let i = 0; i < 3; i++) {
      breaks();
      await wait(3000);
    }
    expect(opened).toBe(3);
    expect(document.body.textContent).toBe("");
    breaks();
    expect(document.body.textContent).toContain("couldn't be loaded");
  });
});
