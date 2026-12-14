// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import InvitePrompt from "./InvitePrompt";

/* The card that asks someone up on stage. When the invite can no longer
   be taken it says so, and closing that must not answer "declined". */
describe("InvitePrompt", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => { root.unmount(); });
    host.remove();
  });

  const button = (label: string) =>
    Array.from(host.querySelectorAll("button")).find((b) => b.textContent === label) ?? null;

  it("offers to join or decline", async () => {
    const onJoin = vi.fn();
    const onDecline = vi.fn();
    await act(async () => {
      root.render(<InvitePrompt inviterName="Dara" busy={false} onJoin={onJoin} onDecline={onDecline} />);
    });
    expect(host.textContent).toContain("Dara has invited you to join the discussion.");
    await act(async () => { button("Join the stage")!.click(); });
    await act(async () => { button("Decline")!.click(); });
    expect(onJoin).toHaveBeenCalledTimes(1);
    expect(onDecline).toHaveBeenCalledTimes(1);
  });

  it("says why when the invite could not be taken, with one way to close it", async () => {
    const onJoin = vi.fn();
    const onDecline = vi.fn();
    const onClose = vi.fn();
    await act(async () => {
      root.render(
        <InvitePrompt
          inviterName="Dara"
          busy={false}
          refused="That invite is no longer open."
          onJoin={onJoin}
          onDecline={onDecline}
          onClose={onClose}
        />
      );
    });
    expect(host.textContent).toContain("That invite is no longer open.");
    expect(button("Join the stage")).toBeNull();
    expect(button("Decline")).toBeNull();
    await act(async () => { button("OK")!.click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onDecline).not.toHaveBeenCalled();
    expect(onJoin).not.toHaveBeenCalled();
  });
});
