// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FILMED_VIEW_JS, filmedView, stageInView, whenSettled, recorderCanSee } from "./filming";

const inline = (loc: { pathname: string; search: string }) =>
  new Function("location", `return ${FILMED_VIEW_JS};`)(loc) as boolean;

describe("filmedView", () => {
  const cases: [string, string, boolean][] = [
    ["/agora/0b1f", "?rk=abc&layout=speaker&url=wss%3A%2F%2Fcall.example&token=eyJ", true],
    ["/agora/0b1f", "?token=eyJ&url=wss%3A%2F%2Fcall.example&own=1", true],
    ["/agora/0b1f", "", false],
    ["/agora/0b1f", "?token=eyJ", false],
    ["/agora/0b1f", "?url=wss%3A%2F%2Fcall.example", false],
    ["/agora/0b1f", "?token=&url=", false],
    ["/replays/some-talk-0b1f", "?token=eyJ&url=wss%3A%2F%2Fcall.example", false],
    ["/", "?token=eyJ&url=wss%3A%2F%2Fcall.example", false],
    /* A clip's upright page, filmed into a file. */
    ["/clip/7f7b70ac-ee44-4180-94dd-d20cfa53187e/vertical", "?film=1", true],
    ["/clip/7f7b70ac-ee44-4180-94dd-d20cfa53187e/vertical", "?x=2&film=1", true],
    ["/clip/7f7b70ac-ee44-4180-94dd-d20cfa53187e/vertical", "", false],
    ["/clip/7f7b70ac-ee44-4180-94dd-d20cfa53187e/vertical", "?film=0", false],
    ["/clip/7f7b70ac-ee44-4180-94dd-d20cfa53187e/vertical", "?film=10", false],
    ["/clips/7f7b70ac-ee44-4180-94dd-d20cfa53187e", "?film=1", false],
    ["/clip/7f7b70ac/vertical/more", "?film=1", false],
  ];
  it.each(cases)("%s%s → %s", (pathname, search, expected) => {
    expect(filmedView({ pathname, search })).toBe(expected);
  });
  it.each(cases)("the inline test agrees: %s%s → %s", (pathname, search, expected) => {
    expect(inline({ pathname, search })).toBe(expected);
  });
  it("is false with no page to ask", () => {
    expect(filmedView(null)).toBe(false);
  });
});

describe("stageInView", () => {
  afterEach(() => { document.body.innerHTML = ""; });
  const video = (readyState: number) => {
    const v = document.createElement("video");
    Object.defineProperty(v, "readyState", { value: readyState });
    document.body.appendChild(v);
  };

  it("is true on a bare stage", () => {
    expect(stageInView()).toBe(true);
  });
  it("waits for the site's opening to be taken down, not only faded", () => {
    document.body.innerHTML = `<div id="ag-boot"><div class="ld-screen"><div class="sk-progress"></div></div></div>`;
    expect(stageInView()).toBe(false);
    document.getElementById("ag-boot")!.className = "is-done";
    expect(stageInView()).toBe(false);
    document.getElementById("ag-boot")!.style.display = "none";
    expect(stageInView()).toBe(true);
  });
  it("waits for the room's own entering screen", () => {
    document.body.innerHTML = `<div class="ld-page-wait"><div class="ld-screen"></div></div>`;
    expect(stageInView()).toBe(false);
  });
  it("does not wait for a loading screen that is not drawn", () => {
    document.body.innerHTML = `<div class="ld-screen" style="display:none"><div class="sk-progress"></div></div>`;
    expect(stageInView()).toBe(true);
  });
  it("waits for the bar of a navigation", () => {
    document.body.innerHTML = `<div class="sk-progress" data-nav="1"></div>`;
    expect(stageInView()).toBe(false);
  });
  it("waits for every picture to have a frame", () => {
    video(4);
    expect(stageInView()).toBe(true);
    video(1);
    expect(stageInView()).toBe(false);
  });
});

describe("whenSettled", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("goes once the check has held for the hold", () => {
    const go = vi.fn();
    whenSettled(() => true, go);
    expect(go).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(go).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(go).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(go).toHaveBeenCalledTimes(1);
  });
  it("starts the hold again when the check stops holding", () => {
    const go = vi.fn();
    let ok = true;
    whenSettled(() => ok, go);
    vi.advanceTimersByTime(200);
    ok = false;
    vi.advanceTimersByTime(100);
    ok = true;
    vi.advanceTimersByTime(300);
    expect(go).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(go).toHaveBeenCalledTimes(1);
  });
  it("goes at the limit when the check never holds", () => {
    const go = vi.fn();
    whenSettled(() => false, go);
    vi.advanceTimersByTime(3900);
    expect(go).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(go).toHaveBeenCalledTimes(1);
  });
  it("counts a check that throws as holding", () => {
    const go = vi.fn();
    whenSettled(() => { throw new Error("no page"); }, go);
    vi.advanceTimersByTime(300);
    expect(go).toHaveBeenCalledTimes(1);
  });
  it("never goes after a cancel", () => {
    const go = vi.fn();
    const cancel = whenSettled(() => true, go);
    vi.advanceTimersByTime(100);
    cancel();
    vi.advanceTimersByTime(5000);
    expect(go).not.toHaveBeenCalled();
  });
});

describe("which rooms the recorder can see", () => {
  it("is every public room", () => {
    expect(recorderCanSee({ is_private: false, access_mode: "code", allow_spectators: true })).toBe(true);
    expect(recorderCanSee({ is_private: false, access_mode: "followers", allow_spectators: false })).toBe(true);
    expect(recorderCanSee({})).toBe(true);
  });

  it("is a private room only when it is by invite code and lets spectators in", () => {
    expect(recorderCanSee({ is_private: true, access_mode: "code", allow_spectators: true })).toBe(true);
    expect(recorderCanSee({ is_private: true, access_mode: "code", allow_spectators: false })).toBe(false);
    expect(recorderCanSee({ is_private: true, access_mode: "code", allow_spectators: null })).toBe(false);
    for (const mode of ["followers", "friends", "community"]) {
      expect(recorderCanSee({ is_private: true, access_mode: mode, allow_spectators: true })).toBe(false);
    }
  });
});
