/* /trending — folded into Your feed (2026-12-08): its trending
   discussions are under the Popular filter. Old links and bookmarks land
   there. */

import { redirect } from "next/navigation";

export default function TrendingRoute() {
  redirect("/feed?filter=popular");
}
