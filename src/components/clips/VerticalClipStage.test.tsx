// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClipScript } from "@/lib/clipVertical/script";

vi.mock("@/components/agora/HlsPlayer", () => ({ useHlsSource: () => ({ error: null }) }));
/* The frame, down to the one thing the stage waits for: the amphitheater's picture. */
const bowl = vi.hoisted(() => ({ drawn: false }));
vi.mock("./VerticalClip", () => ({
  default: () => (
    <div className="vc-scene">
      <div className="ag-scene3d" ref={(el) => void (el && bowl.drawn && (el.dataset.drawn = "scene"))} />
    </div>
  ),
}));
import VerticalClipStage from "./VerticalClipStage";

/* The clip that found this: cut to the end of a 36.3 s recording, and saved as ending at 37. */
const script = { clipId: "c", roomId: "r", topic: "", video: { src: "x.m3u8", start: 14, end: 37 }, length: 23, speakers: [], turns: [], cards: [], showAudience: true, audience: [], notes: [], names: [], reactions: [] } as unknown as ClipScript;

describe("an upright clip being filmed", () => {
  let host: HTMLDivElement;
  let root: Root;
  let said: string[];
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const open = async () => {
    act(() => root.render(<VerticalClipStage script={script} film />));
    const video = host.querySelector("video")!;
    Object.defineProperty(video, "readyState", { value: 4, configurable: true });
    video.play = vi.fn(async () => {});
    video.pause = vi.fn();
    act(() => void video.dispatchEvent(new Event("loadedmetadata")));
    return video;
  };

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    said = [];
    vi.spyOn(console, "log").mockImplementation((m) => void said.push(String(m)));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("does not start before the amphitheater is in the picture", async () => {
    bowl.drawn = false;
    await open();
    await wait(5000);
    expect(said).toEqual([]);
    (host.querySelector(".ag-scene3d") as HTMLElement).dataset.drawn = "scene";
    await wait(1000);
    expect(said).toEqual(["START_RECORDING"]);
  });

  it("starts anyway if the amphitheater never comes", async () => {
    bowl.drawn = false;
    await open();
    await wait(26_000);
    expect(said).toEqual(["START_RECORDING"]);
  });

  it("ends when the recording runs out, a moment before the clip's own end", async () => {
    bowl.drawn = true;
    const video = await open();
    await wait(1000);
    expect(said).toEqual(["START_RECORDING"]);
    video.currentTime = 36.33;
    act(() => void video.dispatchEvent(new Event("ended")));
    await wait(200);
    expect(said).toEqual(["START_RECORDING", "END_RECORDING"]);
  });
});
