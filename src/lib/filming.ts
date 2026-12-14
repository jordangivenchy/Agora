/* The room page while it is being filmed.

   A recording is LiveKit's own browser, on LiveKit's machines, opening
   our room page and filming it (lib/recordingEgress); a host's own
   streaming app opens the same view (lib/ownStream). Both carry the
   call's `token` and `url` in the address. Filming begins when the page
   logs START_RECORDING, so whatever the page shows at that instant is
   the recording's first frame.

   Until 2026-12-10 that instant came while the site's opening was still
   fading: every recording began with half a second of the turning sky
   and the yellow bar (Jordan: "we're still recording the loading
   screen"). Two things keep them out now. A filmed page never shows
   them (BootSplash, lib/progress), which also gets the recorder to the
   stage sooner; and the signal waits until the stage is what is on
   screen (stageInView, whenSettled), cameras included. */

/** Can the recorder see this room at all? It opens the room page signed
    out, and the database shows a signed-out browser only a public room,
    or an invite-code room that lets spectators in (can_enter_room). Any
    other private room it is shown the "Private room" screen instead, and
    filming never starts: on 2026-12-10 three private rooms each ran a
    recorder for their whole length that recorded nothing ("Start signal
    not received"), and ended with a recording that had no video. No
    recorder is started for a room it cannot see (api/egress). */
export function recorderCanSee(room: { is_private?: boolean | null; access_mode?: string | null; allow_spectators?: boolean | null }): boolean {
  if (!room.is_private) return true;
  return room.access_mode === "code" && !!room.allow_spectators;
}

type Place = { pathname: string; search: string };

/** A clip's upright page, which LiveKit films into a file with `film=1`
    in the address (lib/clipVertical/export). */
const CLIP_FILM = /^\/clip\/[^/]+\/vertical\/?$/;

/** A page opened to be filmed, not to be used: the room page with the
    call's `token` and `url`, or a clip's upright page with `film=1`.
    Such a page shows none of the site's opening or its loading bar. */
export function filmedView(loc: Place | null = typeof window === "undefined" ? null : window.location): boolean {
  if (!loc) return false;
  const sp = new URLSearchParams(loc.search);
  if (CLIP_FILM.test(loc.pathname)) return sp.get("film") === "1";
  if (!loc.pathname.startsWith("/agora/")) return false;
  return !!sp.get("token") && !!sp.get("url");
}

/** The same test as an expression for an inline script, which runs
    before any bundle has loaded (BootSplash's starter). */
export const FILMED_VIEW_JS =
  "((/^\\/agora\\//.test(location.pathname) && /[?&]token=[^&]/.test(location.search) && /[?&]url=[^&]/.test(location.search)) || (/^\\/clip\\/[^\\/]+\\/vertical\\/?$/.test(location.pathname) && /[?&]film=1(&|$)/.test(location.search)))";

/** Drawn at all: not `display: none`, and inside nothing that is. */
function drawn(el: Element, view: Window): boolean {
  for (let at: Element | null = el; at; at = at.parentElement) {
    if (view.getComputedStyle(at).display === "none") return false;
  }
  return true;
}

/** Nothing of a loading screen left over the stage, and every picture
    on it has a frame to show. A loading screen (LoadingScreen.tsx, with
    its own bar) counts for as long as it is drawn, a fade included: the
    site's opening, the room's "Entering the Agora". One taken down stays
    in the page with `display: none`. */
export function stageInView(doc: Document = document): boolean {
  const view = doc.defaultView ?? window;
  for (const screen of Array.from(doc.querySelectorAll(".ld-screen"))) {
    if (drawn(screen, view)) return false;
  }
  if (doc.querySelector(".sk-progress[data-nav]")) return false; // the bar of a navigation (lib/progress)
  for (const v of Array.from(doc.querySelectorAll("video"))) {
    if (v.readyState < 2) return false; // no frame yet (HAVE_CURRENT_DATA)
  }
  return true;
}

/** Call `go` once `settled()` has held for `stableMs`, or after `capMs`
    whatever it says: a camera that never sends a frame must not keep a
    recording from starting. The hold covers the moment between a camera
    arriving and its picture being put on the page. Returns a cancel. */
export function whenSettled(
  settled: () => boolean,
  go: () => void,
  { every = 100, stableMs = 300, capMs = 4000 }: { every?: number; stableMs?: number; capMs?: number } = {}
): () => void {
  const began = Date.now();
  let since: number | null = null;
  let over = false;
  const tick = () => {
    if (over) return;
    const now = Date.now();
    let ok = true;
    try { ok = settled(); } catch { /* a check that breaks never holds a recording back */ }
    if (!ok) since = null;
    else since ??= now;
    if ((since !== null && now - since >= stableMs) || now - began >= capMs) {
      over = true;
      clearInterval(timer);
      go();
    }
  };
  const timer = setInterval(tick, every);
  tick();
  return () => { over = true; clearInterval(timer); };
}
