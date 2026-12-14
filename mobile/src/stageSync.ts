/* Who may speak in the call is the seat's to say, and the site makes the
   call agree with the seats in place: POST /api/stage/sync reads the
   room's seats and tells LiveKit who may publish, without anybody
   rejoining (the site's lib/stagePermissions; "on stage in about a
   second", 2026-12-13).

   The app used to ask for a new token when its seat changed, and hand
   it to the room it was already in. A connected room takes no notice of
   a new token (livekit-client's Room.connect returns at once when
   connected), so someone brought up from the app, or by a host on the
   app, could not speak until they left and came back. So the app asks
   for this too: after a host here changes the stage, and from the
   person's own phone when its seat and its call disagree (stageCall.ts).

   Anyone with a seat in the room may ask, as may its owner; the site
   only ever sets what the seats already say. */
import { apiFetch, type ApiAuth } from "./api";

/** Have the site make the call's permissions agree with the seats.
    Never throws: the call that follows it (stageCall.ts) asks again, and
    falls back to rejoining. True when the site answered that it did. */
export async function syncStage(auth: ApiAuth, roomId: string): Promise<boolean> {
  try {
    const res = await apiFetch("/api/stage/sync", auth, { method: "POST", body: JSON.stringify({ roomId }) });
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { ok?: unknown } | null;
    return body?.ok === true;
  } catch {
    return false;
  }
}
