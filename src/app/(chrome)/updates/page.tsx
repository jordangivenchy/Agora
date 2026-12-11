/* /updates: what has been added to AgoraSphere and what is on the way.
   The list is part of the code (lib/updates.ts), so the page needs
   nothing fetched. */

import type { Metadata } from "next";
import UpdatesPage from "@/components/UpdatesPage";

export const metadata: Metadata = { title: "Updates · AgoraSphere" };

export default function UpdatesRoute() {
  return <UpdatesPage />;
}
