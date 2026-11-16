"use client";

/* Direct messages dock — a floating panel (bottom-right) with a
   conversation list; the thread view itself is the shared DmThread
   (also used by the /messages page). Mounted once in the root layout so
   quick replies work on every page — EXCEPT /messages, where the
   full-page surface takes over and the dock suppresses itself.

   Wide viewports (≥ 760px) get a two-pane layout — conversation list on
   the left, thread on the right. Narrow viewports fall back to a single
   pane with a back arrow.

   Opens straight into a thread from anywhere via the "agora:dm" window
   event (profile Message buttons, the Friends panel, user menus); the
   navbar Messages button goes to the /messages page. Messages are
   friends-only, enforced by RLS. */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "@/components/icons";
import { progressOnClick } from "@/lib/progress";
import { createClient } from "@/lib/supabase-browser";
import UserAvatar from "../UserAvatar";
import useEscapeClose from "@/lib/useEscapeClose";
import { displayName } from "@/lib/names";
import DmThread, {
  type DmThreadHandle,
  type Peer,
  type Thread,
  dmIconBtn,
  relTime,
  YELLOW,
  YELLOW_INK,
} from "./DmThread";
import GroupThread from "./GroupThread";
import GroupTile from "./GroupTile";
import NewGroupModal from "./NewGroupModal";
import { groupPreview, type GroupRow } from "./groups";
import { sessionUser } from "@/lib/session";
import VerifiedMark from "@/components/VerifiedMark";

const WIDE_MIN = 760;
const LIST_WIDTH = 230;

const panelBase: React.CSSProperties = {
  position: "fixed",
  right: 84,
  bottom: 20,
  zIndex: 950,
  display: "flex",
  flexDirection: "column",
  borderRadius: 18,
  /* Frosted, not see-through: unlike the friends panel (which fades the
     sidebar behind it) or the /messages page (which sits on the empty
     page ground), the dock floats over whatever the page is showing —
     feed cards, thumbnails, text — and unblurred translucency turned
     into text-on-text. The blur washes that into soft color; the tint
     keeps the list readable. */
  background: "rgba(10,12,18,0.7)",
  backdropFilter: "blur(24px) saturate(1.15)",
  WebkitBackdropFilter: "blur(24px) saturate(1.15)",
  border: "1px solid rgba(255,255,255,0.1)",
  boxShadow: "0 24px 80px rgba(0,0,0,0.55)",
  overflow: "hidden",
  fontFamily: "'DM Sans', sans-serif",
};

export default function MessagesDock() {
  const [supabase] = useState(() => createClient());
  const [me, setMe] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [wide, setWide] = useState(false);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [search, setSearch] = useState("");
  const [peer, setPeer] = useState<Peer | null>(null);
  const peerRef = useRef<Peer | null>(null);
  const [group, setGroup] = useState<GroupRow | null>(null);
  const groupRef = useRef<GroupRow | null>(null);
  const [newGroup, setNewGroup] = useState(false);
  const [groupSeed, setGroupSeed] = useState<string[] | undefined>(undefined);
  const wideRef = useRef(false);
  const threadRef = useRef<DmThreadHandle>(null);
  const groupThreadRef = useRef<DmThreadHandle>(null);
  const closeTimerRef = useRef<number | null>(null);

  /* The /messages page is the full-size surface; the dock stands down
     there (its badge effect keeps running — the component stays
     mounted). */
  const pathname = usePathname();
  const onMessagesRoute = pathname === "/messages" || !!pathname?.startsWith("/messages/");
  const onMessagesRouteRef = useRef(onMessagesRoute);
  /* The refs mirror the state for the realtime and window-event handlers
     below (the click handlers also set them eagerly, ahead of the
     re-render). */
  useLayoutEffect(() => {
    peerRef.current = peer;
    groupRef.current = group;
    onMessagesRouteRef.current = onMessagesRoute;
  }, [peer, group, onMessagesRoute]);
  /* Arriving on /messages puts the dock away before it paints there. */
  if (onMessagesRoute && open) {
    setOpen(false);
    setClosing(false);
    setPeer(null);
    setGroup(null);
  }

  /* Close plays the panel's exit animation, then unmounts. */
  const closeDock = useCallback(() => {
    if (closeTimerRef.current !== null) return;
    setClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setClosing(false);
      setOpen(false);
      /* Leave no thread "open" behind the closed dock — a mounted thread
         would keep auto-marking its messages read, showing the sender a
         false "Seen" for messages nobody saw. */
      setPeer(null);
      peerRef.current = null;
      setGroup(null);
      groupRef.current = null;
    }, 150);
  }, []);
  useEffect(
    () => () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    },
    []
  );

  useEscapeClose(open, () => {
    if (closing) return; // exit animation already in flight
    const handle = group ? groupThreadRef.current : threadRef.current;
    if (handle?.consumeEscape()) return; // picker / pending reply
    if ((peer || group) && !wide) {
      setPeer(null);
      setGroup(null);
    } else closeDock();
  });

  /* Layout mode tracks the viewport. */
  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${WIDE_MIN}px)`);
    const apply = () => {
      wideRef.current = mq.matches;
      setWide(mq.matches);
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    sessionUser(supabase).then(({ data }) => setMe(data.user?.id ?? null));
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_e, s) => setMe(s?.user?.id ?? null));
    return () => subscription.unsubscribe();
  }, [supabase]);

  const loadThreads = useCallback(
    () =>
      supabase.rpc("get_dm_threads").then(({ data }) => {
        const ts = (data ?? []) as Thread[];
        setThreads(ts);
        return ts;
      }),
    [supabase]
  );

  /* Groups list beside DMs and open in the dock like any thread. The
     open one refreshes with its row (rename, members) and drops out when
     it's gone (left elsewhere, removed, last member out). */
  const loadGroups = useCallback(
    () =>
      supabase.rpc("get_group_threads").then(({ data }) => {
        const gs = (data ?? []) as GroupRow[];
        setGroups(gs);
        const cur = groupRef.current;
        if (cur) {
          const fresh = gs.find((g) => g.chat_id === cur.chat_id);
          if (!fresh) {
            groupRef.current = null;
            setGroup(null);
          } else if (fresh.name !== cur.name || fresh.member_count !== cur.member_count) {
            groupRef.current = fresh;
            setGroup(fresh);
          }
        }
        return gs;
      }),
    [supabase]
  );
  const loadAll = useCallback(() => {
    void loadThreads();
    void loadGroups();
  }, [loadThreads, loadGroups]);

  const selectPeer = useCallback((p: Peer) => {
    peerRef.current = p;
    groupRef.current = null;
    setGroup(null);
    setPeer(p);
  }, []);
  const selectGroup = useCallback((g: GroupRow) => {
    groupRef.current = g;
    peerRef.current = null;
    setPeer(null);
    setGroup(g);
  }, []);

  /* Open events from anywhere in the app. */
  useEffect(() => {
    const cancelClosing = () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setClosing(false);
    };
    const onDm = (e: Event) => {
      const d = (e as CustomEvent).detail as { userId: string; username: string; avatarUrl?: string | null };
      if (!d?.userId) return;
      if (onMessagesRouteRef.current) return; // the page listens for this itself
      cancelClosing();
      setOpen(true);
      loadThreads();
      selectPeer({ id: d.userId, username: d.username, avatarUrl: d.avatarUrl ?? null });
    };
    window.addEventListener("agora:dm", onDm);
    return () => {
      window.removeEventListener("agora:dm", onDm);
    };
  }, [loadThreads, selectPeer]);

  /* Thread-list freshness + navbar badge while the dock is closed. The
     open thread's own appends/mark-read live inside DmThread. */
  useEffect(() => {
    if (!me) return;
    loadThreads();
    loadGroups();
    const channel = supabase
      .channel("dm-inbox")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "direct_messages", filter: `recipient_id=eq.${me}` },
        () => {
          loadThreads();
        }
      )
      .on(
        "postgres_changes",
        /* read_at flips on my received rows when *I* mark threads read —
           on the /messages page or in another tab — so the badge and the
           list previews clear everywhere, not just in this dock. */
        { event: "UPDATE", schema: "public", table: "direct_messages", filter: `recipient_id=eq.${me}` },
        () => {
          loadThreads();
        }
      )
      .on(
        "postgres_changes",
        /* Unsend anywhere refreshes previews (DELETE events can't be
           filtered — old rows carry only the PK — so this over-fires;
           get_dm_threads is cheap). */
        { event: "DELETE", schema: "public", table: "direct_messages" },
        () => {
          loadThreads();
        }
      )
      /* Group activity (RLS streams only my groups' rows; the read
         cursor flips on group_chat_members when I read on the page). */
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "group_messages" }, () => {
        loadGroups();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "group_chat_members" }, () => {
        loadGroups();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [me, supabase, loadThreads, loadGroups]);

  const totalUnread =
    threads.reduce((n, t) => n + Number(t.unread), 0) + groups.reduce((n, g) => n + Number(g.unread), 0);

  /* Unread badge on the navbar Messages button (MVP markup, homepage) —
     kept in sync even while the dock is closed, so DMs are never silent. */
  useEffect(() => {
    const btn = document.getElementById("nav-messages-btn");
    if (!btn) return;
    let badge = btn.querySelector<HTMLElement>(".nav-dm-badge");
    if (totalUnread > 0 && me) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "nav-dm-badge";
        btn.appendChild(badge);
      }
      badge.textContent = totalUnread > 9 ? "9+" : String(totalUnread);
    } else {
      badge?.remove();
    }
  }, [totalUnread, me]);

  const q = search.trim().toLowerCase();
  const visibleThreads = useMemo(
    () =>
      q
        ? threads.filter(
            (t) =>
              t.peer_username.toLowerCase().includes(q) ||
              (t.peer_display_name ?? "").toLowerCase().includes(q)
          )
        : threads,
    [threads, q]
  );
  const visibleGroups = useMemo(
    () =>
      q
        ? groups.filter(
            (g) =>
              g.name.toLowerCase().includes(q) ||
              g.members.some(
                (m) => m.username.toLowerCase().includes(q) || (m.display_name ?? "").toLowerCase().includes(q)
              )
          )
        : groups,
    [groups, q]
  );
  /* One list, newest activity first. */
  const visibleItems = useMemo(
    () =>
      [
        ...visibleThreads.map((t) => ({ kind: "dm" as const, at: t.last_at, t })),
        ...visibleGroups.map((g) => ({ kind: "group" as const, at: g.last_at, g })),
      ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)),
    [visibleThreads, visibleGroups]
  );
  const anyThreads = threads.length > 0 || groups.length > 0;

  if (!me || !open || onMessagesRoute) return null;

  /* ── Conversation list ─────────────────────────────────────────── */
  const threadList = (
    <div style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
      {!anyThreads && (
        <p style={{ color: "#8b8b94", fontSize: 12.5, textAlign: "center", padding: "28px 18px" }}>
          No conversations yet. Open a friend&apos;s menu and hit <b>Message</b>, or use your Friend List.
        </p>
      )}
      {anyThreads && visibleItems.length === 0 && (
        <p style={{ color: "#8b8b94", fontSize: 12.5, textAlign: "center", padding: "28px 18px" }}>No matches.</p>
      )}
      {visibleItems.map((it) => {
        if (it.kind === "group") {
          const g = it.g;
          const gActive = group?.chat_id === g.chat_id;
          return (
            <div
              key={`g-${g.chat_id}`}
              onClick={() => {
                if (!gActive) selectGroup(g);
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 9,
                padding: wide ? "9px 10px" : "10px 14px",
                cursor: "pointer",
                borderBottom: gActive ? `1px solid ${YELLOW}` : "1px solid rgba(255,255,255,0.04)",
                background: gActive ? YELLOW : "transparent",
                borderLeft: "2px solid transparent",
              }}
            >
              <GroupTile members={g.members} size={44} ring={gActive ? YELLOW : "#0b0b0d"} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                  <p
                    style={{
                      margin: 0,
                      flex: 1,
                      minWidth: 0,
                      color: gActive ? YELLOW_INK : "#f5f5f0",
                      fontSize: 14,
                      fontWeight: g.unread > 0 ? 700 : 500,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {g.name}
                  </p>
                  <span style={{ color: gActive ? "rgba(26,14,0,0.7)" : "#7f7f89", fontSize: 11, flexShrink: 0 }}>{relTime(g.last_at)}</span>
                </div>
                <p
                  style={{
                    margin: 0,
                    color: gActive ? "rgba(26,14,0,0.72)" : g.unread > 0 ? "#c9c9d4" : "#8b8b94",
                    fontSize: 12.5,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {groupPreview(g)}
                </p>
              </div>
              {g.unread > 0 && (
                <span
                  style={{
                    background: gActive ? YELLOW_INK : YELLOW,
                    color: gActive ? YELLOW : YELLOW_INK,
                    borderRadius: 999,
                    fontSize: 10.5,
                    fontWeight: 700,
                    minWidth: 18,
                    height: 18,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "0 5px",
                  }}
                >
                  {g.unread}
                </span>
              )}
            </div>
          );
        }
        const t = it.t;
        const active = peer?.id === t.peer_id;
        return (
          <div
            key={t.peer_id}
            onClick={() => {
              if (active) return;
              selectPeer({
                id: t.peer_id,
                username: t.peer_username,
                display_name: t.peer_display_name ?? null,
                avatarUrl: t.peer_avatar_url,
              });
            }}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 9,
              padding: wide ? "9px 10px" : "10px 14px",
              cursor: "pointer",
              borderBottom: "1px solid rgba(255,255,255,0.04)",
              background: active ? YELLOW : "transparent",
              borderLeft: "2px solid transparent",
            }}
          >
            <UserAvatar size={44} username={t.peer_username} avatarUrl={t.peer_avatar_url} seed={t.peer_id} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                <p
                  style={{
                    margin: 0,
                    flex: 1,
                    minWidth: 0,
                    color: active ? YELLOW_INK : "#f5f5f0",
                    fontSize: 14,
                    fontWeight: t.unread > 0 ? 700 : 500,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {displayName({ display_name: t.peer_display_name, username: t.peer_username })}
                  <VerifiedMark id={t.peer_id} username={t.peer_username} />
                </p>
                <span style={{ color: active ? "rgba(26,14,0,0.7)" : "#7f7f89", fontSize: 11, flexShrink: 0 }}>{relTime(t.last_at)}</span>
              </div>
              <p
                style={{
                  margin: 0,
                  color: active ? "rgba(26,14,0,0.72)" : t.unread > 0 ? "#c9c9d4" : "#8b8b94",
                  fontSize: 12.5,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {t.last_from_me ? "You: " : ""}
                {t.last_content}
              </p>
            </div>
            {t.unread > 0 && (
              <span
                style={{
                  background: active ? YELLOW_INK : YELLOW,
                  color: active ? YELLOW : YELLOW_INK,
                  borderRadius: 999,
                  fontSize: 10.5,
                  fontWeight: 700,
                  minWidth: 18,
                  height: 18,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: "0 5px",
                }}
              >
                {t.unread}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );

  const searchField = (
    <div style={{ padding: "8px 10px", borderBottom: "1px solid rgba(255,255,255,0.06)", flexShrink: 0 }}>
      <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
        <span
          style={{
            position: "absolute",
            left: 9,
            display: "inline-flex",
            alignItems: "center",
            color: "rgba(255,255,255,0.5)",
            pointerEvents: "none",
          }}
        >
          <Icon name="search" size={13} />
        </span>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search conversations"
          aria-label="Search conversations"
          style={{
            width: "100%",
            boxSizing: "border-box",
            height: 30,
            borderRadius: 8,
            border: "1px solid rgba(255,255,255,0.1)",
            background: "rgba(255,255,255,0.05)",
            color: "white",
            fontSize: 12.5,
            lineHeight: "28px",
            padding: search ? "0 28px 0 28px" : "0 10px 0 28px",
            outline: "none",
            fontFamily: "inherit",
          }}
        />
        {search && (
          <button
            onClick={() => setSearch("")}
            aria-label="Clear search"
            style={{
              position: "absolute",
              right: 4,
              width: 22,
              height: 22,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              border: "none",
              background: "none",
              color: "rgba(255,255,255,0.5)",
              cursor: "pointer",
              padding: 0,
              borderRadius: 6,
            }}
          >
            <Icon name="x" size={12} />
          </button>
        )}
      </div>
    </div>
  );

  /* ── Layout ────────────────────────────────────────────────────────
     ONE tree for both breakpoints, with keyed children, so crossing
     760px never remounts DmThread (a remount would wipe the draft, a
     pending reply, and an attached image). Wide: header + list + pane.
     Narrow: header + list, or the pane alone (its own back/close). */
  const showList = wide || (!peer && !group);
  return (
    <>
    {newGroup && (
      <NewGroupModal
          initialMembers={groupSeed}
        onClose={() => { setNewGroup(false); setGroupSeed(undefined); }}
        onCreated={(chatId) => {
          setNewGroup(false);
          loadGroups().then((gs) => {
            const g = gs.find((x) => x.chat_id === chatId);
            if (g) selectGroup(g);
          });
        }}
      />
    )}
    <div
      className={`dm-dock-panel${closing ? " dm-dock-closing" : ""}`}
      style={{ ...panelBase, width: wide ? 660 : 350, height: wide ? 560 : 520 }}
    >
      {showList && (
        <div
          key="header"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "10px 12px",
            borderBottom: "1px solid rgba(255,255,255,0.08)",
            flexShrink: 0,
          }}
        >
          <span
            style={{
              color: "#f5f5f0",
              fontWeight: 700,
              fontSize: 14,
              fontFamily: "'Space Grotesk', sans-serif",
              flexShrink: 0,
            }}
          >
            Messages{totalUnread > 0 ? ` (${totalUnread})` : ""}
          </span>
          <button
            onClick={() => setNewGroup(true)}
            style={{ ...dmIconBtn, marginLeft: "auto" }}
            aria-label="New group chat"
            title="New group"
          >
            <Icon name="users" size={15} />
          </button>
          <Link
            href="/messages"
            onClick={progressOnClick}
            aria-label="Open full messages page"
            title="Open full page"
            style={{ ...dmIconBtn, textDecoration: "none" }}
          >
            <Icon name="arrow-up-right" size={14} />
          </Link>
          <button onClick={closeDock} style={dmIconBtn} aria-label="Close messages">
            <Icon name="x" size={14} />
          </button>
        </div>
      )}
      <div key="body" style={{ flex: 1, minHeight: 0, display: "flex" }}>
        {showList && (
          <div
            key="list"
            style={{
              width: wide ? LIST_WIDTH : "100%",
              flexShrink: 0,
              borderRight: wide ? "1px solid rgba(255,255,255,0.08)" : "none",
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
            }}
          >
            {searchField}
            {threadList}
          </div>
        )}
        {group ? (
          <GroupThread
            key="group"
            ref={groupThreadRef}
            me={me}
            chat={group}
            variant="dock"
            topic="dock"
            onBack={
              wide
                ? undefined
                : () => {
                    setGroup(null);
                    loadGroups();
                  }
            }
            onClose={wide ? undefined : closeDock}
            onThreadsChanged={loadAll}
            onLeft={() => {
              groupRef.current = null;
              setGroup(null);
              void loadGroups();
            }}
          />
        ) : peer ? (
          <DmThread
            key="thread"
            ref={threadRef}
            me={me}
            peer={peer}
            variant="dock"
            topic="dock"
            onBack={
              wide
                ? undefined
                : () => {
                    setPeer(null);
                    loadThreads();
                  }
            }
            onClose={wide ? undefined : closeDock}
            onThreadsChanged={loadThreads}
            onLeft={() => { setPeer(null); loadThreads(); }}
            onNewGroup={(p) => { setGroupSeed([p.id]); setNewGroup(true); }}
          />
        ) : (
          wide && (
            <div key="empty" style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <p style={{ color: "#8b8b94", fontSize: 12.5, textAlign: "center", padding: 24 }}>
                {!anyThreads ? "Your conversations will show up here." : "Pick a conversation."}
              </p>
            </div>
          )
        )}
      </div>
    </div>
    </>
  );
}
