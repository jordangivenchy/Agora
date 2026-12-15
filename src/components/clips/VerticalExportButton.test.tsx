// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import VerticalExportButton from "./VerticalExportButton";

const CLIP = "dced1f3d-6d6e-4774-92be-744c4b761a70";
let answers: object[] = [];

/** The next answer from the server each time it is asked; the last one stays. */
const server = vi.fn(async (_url: string, init?: RequestInit) => {
  void init;
  const body = answers.length > 1 ? answers.shift() : answers[0];
  return new Response(JSON.stringify(body), { status: 200 });
});
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const making = (stage: string, seconds: number) => ({ state: "making", progress: { stage, seconds, length: 23 } });

describe("the vertical video button", () => {
  let host: HTMLDivElement;
  let root: Root;
  const show = async () => {
    act(() => root.render(<VerticalExportButton clipId={CLIP} style={{}} />));
    await wait(0);
  };
  const bar = () => host.querySelector('[role="progressbar"]');
  const button = () => host.querySelector("button");

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    vi.useFakeTimers();
    server.mockClear();
    vi.stubGlobal("fetch", server);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("fills up as the video is made, and becomes its download", async () => {
    answers = [{ state: "none" }, making("starting", 0), making("filming", 2), making("saving", 1), { state: "ready", url: "https://files.example/a.mp4" }];
    await show();
    expect(button()?.textContent).toBe("Vertical video");
    act(() => button()!.click());
    await wait(0);
    const share = () => Number(bar()?.getAttribute("aria-valuenow"));
    expect(bar()?.textContent).toContain("Getting the recorder ready");
    await wait(3000);
    expect(bar()?.textContent).toContain("Filming, 2 of 23 s");
    const before = share();
    /* By the clock, before the server is asked again. */
    await wait(2000);
    expect(bar()?.textContent).toContain("Filming, 4 of 23 s");
    expect(share()).toBeGreaterThan(before);
    await wait(1000);
    expect(bar()?.textContent).toContain("Saving the video");
    await wait(3000);
    expect(bar()).toBeNull();
    expect(host.querySelector("a")?.getAttribute("href")).toBe("https://files.example/a.mp4");
  });

  it("says so when the recorder stops, and can be pressed again", async () => {
    answers = [making("starting", 12), { state: "failed" }];
    await show();
    expect(bar()).not.toBeNull();
    await wait(3000);
    expect(bar()).toBeNull();
    expect(button()?.textContent).toBe("Vertical video didn't finish. Try again");
    expect(button()?.disabled).toBe(false);
  });

  it("is not there where one cannot be made", async () => {
    answers = [{ state: "unavailable" }];
    await show();
    expect(host.textContent).toBe("");
  });
});
