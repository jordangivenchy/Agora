"use client";

/* /notifications — the full list behind the bell. Same RPC as the bell
   (get_notifications, keyset-paginated on created_at), filter chips
   All · Mentions · Debates · Posts, "Mark all read", realtime refresh.
   Rendered inside the same shell the standalone profile route uses
   (wordmark header + the homepage glass sidebar on lg+). */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase-browser";
import { LoadingLine } from "@/components/LoadingScreen";
import { NOTIF_PAGE, type NotificationsInitial } from "@/lib/notificationsData";
import { Icon } from "@/components/icons";
import UserAvatar from "@/components/UserAvatar";
import {
  actorLabel, matchesFilter, notifDetail, notifHref, notifIcon, notifText, timeAgo,
  type NotifFilter, type NotifRow,
} from "@/lib/notifications";
import { sessionUser } from "@/lib/session";
import { navigateTo, progressOnClick } from "@/lib/progress";
import ActorText from "./ActorText";

const PAGE = NOTIF_PAGE;

const FILTERS: { id: NotifFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "mentions", label: "Mentions" },
  { id: "debates", label: "Discussions" },
  { id: "posts", label: "Posts" },
];

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return "Today";
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  if (now.getTime() - d.getTime() < 7 * 86_400_000) return "This week";
  return "Earlier";
}

export default function NotificationsPage({ initial }: {
  /** The first view, fetched by the route on the server: the page
      renders with it at once and refreshes in the browser as before. */
  initial?: NotificationsInitial;
}) {
  const router = useRouter();
  const [supabase] = useState(() => createClient());
  const [userId, setUserId] = useState<string | null | undefined>(initial ? initial.userId : undefined);
  const [items, setItems] = useState<NotifRow[]>(initial?.items ?? []);
  const [filter, setFilter] = useState<NotifFilter>("all");
  const [loading, setLoading] = useState(!initial);
  const [more, setMore] = useState(initial ? initial.more : true);
  const [busyMore, setBusyMore] = useState(false);
  const sentinel = useRef<HTMLDivElement | null>(null);

  const fetchPage = useCallback(
    async (before: string | null): Promise<NotifRow[]> => {
      const { data } = await supabase.rpc("get_notifications", { p_limit: PAGE, p_before: before });
      return (data ?? []) as NotifRow[];
    },
    [supabase]
  );

  /* Refresh in the browser (the route's first view, if any, shows meanwhile). */
  useEffect(() => {
    let alive = true;
    (async () => {
      const { data: auth } = await sessionUser(supabase);
      if (!alive) return;
      const uid = auth?.user?.id ?? null;
      setUserId(uid);
      if (!uid) { setLoading(false); return; }
      const rows = await fetchPage(null);
      if (!alive) return;
      setItems(rows);
      setMore(rows.length === PAGE);
      setLoading(false);
    })();
    return () => { alive = false; };
  }, [supabase, fetchPage]);

  const loadMore = useCallback(async () => {
    if (busyMore || !more || items.length === 0) return;
    setBusyMore(true);
    const last = items[items.length - 1].created_at;
    const rows = await fetchPage(last);
    setItems((xs) => {
      const seen = new Set(xs.map((x) => x.id));
      return [...xs, ...rows.filter((r) => !seen.has(r.id))];
    });
    setMore(rows.length === PAGE);
    setBusyMore(false);
  }, [busyMore, more, items, fetchPage]);

  /* Infinite scroll: the sentinel at the bottom pulls the next page. */
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) loadMore();
    }, { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore, more]);

  /* Realtime: any insert/update on my rows → refetch the first page
     (coalesced rows move to the top when they update). */
  useEffect(() => {
    if (!userId) return;
    const ch = supabase
      .channel("notif-page")
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` },
        () => { fetchPage(null).then((rows) => setItems((xs) => {
          const ids = new Set(rows.map((r) => r.id));
          return [...rows, ...xs.filter((x) => !ids.has(x.id))];
        })); })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [userId, supabase, fetchPage]);

  const unread = items.filter((n) => !n.read_at).length;

  const markAllRead = useCallback(async () => {
    if (unread === 0) return;
    const now = new Date().toISOString();
    setItems((xs) => xs.map((n) => ({ ...n, read_at: n.read_at ?? now })));
    await supabase.rpc("mark_all_notifications_read");
  }, [unread, supabase]);

  const open = useCallback(
    (n: NotifRow) => {
      const href = notifHref(n);
      if (!n.read_at) {
        setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x)));
        supabase.rpc("mark_notification_read", { p_id: n.id });
      }
      if (href) navigateTo(router, href);
    },
    [supabase, router]
  );

  const visible = useMemo(() => items.filter((n) => matchesFilter(n.type, filter)), [items, filter]);

  const groups = useMemo(() => {
    const out: { label: string; rows: NotifRow[] }[] = [];
    for (const n of visible) {
      const label = dayLabel(n.created_at);
      const g = out[out.length - 1];
      if (g && g.label === label) g.rows.push(n);
      else out.push({ label, rows: [n] });
    }
    return out;
  }, [visible]);

  if (userId === null) {
    /* Same chrome as the signed-in page (and as /messages signed out), so
       the top bar, search and phone tab bar are there on every route. */
    return (
      <>
        <main
          className="max-w-[860px] mx-auto px-6 pb-16 profile-beside-sidebar beside-rail--reading flex flex-col items-center justify-center gap-4"
          style={{ minHeight: "60vh", fontFamily: "'DM Sans', sans-serif" }}
        >
          <p className="m-0" style={{ color: "#8b8b94" }}>Sign in to see your notifications.</p>
          <Link onClick={progressOnClick} href="/login" style={{ color: "#ffb700", fontSize: 14 }}>Sign in →</Link>
        </main>
      </>
    );
  }

  return (
    <>
      <main className="max-w-[860px] mx-auto px-6 pb-16 profile-beside-sidebar beside-rail--reading" style={{ paddingTop: "var(--page-gap-top, 12px)", fontFamily: "'DM Sans', sans-serif" }}>
        <div className="flex items-end justify-between gap-4 flex-wrap mb-4">
          <div>
            <h1 className="page-title">Notifications</h1>
            <p className="m-0 mt-1 text-[12.5px]" style={{ color: "#8b8b94" }}>
              {unread > 0 ? `${unread} unread` : "You're all caught up"}
              {" · "}
              <Link onClick={progressOnClick} href="/settings" style={{ color: "#ffb700", textDecoration: "none" }}>Preferences</Link>
            </p>
          </div>
          <button
            onClick={markAllRead}
            disabled={unread === 0}
            className="flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-lg cursor-pointer"
            style={{
              background: unread > 0 ? "#111114" : "transparent",
              border: `1px solid ${unread > 0 ? "#26262e" : "#1c1c22"}`,
              color: unread > 0 ? "#e8e8ee" : "#55555e",
              fontFamily: "inherit",
            }}
          >
            <Icon name="check-check" size={13} /> Mark all read
          </button>
        </div>

        <div className="flex gap-2 mb-5 flex-wrap">
          {FILTERS.map((f) => {
            const on = filter === f.id;
            return (
              <button
                key={f.id}
                onClick={() => setFilter(f.id)}
                className="text-[12.5px] px-3.5 py-1.5 rounded-full cursor-pointer"
                style={{
                  background: on ? "#ffb700" : "#0b0b0d",
                  border: `1px solid ${on ? "#ffb700" : "#222229"}`,
                  color: on ? "#1a0e00" : "#b8b8c2",
                  fontWeight: on ? 600 : 500,
                  fontFamily: "inherit",
                }}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {loading && (
          <div className="py-20 flex justify-center">
            <LoadingLine label="Loading notifications" />
          </div>
        )}

        {!loading && visible.length === 0 && (
          <div
            className="py-16 px-6 text-center"
            style={{ background: "#000", border: "1px solid #222229", borderRadius: 14 }}
          >
            <span className="inline-flex items-center justify-center mb-3" style={{ width: 44, height: 44, borderRadius: 14, background: "#111114", border: "1px solid #222229", color: "#ffb700" }}>
              <Icon name="bell" size={20} />
            </span>
            <p className="m-0 text-[14px]" style={{ color: "#d5d5dc" }}>
              {filter === "all" ? "Nothing yet" : `No ${FILTERS.find((f) => f.id === filter)?.label.toLowerCase()} yet`}
            </p>
            <p className="m-0 mt-1 text-[12.5px]" style={{ color: "#7f7f89" }}>
              Follow speakers, join communities and set reminders to hear when things happen.
            </p>
          </div>
        )}

        {groups.map((g) => (
          <section key={g.label} className="mb-5">
            <p className="m-0 mb-2 text-[11px] uppercase tracking-wider" style={{ color: "#7f7f89", fontWeight: 600 }}>
              {g.label}
            </p>
            <div style={{ background: "#000", border: "1px solid #222229", borderRadius: 14, overflow: "hidden" }}>
              {g.rows.map((n, i) => {
                const href = notifHref(n);
                const detail = notifDetail(n);
                const unreadRow = !n.read_at;
                return (
                  <button
                    key={n.id}
                    onClick={() => open(n)}
                    className="w-full text-left px-4 py-3.5 flex items-start gap-3"
                    style={{
                      background: unreadRow ? "#09090b" : "transparent",
                      border: "none",
                      borderTop: i === 0 ? "none" : "1px solid #141418",
                      cursor: href ? "pointer" : "default",
                      fontFamily: "inherit",
                    }}
                  >
                    <span className="relative shrink-0">
                      {n.actor_id ? (
                        <UserAvatar username={n.actor_username ?? "?"} avatarUrl={n.actor_avatar_url} size={36} />
                      ) : (
                        <span className="flex items-center justify-center" style={{ width: 36, height: 36, borderRadius: 12, background: "#111114", border: "1px solid #222229", color: unreadRow ? "#ffb700" : "#c0c0c8" }}>
                          <Icon name={notifIcon(n.type)} size={16} />
                        </span>
                      )}
                      <span
                        className="absolute flex items-center justify-center"
                        style={{
                          right: -5, bottom: -5, width: 18, height: 18, borderRadius: 6,
                          background: unreadRow ? "#ffb700" : "#1c1c22",
                          color: unreadRow ? "#1a0e00" : "#a0a0aa",
                          border: "2px solid #000",
                        }}
                      >
                        <Icon name={notifIcon(n.type)} size={9} strokeWidth={2.5} />
                      </span>
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[13.5px]" style={{ color: unreadRow ? "#f5f5f0" : "#c9c9d1", lineHeight: 1.45 }}>
                        <ActorText n={n} text={n.type === "new_follower" ? `${actorLabel(n)} wants to be your friend` : notifText(n)} />
                      </span>
                      {detail && (
                        <span className="block mt-1 text-[12px] truncate" style={{ color: "#8b8b94" }}>
                          “{detail}”
                        </span>
                      )}
                      {n.community_name && (n.type === "post_comment" || n.type === "post_reply" || n.type === "repost" || n.type === "post_upvotes") && (
                        <span className="block mt-1 text-[11px]" style={{ color: "#7f7f89" }}>in {n.community_name}</span>
                      )}
                    </span>
                    <span className="shrink-0 flex items-center gap-2 text-[11px]" style={{ color: "#7f7f89", marginTop: 3 }}>
                      {timeAgo(n.created_at)}
                      {unreadRow && <span style={{ width: 7, height: 7, borderRadius: 4, background: "#ffb700" }} />}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}

        <div ref={sentinel} />
        {more && !loading && items.length > 0 && (
          <div className="flex justify-center py-4">
            <button
              onClick={loadMore}
              disabled={busyMore}
              className="text-[12.5px] px-4 py-2 rounded-lg cursor-pointer"
              style={{ background: "#111114", border: "1px solid #26262e", color: "#d5d5dc", fontFamily: "inherit" }}
            >
              {busyMore ? "Loading…" : "Load more"}
            </button>
          </div>
        )}
      </main>
    </>
  );
}
