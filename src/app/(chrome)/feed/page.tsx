/* /feed — what the people you follow are doing. Its own route with the
   shared chrome; the page fetches as the viewer once it is up. */

import type { Metadata } from "next";
import FeedPage from "@/components/feed/FeedPage";

export const metadata: Metadata = { title: "Your feed · AgoraSphere" };

/* ?filter= picks the feed's filter: /trending sends people to Popular. */
export default async function FeedRoute({ searchParams }: { searchParams: Promise<{ filter?: string | string[] }> }) {
  const { filter } = await searchParams;
  return (
    <>
      <FeedPage initialFilter={typeof filter === "string" ? filter : undefined} />
    </>
  );
}
