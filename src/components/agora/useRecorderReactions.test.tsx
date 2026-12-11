// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { VoiceBus } from "./crowdTalk";
import { useRecorderReactions } from "./useRecorderReactions";

/* The recorder's page noting the emoji people send and sending them on.
   The clock is the test's; the network is a stand-in. */
const ROOM = "90dabdf2-c208-46c9-8417-b5070fba44a0";
const ANA = "11111111-1111-4111-8111-111111111111";
const PASS = "1790000000.made-up-signature-for-tests";
const T0 = Date.UTC(2026, 11, 10, 18, 0, 0);

const bus = new VoiceBus();
function Recorder({ pass }: { pass: string | null }) {
  useRecorderReactions({ roomId: ROOM, pass, bus });
  return null;
}

let host: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();
const sent = () => fetchMock.mock.calls.map(([url, init]) => ({ url, body: JSON.parse((init as RequestInit).body as string) }));
const show = (pass: string | null) => act(async () => root.render(createElement(Recorder, { pass })));
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ status: 204 });
  vi.stubGlobal("fetch", fetchMock);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("useRecorderReactions", () => {
  it("does nothing on a page without the recorder's pass", async () => {
    await show(null);
    bus.react(ANA, "🔥", 2);
    await wait(30_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends what people sent, with the pass, every few seconds", async () => {
    await show(PASS);
    await wait(1200);
    bus.react(ANA, "🔥", 2);
    bus.react("guest-4f9a1c2e", "👏");
    bus.say(ANA, "Ana", "not an emoji");
    await wait(10_000);
    expect(sent()).toEqual([
      {
        url: "/api/internal/recording-reactions",
        body: {
          roomId: ROOM,
          key: PASS,
          reactions: [
            { id: ANA, e: "🔥", n: 2, t: T0 + 1200 },
            { id: "guest-4f9a1c2e", e: "👏", n: 1, t: T0 + 1200 },
          ],
        },
      },
    ]);
    await wait(20_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps a report the server could not take for the next one", async () => {
    fetchMock.mockResolvedValueOnce({ status: 503 });
    await show(PASS);
    bus.react(ANA, "🔥");
    await wait(10_000);
    bus.react(ANA, "😂");
    await wait(10_000);
    expect(sent()).toHaveLength(2);
    expect(sent()[1].body.reactions.map((r: { e: string }) => r.e)).toEqual(["🔥", "😂"]);
  });
});
