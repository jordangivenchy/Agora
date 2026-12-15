// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const CLIP = "dced1f3d-6d6e-4774-92be-744c4b761a70";
type Shown = { clipShape: { tall: boolean; made: boolean; onChange: (tall: boolean) => void } | null; canSubmit: boolean; onSubmit: () => void };
const seen = vi.hoisted(() => ({ form: null as unknown, posts: [] as { body: string | null }[] }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@/components/community/PostComposer", () => ({ POST_BODY_MAX: 10000, default: (props: unknown) => { seen.form = props; return null; } }));
vi.mock("@/lib/session", () => ({ sessionUser: async () => ({ data: { user: { id: "me" } }, error: null }) }));
vi.mock("@/lib/supabase-browser", () => {
  const board = { id: "board", name: "Board", kind: "community", color: "#fff", avatar_url: null, is_private: false, community_members: [{ user_id: "me", role: null, favorite: false }] };
  const read = (table: string) => Object.assign(Promise.resolve({ data: table === "communities" ? [board] : [] }), { eq: () => ({ maybeSingle: async () => ({ data: null }) }) });
  return { createClient: () => ({
    rpc: async () => ({ data: null }),
    from: (table: string) => ({
      select: () => read(table),
      insert: (row: { body: string | null }) => { seen.posts.push(row); return { select: () => ({ single: async () => ({ data: { id: "new" }, error: null }) }) }; },
    }),
  }) };
});

import GlobalPostComposer, { openPostComposer } from "./GlobalPostComposer";

let host: HTMLDivElement;
let root: Root;
const form = () => seen.form as Shown;
const open = async (state: string) => {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ state }), { status: 200 }));
  await act(async () => root.render(<GlobalPostComposer />));
  await act(async () => { openPostComposer({ clip: { id: CLIP, title: "The turn", duration: "0:22" } }); await new Promise((r) => setTimeout(r, 20)); });
};
const post = async () => { await act(async () => { form().onSubmit(); await new Promise((r) => setTimeout(r, 20)); }); return seen.posts.at(-1)?.body; };

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  seen.form = null;
  seen.posts.length = 0;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it("posts a clip as its vertical video once that has been made", async () => {
  await open("ready");
  expect(form().clipShape).toMatchObject({ tall: true, made: true });
  expect(await post()).toBe(`${window.location.origin}/clips/${CLIP}?vertical=1`);
});

it("posts it wide when asked to", async () => {
  await open("ready");
  act(() => form().clipShape!.onChange(false));
  expect(await post()).toBe(`${window.location.origin}/clips/${CLIP}`);
});

it("posts it wide while there is no vertical video", async () => {
  await open("none");
  expect(form().clipShape).toMatchObject({ tall: false, made: false });
  expect(await post()).toBe(`${window.location.origin}/clips/${CLIP}`);
});
