/* The home feed's layout (Jordan, 2026-12-06): past discussions in rows
   of three, between runs of posts, as YouTube's home lays out videos —
   the picture large and whole, no play button over it. Whichever ranks
   first leads; then a row and a run take turns, and what's left of
   either runs on at the end (rows stacked into a gallery, or posts in a
   timeline). Pure; FeedPage draws the blocks.

   Narrow screens only now: on a wide one the feed is two columns that
   scroll on their own, posts in one and discussions in the other
   (FeedPage), since posts of different heights side by side never lined
   up ("it just looks like shit", Jordan, 2026-12-08). */

export type FeedBlock<T> = { kind: "row"; key: string; items: T[] } | { kind: "item"; key: string; item: T };

export const VIDEOS_PER_ROW = 3;
export const POSTS_BETWEEN_ROWS = 4;

export function layoutFeed<T>(
  stream: readonly T[],
  isVideo: (item: T) => boolean,
  keyOf: (item: T) => string,
  { perRow = VIDEOS_PER_ROW, between = POSTS_BETWEEN_ROWS }: { perRow?: number; between?: number } = {}
): FeedBlock<T>[] {
  const videos = stream.filter(isVideo);
  const others = stream.filter((x) => !isVideo(x));
  const blocks: FeedBlock<T>[] = [];
  let v = 0;
  let o = 0;
  let rowNext = stream.length > 0 && isVideo(stream[0]);
  while (v < videos.length || o < others.length) {
    if ((rowNext && v < videos.length) || o >= others.length) {
      const items = videos.slice(v, v + perRow);
      v += items.length;
      blocks.push({ kind: "row", key: `row-${keyOf(items[0])}`, items });
    } else {
      for (const item of others.slice(o, o + between)) blocks.push({ kind: "item", key: keyOf(item), item });
      o += Math.min(between, others.length - o);
    }
    rowNext = !rowNext;
  }
  return blocks;
}
