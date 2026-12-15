// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ModReport } from "@/lib/modData";

/* The moderator's report queue with reports of a post and a comment:
   the link to each, the Remove button, and what Remove does to the
   queue. The client, the session and the router are stand-ins; the
   page is the real one. */
const rpc = vi.fn();
/* One router for the page's life, as Next's is (the page's effects depend on it). */
const router = { replace: vi.fn(), push: vi.fn() };
vi.mock("@/lib/supabase-browser", () => ({
  createClient: () => ({
    rpc,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { is_moderator: true } }) }) }) }),
  }),
}));
vi.mock("@/lib/session", () => ({ sessionUser: async () => ({ data: { user: { id: "mod1" } } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children) }));
vi.mock("@/components/RouteLoading", () => ({ default: () => createElement("p", null, "loading") }));

import ModPage from "./ModPage";

const base = { created_at: new Date().toISOString(), status: "open" as const, description: null, room_id: null, reporter_id: "r", reporter_username: "red", reported_user_id: "u2", reported_username: "sam" };
const PICTURE = "https://db.example/storage/v1/object/public/post-images/u3/a.webp";
const REPORTS: ModReport[] = [
  { ...base, id: "a", reason: "spam", context: "post", message_content: "Buy now\n\nCheap", post_id: "p1", comment_id: null, content_gone: false },
  { ...base, id: "b", reason: "harassment", context: "comment", message_content: "rude", post_id: "p1", comment_id: "c1", content_gone: false },
  { ...base, id: "c", reason: "hate_speech", context: "comment", message_content: "rude", post_id: "p1", comment_id: "c1", content_gone: false, reporter_username: "oth" },
  { ...base, id: "d", reason: "impersonation", context: "profile", message_content: null },
  { ...base, id: "e", reason: "spam", context: "post", message_content: "Old", post_id: "p9", comment_id: null, content_gone: true },
  { ...base, id: "f", reason: "sexual_content", context: "profile", message_content: null, description: `Picture check: ${PICTURE}`, reporter_id: "u3", reported_user_id: "u3", reporter_username: "kit", reported_username: "kit" },
];

let host: HTMLDivElement;
let root: Root;

const cards = () => [...host.querySelectorAll<HTMLDivElement>("div.p-4")];
const card = (words: string) => cards().find((c) => c.textContent?.includes(words)) ?? null;
const buttonIn = (el: Element | null, words: string) => [...(el?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === words) ?? null;
const tab = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith(name)) ?? null;
/* A click, then whatever it awaits (the stand-in client answers a few ticks later). */
const press = (el: Element | null) => act(async () => {
  (el as HTMLElement).click();
  await new Promise((r) => setTimeout(r, 0));
});

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  rpc.mockReset();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.example");
  rpc.mockImplementation(async (name: string) =>
    name === "mod_list_reports" ? { data: REPORTS, error: null } : name === "mod_remove_reported" ? { data: "removed", error: null } : { data: null, error: null });
  vi.stubGlobal("confirm", vi.fn(() => true));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(createElement(ModPage, { initial: { status: "ok", reports: REPORTS, loadError: null } }));
  });
  /* The page re-checks and reloads in the browser; let that land first. */
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(rpc).toHaveBeenCalledWith("mod_list_reports", { p_status: null, p_limit: 200 });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("ModPage: reported posts and comments", () => {
  it("links each to its thread and offers to remove it", () => {
    const post = card("Reported post:")!;
    expect(post.textContent).toContain("a post ·");
    expect(post.querySelector<HTMLAnchorElement>('a[target="_blank"]')?.getAttribute("href")).toBe("/posts/p1");
    expect(buttonIn(post, "Remove post")).not.toBeNull();
    const comment = card("Harassment")!;
    expect(comment.textContent).toContain("a comment ·");
    expect(comment.querySelector<HTMLAnchorElement>('a[target="_blank"]')?.getAttribute("href")).toBe("/posts/p1#comment-c1");
    expect(buttonIn(comment, "Remove comment")).not.toBeNull();
  });

  it("leaves a person's report as it was", () => {
    const person = card("Impersonation")!;
    expect(person.textContent).toContain("in profile ·");
    expect(person.querySelector('a[target="_blank"]')).toBeNull();
    expect([...person.querySelectorAll("button")].some((b) => b.textContent?.startsWith("Remove"))).toBe(false);
  });

  it("says a picture the check wasn't sure of is that, and links to it unseen", () => {
    const el = card("a picture");
    expect(el?.textContent).toContain("added a picture the automatic check wasn't sure about");
    expect(el?.textContent).not.toContain("reported by");
    expect(el?.querySelector(`a[href="${PICTURE}"]`)?.textContent).toBe("Open the picture");
    expect(el?.querySelector("img")).toBeNull();
  });

  it("says when the post is already gone, with nothing to remove", () => {
    const gone = card("Old")!;
    expect(gone.textContent).toContain("The post has been removed.");
    expect(buttonIn(gone, "Remove post")).toBeNull();
  });

  it("removes a comment and closes every open report of it", async () => {
    expect(tab("Open")?.textContent).toBe("Open6");
    await press(buttonIn(card("Harassment"), "Remove comment"));
    expect(rpc).toHaveBeenCalledWith("mod_remove_reported", { p_report: "b" });
    expect(tab("Open")?.textContent).toBe("Open4");
    expect(tab("Actioned")?.textContent).toBe("Actioned2");
    await press(tab("Actioned"));
    expect(cards().map((c) => c.textContent?.includes("The comment has been removed."))).toEqual([true, true]);
  });

  it("asks first, and does nothing if the moderator says no", async () => {
    vi.stubGlobal("confirm", vi.fn(() => false));
    await press(buttonIn(card("Reported post:"), "Remove post"));
    expect(rpc).not.toHaveBeenCalledWith("mod_remove_reported", expect.anything());
  });
});
