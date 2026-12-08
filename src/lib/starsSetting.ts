/* The "Stars behind pages" setting (Settings → Appearance & motion):
   whether the starfield (components/Starfield.tsx, and the home page's
   own copy with its shooting stars) shows behind the pages. The loading
   screen's sky (lib/skySplash.ts) shows either way. Jordan, 2026-12-08:
   a switch to live with both while deciding whether the stars go.

   Kept on this device (localStorage), not the account. Off is applied by
   a style element in <head>, put there by STARS_BOOT_JS before anything
   paints so the stars never flash up first; React leaves extra nodes in
   <head> alone when it hydrates. */

export const STARS_KEY = "agora-stars";
const STYLE_ID = "agora-no-stars";
const NO_STARS_CSS = "#star-canvas,#shooting-svg{display:none!important}";
const CHANGE_EVENT = "agora:stars-changed";

/** Inline in the root layout's <head>. */
export const STARS_BOOT_JS =
  `try{if(localStorage.getItem("${STARS_KEY}")==="0"){var s=document.createElement("style");` +
  `s.id="${STYLE_ID}";s.textContent="${NO_STARS_CSS}";document.head.appendChild(s)}}catch(e){}`;

export function starsOn(): boolean {
  try { return localStorage.getItem(STARS_KEY) !== "0"; } catch { return true; }
}

/** Puts the hiding style in <head>, or takes it out. */
function applyStars(on: boolean): void {
  const existing = document.getElementById(STYLE_ID);
  if (on) existing?.remove();
  else if (!existing) {
    const s = document.createElement("style");
    s.id = STYLE_ID;
    s.textContent = NO_STARS_CSS;
    document.head.appendChild(s);
  }
}

export function setStarsOn(on: boolean): void {
  try {
    if (on) localStorage.removeItem(STARS_KEY);
    else localStorage.setItem(STARS_KEY, "0");
  } catch {}
  applyStars(on);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** For useSyncExternalStore, and the starfield's own loop: told when the
    setting changes here or in another tab. */
export function subscribeStars(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== STARS_KEY && e.key !== null) return;
    applyStars(starsOn());
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}
