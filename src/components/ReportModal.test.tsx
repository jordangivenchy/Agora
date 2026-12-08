// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/* The report modal, as reporting a post, a comment, or a person: the
   words it shows and exactly what it sends to submit_report. The client
   is a stand-in that records the call. */
const rpc = vi.fn();
vi.mock("@/lib/supabase-browser", () => ({ createClient: () => ({ rpc }) }));

import ReportModal, { reportPreview, type ReportTarget } from "./ReportModal";

let host: HTMLDivElement;
let root: Root;
const onClose = vi.fn();

async function show(target: ReportTarget) {
  await act(async () => {
    root.render(createElement(ReportModal, { target, onClose }));
  });
}
const button = (words: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === words) ?? null;
const press = (el: Element | null) => act(async () => (el as HTMLElement).click());
const text = () => host.textContent ?? "";

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  rpc.mockReset();
  rpc.mockResolvedValue({ data: "r1", error: null });
  onClose.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("ReportModal", () => {
  it("reports a post: says whose post, quotes it, and sends the post", async () => {
    await show({ userId: "u2", username: "sam", context: "post", postId: "p1", messagePreview: "A title — and its body" });
    expect(host.querySelector("h2")?.textContent).toBe("Report @sam's post");
    expect(text()).toContain("Your report is confidential — @sam won't know who reported them.");
    expect(text()).toContain("“A title — and its body”");
    await press(button("Spam"));
    await press(button("Submit report"));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe("submit_report");
    expect(rpc.mock.calls[0][1]).toEqual({
      p_reported: "u2", p_reason: "spam", p_description: null, p_context: "post",
      p_room: null, p_message: null, p_post: "p1",
    });
    expect(text()).toContain("Report submitted");
  });

  it("reports a comment: sends the comment, not the post", async () => {
    await show({ userId: "u2", username: "sam", context: "comment", postId: "p1", commentId: "c1", messagePreview: "rude words" });
    expect(host.querySelector("h2")?.textContent).toBe("Report @sam's comment");
    await press(button("Harassment"));
    await press(button("Submit report"));
    const args = rpc.mock.calls[0][1];
    expect(args.p_context).toBe("comment");
    expect(args.p_comment).toBe("c1");
    expect("p_post" in args).toBe(false);
  });

  it("reports a person with the six arguments it always sent", async () => {
    await show({ userId: "u2", username: "sam", context: "profile" });
    expect(host.querySelector("h2")?.textContent).toBe("Report @sam");
    await press(button("Impersonation"));
    await press(button("Submit report"));
    expect(Object.keys(rpc.mock.calls[0][1]).sort()).toEqual(["p_context", "p_description", "p_message", "p_reason", "p_reported", "p_room"]);
  });

  it("says so when the post or comment has gone", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "content_not_found" } });
    await show({ userId: "u2", username: "sam", context: "comment", postId: "p1", commentId: "c1" });
    await press(button("Spam"));
    await press(button("Submit report"));
    expect(text()).toContain("That comment isn't there any more.");
  });
});

describe("reportPreview", () => {
  it("turns markdown into one plain line", () => {
    expect(reportPreview("# Big **news**\n\nSee [the link](https://x.com) and ![pic](https://x.com/a.png)")).toBe("Big news See the link and");
    expect(reportPreview(null)).toBe("");
  });
});
