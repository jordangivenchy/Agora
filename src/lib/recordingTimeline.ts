/* A recording's playlist text, through our own origin
   (api/recordings/<id>/timeline), asked for once however many places want
   it. The recording page asks the moment it opens, when it knows nothing
   but the id, so the answer is already on its way while the rest of the
   page loads; the page's own read then joins that request rather than
   starting a second one after the first has finished (Jordan, 2026-12-09:
   opening a recording had a run of requests one after another before the
   video could start where it should). */

const asked = new Map<string, Promise<string | null>>();

/** How long an answer is shared: long enough for one page opening, short
    enough that a recording still being finished is read again. */
const KEEP_MS = 15_000;

/** The playlist's text, or null when it can't be read (no recording, not
    posted, not finished). Never rejects. */
export function timelineText(roomId: string): Promise<string | null> {
  const had = asked.get(roomId);
  if (had) return had;
  const p: Promise<string | null> = fetch(`/api/recordings/${roomId}/timeline`)
    .then((r) => (r.ok ? r.text() : null))
    .catch(() => null);
  asked.set(roomId, p);
  void p.then(() => {
    setTimeout(() => {
      if (asked.get(roomId) === p) asked.delete(roomId);
    }, KEEP_MS);
  });
  return p;
}
