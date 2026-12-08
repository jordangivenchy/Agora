"use client";

/* A page's place, kept while you look at something else and come back:
   the scroll of `root` and of any box inside it marked
   data-scroll-memory="<name>", saved as they move and put back when the
   page's content is showing again. The feed, the boards and the other
   own-scroll pages scroll in their own boxes, not the window, so the
   browser doesn't do this for them: opening a post and coming back used
   to land at the top (Jordan, 2026-12-08).

   `key` says which view the place belongs to (a filter, a board and its
   sort). `ready` says the view is showing with its content in: false
   while it loads, and on the boards while a post is open over the list
   (the same box scrolls the post, which mustn't overwrite the list's
   place). Each time it turns true the place is put back, so this works
   both when the page is built again and when it never went away. A place
   older than half an hour is dropped, as the page has moved on by then. */

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

const MAX_AGE = 30 * 60_000;
type Saved = { key: string; at: number; tops: Record<string, number> };

function boxes(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("[data-scroll-memory]")];
}

export default function useScrollMemory(
  storageKey: string,
  key: string,
  root: RefObject<HTMLElement | null>,
  ready: boolean,
): void {
  /* Read by the scroll listener. Set before paint, so the scroll that
     follows a post opening (the list giving way to it) isn't saved. */
  const readyRef = useRef(ready);
  useLayoutEffect(() => {
    readyRef.current = ready;
  }, [ready]);

  /* Save: scroll events don't bubble, but a capturing listener on the
     root hears its own and every box's inside it. */
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let frame = 0;
    const save = () => {
      if (!readyRef.current) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!readyRef.current) return;
        const tops: Record<string, number> = { page: el.scrollTop };
        for (const b of boxes(el)) tops[b.dataset.scrollMemory ?? ""] = b.scrollTop;
        try { sessionStorage.setItem(storageKey, JSON.stringify({ key, at: Date.now(), tops } satisfies Saved)); } catch {}
      });
    };
    el.addEventListener("scroll", save, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", save, { capture: true });
    };
  }, [root, storageKey, key]);

  /* Restore, each time the view shows again with its content in. */
  useEffect(() => {
    if (!ready) return;
    let saved: Saved | null = null;
    try { saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") as Saved | null; } catch {}
    if (!saved || saved.key !== key || Date.now() - saved.at > MAX_AGE) return;
    const tops = saved.tops;
    let placed: number | null = null;
    const apply = () => {
      const el = root.current;
      if (!el) return;
      el.scrollTop = tops.page ?? 0;
      for (const b of boxes(el)) {
        const top = tops[b.dataset.scrollMemory ?? ""];
        if (top != null) b.scrollTop = top;
      }
      placed = el.scrollTop;
    };
    const frame = requestAnimationFrame(apply);
    /* Pictures load after the posts and push things down: once more when
       they're in, unless you've moved since. */
    const again = setTimeout(() => {
      if (placed !== null && root.current?.scrollTop === placed) apply();
    }, 700);
    return () => { cancelAnimationFrame(frame); clearTimeout(again); };
  }, [ready, key, storageKey, root]);
}
