/* The post a card was already showing, handed to the post page it opens.

   A post's page (/posts/<id>) is drawn by the boards page, which used to
   start as "Communities" with its list loading, wait for that list, and
   only then look the post up: a flash of the wrong page before the
   right one. A card (PostCard) already has the whole post, so it leaves
   it here on the way; the post page opens with it at once and refreshes
   it from the server behind. Kept briefly, for that one hop. */

const KEEP_MS = 60_000;
const handed = new Map<string, { row: unknown; at: number }>();

export function handOffPost(row: { id: string }): void {
  handed.set(row.id, { row, at: Date.now() });
  if (handed.size > 20) {
    const oldest = handed.keys().next().value;
    if (oldest !== undefined) handed.delete(oldest);
  }
}

export function handedPost<T>(id: string): T | null {
  const h = handed.get(id);
  if (!h || Date.now() - h.at > KEEP_MS) return null;
  return h.row as T;
}
