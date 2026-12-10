// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import ReactionPicker from "./ReactionPicker";

let outside: HTMLButtonElement;
let toggle: HTMLButtonElement;
let host: HTMLDivElement;
let root: Root;
const picked: string[] = [];
const onClose = vi.fn();
const emoji = (i = 0) => host.querySelectorAll<HTMLButtonElement>(".ag-react-emoji")[i];
const press = (el: Element, type: string, init: PointerEventInit = {}) =>
  act(() => { el.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, ...init })); });

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  picked.length = 0;
  onClose.mockReset();
  host = document.createElement("div");
  outside = document.createElement("button");
  document.body.append(host, outside);
  root = createRoot(host);
  /* As on the page: the tray and the React button share a wrapper. */
  await act(async () =>
    root.render(
      createElement(
        "div",
        { className: "ag-react-wrap" },
        createElement(ReactionPicker, { onPick: (e: string) => picked.push(e), onClose }),
        createElement("button", { id: "toggle" })
      )
    )
  );
  toggle = host.querySelector<HTMLButtonElement>("#toggle")!;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  outside.remove();
  vi.useRealTimers();
});

describe("the emoji tray", () => {
  it("sends one for a tap and stays open", () => {
    press(emoji(), "pointerdown");
    press(emoji(), "pointerup");
    press(emoji(), "click", { detail: 1 });
    expect(picked).toEqual(["👏"]);
    expect(onClose).not.toHaveBeenCalled();
    press(emoji(3), "pointerdown");
    press(emoji(3), "pointerup");
    expect(picked).toEqual(["👏", "🔥"]);
  });

  it("keeps sending while one is held, and stops on letting go", () => {
    press(emoji(), "pointerdown");
    act(() => { vi.advanceTimersByTime(320 + 110 * 5); });
    expect(picked).toHaveLength(6);
    press(emoji(), "pointerup");
    act(() => { vi.advanceTimersByTime(2000); });
    expect(picked).toHaveLength(6);
  });

  it("stops when the finger slides off", () => {
    press(emoji(), "pointerdown");
    act(() => { vi.advanceTimersByTime(600); });
    const sent = picked.length;
    press(emoji(), "pointerout", { relatedTarget: document.body });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(picked).toHaveLength(sent);
  });

  it("sends one from the keyboard", () => {
    press(emoji(1), "click", { detail: 0 });
    expect(picked).toEqual(["❤️"]);
  });

  it("closes on a press anywhere else, and leaves its own button to close it", () => {
    press(toggle, "pointerdown");
    press(emoji(), "pointerdown");
    press(emoji(), "pointerup");
    expect(onClose).not.toHaveBeenCalled();
    press(outside, "pointerdown");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stops sending when it is closed mid-hold", () => {
    press(emoji(), "pointerdown");
    act(() => { vi.advanceTimersByTime(500); });
    const sent = picked.length;
    act(() => root.unmount());
    vi.advanceTimersByTime(2000);
    expect(picked).toHaveLength(sent);
    root = createRoot(host);
  });
});
