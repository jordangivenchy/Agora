/* /updates: everything that has been added to AgoraSphere, newest
   first, under what is on the way (lib/updates.ts). One path down the
   page: the stops ahead are hollow on a dashed stretch, the ones behind
   are filled. The home carousel's "What's new" slide links here. */

import { dayLabel, shippedUpdates, upcomingUpdates } from "@/lib/updates";
import "@/components/updates.css";

export default function UpdatesPage() {
  const ahead = upcomingUpdates();
  const done = shippedUpdates();
  return (
    <main
      className="mx-auto px-6 pb-16 profile-beside-sidebar"
      style={{ paddingTop: "var(--page-top, 28px)", fontFamily: "'DM Sans', sans-serif" }}
    >
      {/* One column in the middle of the space beside the rail: the
          title, then the path. (Most pages hug the rail; this one is a
          single short column, and it reads better centred.) */}
      <div className="upd-page-col">
        <h1 className="page-title">Updates</h1>
        <p className="upd-page-sub">What&apos;s been added to AgoraSphere, newest first, and what&apos;s on the way.</p>
        <ol className="upd-list">
          {ahead.map((u) => (
            <li key={u.id} className="upd-entry next">
              <span className="upd-entry-dot" aria-hidden="true" />
              <div className="upd-entry-when">On the way</div>
              <h2 className="upd-entry-title">{u.title}</h2>
              <p className="upd-entry-text">{u.text}</p>
            </li>
          ))}
          {done.map((u) => (
            <li key={u.id} className="upd-entry">
              <span className="upd-entry-dot" aria-hidden="true" />
              <div className="upd-entry-when">{dayLabel(u.date, true)}</div>
              <h2 className="upd-entry-title">{u.title}</h2>
              <p className="upd-entry-text">{u.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </main>
  );
}
