/* Pages of a community post list, as the site's "Load more" (the
   Communities tab and a community's page). get_community_posts counts by
   position, so the next page starts where the list ends. A refresh (coming
   back to the screen, a pull) fetches as many posts as the list holds, so
   pages loaded below the first stay, in the order the sort gives now; a
   new sort starts again from one page. Before this the lists stopped at
   30 posts with no way on. */
import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { supabase } from "./supabase";
import { FEED_PAGE, fetchPosts, type PostRow, type PostSort } from "./communities";
import { showToast } from "./toast";

export function usePostPages(community: string | null, sort: PostSort, setPosts: Dispatch<SetStateAction<PostRow[]>>) {
  const depth = useRef(FEED_PAGE);
  const sortShown = useRef(sort);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  /** The list's first page, or as many posts as it held. */
  const fetchFirst = useCallback(async () => {
    if (sortShown.current !== sort) { sortShown.current = sort; depth.current = FEED_PAGE; }
    const limit = depth.current;
    const ps = await fetchPosts(supabase, { community, sort, limit });
    if (sortShown.current === sort) setHasMore(ps.length >= limit);
    return ps;
  }, [community, sort]);

  /** The next page after the `offset` posts already in the list. */
  const loadMore = useCallback(async (offset: number) => {
    if (loadingMore || !hasMore) return;
    const forSort = sort;
    setLoadingMore(true);
    try {
      const more = await fetchPosts(supabase, { community, sort: forSort, offset });
      if (sortShown.current !== forSort) return;
      setPosts((ps) => {
        const have = new Set(ps.map((p) => p.id));
        return [...ps, ...more.filter((p) => !have.has(p.id))];
      });
      depth.current = offset + more.length;
      setHasMore(more.length >= FEED_PAGE);
    } catch {
      showToast("Couldn't load more — try again.");
    } finally {
      setLoadingMore(false);
    }
  }, [community, sort, loadingMore, hasMore, setPosts]);

  return { fetchFirst, loadMore, hasMore, loadingMore };
}
