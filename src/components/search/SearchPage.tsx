"use client";

/* Search panel — ONE surface anchored under the navbar search box.

   The navbar #searchInput (mvp-home-html.ts) is the only input; page.tsx
   binds it through useNavbarSearch and hands this panel `query`,
   `setQuery`, `open`, `pinned`, `onClose`, `onPin` plus a keyHandlerRef
   the navbar forwards ↑/↓/Enter into.

   Two modes of the same component:
     • unpinned — transient UI state, no URL change. Empty query shows
       Recent searches + Trending now; typing shows search_suggest rows
       (first one highlighted) and instant search_all results underneath.
     • pinned   — Enter with nothing highlighted / "See all results" /
       visiting /search?q= directly. Same panel; the URL becomes
       /search?q=… (the panel replaceStates as the user types), tabs,
       counts and Load more are fully active.

   Results come from the search_all RPC (migration 20260853; visibility
   is enforced inside it so this works signed out — public content only).
   Kind tabs page independently ("Load more" = offset); the All tab is a
   fixed mixed quota from the RPC and doesn't page. */

import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { createClient } from "@/lib/supabase-browser";
import { Icon } from "@/components/icons";
import useEscapeClose from "@/lib/useEscapeClose";
import { pathFor, releaseSectionTitle, setSectionTitle, sectionTitle } from "@/lib/routes";
import { userPath, roomPath } from "@/lib/urls";
import { highlightSegments, excerptAround } from "@/lib/highlight";
import RoomCard, { type RoomCardRoom } from "@/components/RoomCard";
import UserAvatar from "@/components/UserAvatar";
import PostCard, { RepostEmbed, authorLabel, timeAgo, type PostRow } from "@/components/community/PostCard";
import { PersonCard, useFollowToggle, type Suggestion as PersonSuggestion } from "@/components/people/PeopleSuggestions";
import { useUserMenu } from "@/components/userMenuContext";
import { TOPICS } from "@/types/database";
import TopicIcon from "@/components/topicIcons";
import { sessionUser } from "@/lib/session";
import { useRouter } from "next/navigation";
import { navigateTo } from "@/lib/progress";
import { fmtAgo, fmtViews } from "@/lib/duration";
import { useRoomTimes } from "@/lib/useRoomTimes";
import VerifiedMark from "@/components/VerifiedMark";

export type SearchKeyHandler = (e: KeyboardEvent, value: string) => boolean | void;

interface Props {
  open: boolean;
  pinned: boolean;
  query: string;
  setQuery: (q: string) => void;
  onClose: () => void;
  /** Promote the panel to /search?q=… */
  onPin: (q: string) => void;
  /** Navbar keydown → panel (set by the panel, read by useNavbarSearch). */
  keyHandlerRef: MutableRefObject<SearchKeyHandler | null>;
}

export type SearchKind = "all" | "debate" | "post" | "comment" | "community" | "person";
const TABS: { id: SearchKind; label: string }[] = [
  { id: "all", label: "All" },
  { id: "debate", label: "Discussions" },
  { id: "post", label: "Posts" },
  { id: "comment", label: "Comments" },
  { id: "community", label: "Communities" },
  { id: "person", label: "People" },
];
const PAGE = 20;
const INSTANT_LIMIT = 12;
const DEBOUNCE = 120;
const RECENT_KEY = "agora:recent-searches";
const RECENT_MAX = 8;
const ANIM_MS = 180;

type DebatePayload = RoomCardRoom & {
  created_at: string;
  ended_at: string | null;
  recording_url: string | null;
};
type CommentPayload = {
  id: string;
  post_id: string;
  post_title: string;
  community_id: string;
  community_name: string;
  body: string;
  excerpt: string | null;
  created_at: string;
  author: { id: string; username: string; display_name: string | null; avatar_url: string | null } | null;
};
type CommunityPayload = {
  id: string;
  name: string;
  description: string | null;
  avatar_url: string | null;
  color: string | null;
  is_private: boolean;
  members: number;
  joined: boolean;
};
type PersonPayload = {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  verified: boolean;
  bio: string | null;
  is_following: boolean;
  followers: number;
};
type SearchPost = PostRow & { author_avatar_url?: string | null; community_color?: string | null; community_avatar_url?: string | null };

type Row =
  | { kind: "debate"; id: string; rank: number; created_at: string; payload: DebatePayload }
  | { kind: "post"; id: string; rank: number; created_at: string; payload: SearchPost }
  | { kind: "comment"; id: string; rank: number; created_at: string; payload: CommentPayload }
  | { kind: "community"; id: string; rank: number; created_at: string; payload: CommunityPayload }
  | { kind: "person"; id: string; rank: number; created_at: string; payload: PersonPayload };

type SuggestKind = "person" | "community" | "debate";
type Suggest = {
  kind: SuggestKind;
  id: string;
  label: string;
  sublabel: string | null;
  avatar_url: string | null;
  href_hint: string | null;
};
/* Shown for a query too short to suggest for (one array, so it never reads as a change). */
const NO_SUGGESTS: Suggest[] = [];
const KIND_LABEL: Record<SuggestKind, string> = { person: "Person", community: "Community", debate: "Discussion" };

const card: React.CSSProperties = {
  background: "rgba(14,14,17,0.72)",
  backdropFilter: "blur(20px)",
  WebkitBackdropFilter: "blur(20px)",
  border: "1px solid rgba(255,255,255,0.07)",
  borderRadius: 14,
};
const btnGhost: React.CSSProperties = {
  background: "rgba(255,255,255,0.05)",
  border: "0.5px solid rgba(255,255,255,0.14)",
  color: "rgba(238,238,245,0.8)",
  fontFamily: "inherit",
};
const sectionLabel: React.CSSProperties = {
  fontFamily: "'Space Grotesk', sans-serif",
  fontWeight: 700,
  fontSize: 11,
  letterSpacing: "0.06em",
  color: "rgba(255,255,255,0.5)",
  margin: "0 0 8px",
};

/** Query terms wrapped in <mark>. */
export function Highlight({ text, query }: { text: string; query: string }) {
  const segs = useMemo(() => highlightSegments(text, query), [text, query]);
  return (
    <>
      {segs.map((s, i) =>
        s.hit ? (
          <mark key={i} style={{ background: "rgba(244,212,124,0.28)", color: "inherit", borderRadius: 3, padding: "0 1px" }}>
            {s.text}
          </mark>
        ) : (
          <span key={i}>{s.text}</span>
        )
      )}
    </>
  );
}

function readLocalRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string").slice(0, RECENT_MAX) : [];
  } catch { return []; }
}
function writeLocalRecent(list: string[]) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX))); } catch { /* private mode */ }
}

export default function SearchPage({ open, pinned, query: rawQuery, setQuery: setNavQuery, onClose, onPin, keyHandlerRef }: Props) {
  const [supabase] = useState(() => createClient());
  const router = useRouter();
  const { openUserMenu } = useUserMenu();
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  /* Debounced, trimmed copy of the navbar value that drives the RPCs. */
  const [query, setQuery] = useState(rawQuery.trim());
  const [kind, setKind] = useState<SearchKind>("all");
  const [rows, setRows] = useState<Row[] | null>(null);
  /* The search the results on screen answer; any other is still loading. */
  const [doneKey, setDoneKey] = useState<string | null>(null);
  const loading = !!query && doneKey !== `${kind}:${query}`;
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState<"ok" | "warming" | "error">("ok");
  const [recent, setRecent] = useState<string[]>([]);
  const [trending, setTrending] = useState<RoomCardRoom[] | null>(null);
  const [suggestList, setSuggests] = useState<Suggest[]>([]);
  const suggests = query.length >= 2 ? suggestList : NO_SUGGESTS;
  const [active, setActive] = useState(0);
  /* A new query starts its suggestions at the top; one too short to
     suggest for clears them. */
  const applyQuery = useCallback((q: string) => {
    setQuery(q);
    setActive(0);
    if (q.length < 2) setSuggests([]);
  }, []);
  const [joinBusy, setJoinBusy] = useState<string | null>(null);
  const { following, busy: followBusy, toggle: toggleFollow, setFollowing } = useFollowToggle();
  const seq = useRef(0);
  const suggestSeq = useRef(0);
  const legacySuggest = useRef(false);
  const recordedRef = useRef<string>("");
  const bodyRef = useRef<HTMLDivElement>(null);

  /* Mount/unmount with the enter/leave transition. */
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  /* Phones: the sheet is see-through to the starfield, so the page under
     it is hidden while it is up (globals.css phone block keys off this). */
  useEffect(() => {
    document.documentElement.classList.toggle("search-sheet-open", shown);
    return () => document.documentElement.classList.remove("search-sheet-open");
  }, [shown]);
  /* Opening mounts at once and closing starts the leave at once — both
     settled during render, before anything paints; the enter waits two
     frames and the unmount waits out the leave. */
  if (open && !mounted) setMounted(true);
  if (!open && shown) setShown(false);
  useEffect(() => {
    if (open) {
      const raf = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(raf);
    }
    const t = setTimeout(() => setMounted(false), ANIM_MS + 20);
    return () => clearTimeout(t);
  }, [open]);

  useEscapeClose(open, onClose);

  useEffect(() => {
    if (open && pinned) setSectionTitle(sectionTitle("search"));
    return () => { if (pinned) releaseSectionTitle(); };
  }, [open, pinned]);

  /* Auth + recent searches (DB history when signed in, localStorage otherwise). */
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const { data: auth } = await sessionUser(supabase);
      if (cancelled) return;
      const uid = auth?.user?.id ?? null;
      setUserId(uid);
      if (!uid) { setRecent(readLocalRecent()); return; }
      const { data, error } = await supabase
        .from("search_history").select("query").eq("user_id", uid)
        .order("created_at", { ascending: false }).limit(40);
      if (cancelled) return;
      if (error) { setRecent(readLocalRecent()); return; }
      const seen = new Set<string>();
      const list: string[] = [];
      for (const r of (data ?? []) as { query: string }[]) {
        const k = r.query.trim().toLowerCase();
        if (!k || seen.has(k)) continue;
        seen.add(k);
        list.push(r.query.trim());
        if (list.length >= RECENT_MAX) break;
      }
      setRecent(list);
    })();
    return () => { cancelled = true; };
  }, [open, supabase]);

  /* Trending now: live / scheduled rooms (public), fetched once per open. */
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("debate_rooms")
        .select("id, motion, topic_key, status, format, scheduled_start, viewer_count, thumbnail_url, host:users!host_id(id, username, display_name, avatar_url)")
        .in("status", ["live", "scheduled"])
        .order("status", { ascending: true })
        .order("viewer_count", { ascending: false, nullsFirst: false })
        .limit(3);
      if (cancelled) return;
      const list = ((data ?? []) as unknown as (Omit<RoomCardRoom, "host" | "community"> & { host: RoomCardRoom["host"] | RoomCardRoom["host"][] })[])
        .map((r) => ({ ...r, host: Array.isArray(r.host) ? r.host[0] ?? null : r.host, community: null }));
      setTrending(list);
    })();
    return () => { cancelled = true; };
  }, [open, supabase]);

  /* Debounced: navbar value → query (+ ?q= in the address bar when pinned). */
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      const q = rawQuery.trim();
      applyQuery(q);
      if (!q) { setRows(null); setHasMore(false); setStatus("ok"); }
      if (pinned) {
        const desired = pathFor.search(q);
        if (window.location.pathname + window.location.search !== desired) {
          window.history.replaceState(null, "", desired);
        }
      }
    }, DEBOUNCE);
    return () => clearTimeout(t);
  }, [rawQuery, open, pinned, applyQuery]);

  /* Pre-migration fallback for suggestions (direct table queries). */
  const legacyFetch = useCallback(async (q: string): Promise<Suggest[]> => {
    const cleaned = q.replace(/[%_,()]/g, "");
    if (!cleaned) return [];
    const term = `%${cleaned}%`;
    const [peopleRes, commRes, roomsRes] = await Promise.all([
      supabase.from("users").select("id, username, display_name, avatar_url")
        .or(`username.ilike.${cleaned}%,display_name.ilike.${cleaned}%`).limit(4),
      supabase.from("communities").select("id, name, avatar_url").neq("kind", "profile").ilike("name", term).limit(3),
      supabase.from("debate_rooms").select("id, motion, status, thumbnail_url")
        .in("status", ["live", "created", "scheduled"]).ilike("motion", term)
        .order("created_at", { ascending: false }).limit(4),
    ]);
    const out: Suggest[] = [];
    for (const u of (peopleRes.data ?? []) as { id: string; username: string; display_name: string | null; avatar_url: string | null }[]) {
      out.push({ kind: "person", id: u.id, label: u.display_name?.trim() || `@${u.username}`, sublabel: `@${u.username}`, avatar_url: u.avatar_url, href_hint: userPath(u.username) });
    }
    for (const c of (commRes.data ?? []) as { id: string; name: string; avatar_url: string | null }[]) {
      out.push({ kind: "community", id: c.id, label: c.name, sublabel: null, avatar_url: c.avatar_url, href_hint: pathFor.community(c.id) });
    }
    for (const r of (roomsRes.data ?? []) as { id: string; motion: string; status: string; thumbnail_url: string | null }[]) {
      out.push({ kind: "debate", id: r.id, label: r.motion, sublabel: r.status === "live" ? "Live now" : r.status === "scheduled" ? "Scheduled" : "Open", avatar_url: r.thumbnail_url, href_hint: roomPath(r) });
    }
    return out;
  }, [supabase]);

  /* Suggestions follow the debounced query. */
  useEffect(() => {
    if (!open) return;
    const mySeq = ++suggestSeq.current;
    if (query.length < 2) return;
    (async () => {
      let list: Suggest[] = [];
      if (!legacySuggest.current) {
        const { data, error } = await supabase.rpc("search_suggest", { p_q: query, p_limit: 6 });
        if (error) {
          legacySuggest.current = /does not exist|not find|schema cache/i.test(error.message ?? "");
          list = legacySuggest.current ? await legacyFetch(query) : [];
        } else {
          list = (data ?? []) as Suggest[];
        }
      } else {
        list = await legacyFetch(query);
      }
      if (suggestSeq.current !== mySeq) return;
      setSuggests(list);
      setActive(0);
    })();
  }, [query, open, supabase, legacyFetch]);

  /* One page of results. Loading is read off which search the results
     answer (doneKey), and "more" is flagged by its button. */
  const run = useCallback((q: string, k: SearchKind, offset: number) => {
    const mySeq = ++seq.current;
    const limit = pinned || k !== "all" ? PAGE : INSTANT_LIMIT;
    return supabase.rpc("search_all", {
      p_q: q, p_kind: k, p_limit: limit, p_offset: offset,
    }).then(({ data, error }) => {
      if (mySeq !== seq.current) return;
      setDoneKey(`${k}:${q}`);
      setLoadingMore(false);
      if (error) {
        const m = error.message ?? "";
        setStatus(/does not exist|not find|schema cache|404/i.test(m) ? "warming" : "error");
        if (offset === 0) setRows([]);
        return;
      }
      setStatus("ok");
      const list = (data ?? []) as Row[];
      /* Seed the follow toggle with the server's state. */
      const seed: Record<string, boolean> = {};
      for (const r of list) if (r.kind === "person") seed[r.id] = r.payload.is_following;
      if (Object.keys(seed).length) setFollowing((m) => ({ ...seed, ...m }));
      setRows((prev) => {
        if (offset === 0 || !prev) return list;
        const seen = new Set(prev.map((r) => r.id));
        return [...prev, ...list.filter((r) => !seen.has(r.id))];
      });
      setHasMore(k !== "all" && list.length >= limit);
      /* Record the search once results came back for it (not per keystroke). */
      if (offset === 0 && recordedRef.current !== q) {
        recordedRef.current = q;
        setRecent((prev) => {
          const next = [q, ...prev.filter((p) => p.toLowerCase() !== q.toLowerCase())].slice(0, RECENT_MAX);
          if (!userId) writeLocalRecent(next);
          return next;
        });
        if (userId) supabase.from("search_history").insert({ user_id: userId, query: q }).then(() => { /* best effort */ });
      }
    });
  }, [supabase, setFollowing, userId, pinned]);

  useEffect(() => {
    if (!open) return;
    if (!query) return;
    run(query, kind, 0);
  }, [open, query, kind, run]);

  const clearRecent = async () => {
    setRecent([]);
    writeLocalRecent([]);
    if (userId) await supabase.from("search_history").delete().eq("user_id", userId);
  };
  const removeRecent = async (q: string) => {
    const next = recent.filter((p) => p !== q);
    setRecent(next);
    writeLocalRecent(next);
    if (userId) await supabase.from("search_history").delete().eq("user_id", userId).eq("query", q);
  };

  const openPost = (id: string, commentId?: string | null) => { onClose(); navigateTo(router, pathFor.post(id, commentId)); };

  const openSuggest = useCallback((s: Suggest) => {
    // A person: the profile route, in place — the app stays loaded and the
    // route's own loading screen covers the fetch. (A room is a full load:
    // the live room sets itself up from scratch, like the room cards.)
    if (s.kind === "person") { onClose(); navigateTo(router, s.href_hint || userPath(s.label.replace(/^@/, ""))); return; }
    if (s.kind === "community") { onClose(); navigateTo(router, pathFor.community(s.id)); return; }
    window.location.href = roomPath({ id: s.id, motion: s.label });
  }, [onClose, router]);

  /* Navbar keys. Highlight indexes: 0..n-1 suggestions, n = "See all
     results" (unpinned only). Enter with nothing highlighted pins. */
  const seeAllIndex = suggests.length;
  const hasSeeAll = !pinned && query.length > 0;
  const maxIndex = hasSeeAll ? seeAllIndex : suggests.length - 1;
  useEffect(() => {
    keyHandlerRef.current = (e, value) => {
      const q = value.trim();
      if (e.key === "Enter") {
        if (q !== query) { if (q) onPin(q); return true; }
        if (active >= 0 && active < suggests.length) { openSuggest(suggests[active]); return true; }
        if (q) onPin(q);
        return true;
      }
      if (e.key === "ArrowDown") { setActive((a) => Math.min(maxIndex, a + 1)); return true; }
      if (e.key === "ArrowUp") { setActive((a) => Math.max(-1, a - 1)); return true; }
      return false;
    };
    return () => { keyHandlerRef.current = null; };
  }, [keyHandlerRef, query, active, suggests, maxIndex, onPin, openSuggest]);

  const vote = useCallback(async (post: SearchPost, value: number) => {
    if (!userId) { window.location.href = "/login"; return; }
    const delta = value - (post.my_vote ?? 0);
    const patch = (fn: (p: SearchPost) => SearchPost) =>
      setRows((list) => list?.map((r) => r.kind === "post" && r.id === post.id ? { ...r, payload: fn(r.payload) } : r) ?? list);
    patch((p) => ({ ...p, score: p.score + delta, my_vote: value === 0 ? null : value }));
    const { error } = await supabase.rpc("vote_post", { p_post: post.id, p_value: value });
    if (error) patch((p) => ({ ...p, score: post.score, my_vote: post.my_vote }));
  }, [supabase, userId]);

  /* Join / leave: same direct table writes as CommunitiesPage. */
  const toggleJoin = useCallback(async (c: CommunityPayload) => {
    if (!userId) { window.location.href = "/login"; return; }
    setJoinBusy(c.id);
    const { error } = c.joined
      ? await supabase.from("community_members").delete().eq("community_id", c.id).eq("user_id", userId)
      : await supabase.from("community_members").insert({ community_id: c.id, user_id: userId });
    setJoinBusy(null);
    if (error) return;
    setRows((list) => list?.map((r) =>
      r.kind === "community" && r.id === c.id
        ? { ...r, payload: { ...r.payload, joined: !c.joined, members: Math.max(0, c.members + (c.joined ? -1 : 1)) } }
        : r) ?? list);
  }, [supabase, userId]);

  const authorChip = (id: string | null, username: string, dn: string | null, avatar?: string | null) =>
    id ? (
      <span
        onClick={(e) => { e.stopPropagation(); openUserMenu({ x: e.clientX, y: e.clientY }, { userId: id, username }); }}
        className="cursor-pointer inline-flex items-center gap-1"
        style={{ textDecoration: "underline dotted rgba(255,255,255,0.25)", textUnderlineOffset: 2 }}
      >
        {authorLabel(dn, username)}
        <VerifiedMark id={id} username={username} spaced={false} />
      </span>
    ) : <>{authorLabel(dn, username)}<VerifiedMark username={username} /></>;

  /* Past discussions say their views and when they went up. */
  const roomTimes = useRoomTimes((rows ?? []).filter((r) => r.kind === "debate" && r.payload.status === "ended").map((r) => r.id));

  const counts = useMemo(() => {
    const c: Partial<Record<SearchKind, number>> = {};
    for (const r of rows ?? []) c[r.kind] = (c[r.kind] ?? 0) + 1;
    return c;
  }, [rows]);

  if (!mounted) return null;

  const renderDebate = (r: Extract<Row, { kind: "debate" }>) => {
    const d = r.payload;
    const ended = d.status === "ended";
    return (
      <div key={r.id} className="shrink-0 relative">
        <RoomCard room={d} size={168} />
        <p className="m-0 mt-1 text-[10px] truncate" style={{ color: "rgba(238,238,245,0.5)", maxWidth: 168 }}>
          {ended
            ? [roomTimes[r.id] ? fmtViews(roomTimes[r.id].replay_views) : null, fmtAgo(d.ended_at ?? roomTimes[r.id]?.ended_at)].filter(Boolean).join(" · ")
            : d.status === "live" ? "Live now" : d.scheduled_start ? "Scheduled" : "Open"}
        </p>
      </div>
    );
  };

  const renderRow = (r: Row) => {
    switch (r.kind) {
      case "post": {
        const p = r.payload;
        return (
          <PostCard
            key={r.id}
            post={p}
            onOpen={(x) => openPost(x.id)}
            onVote={vote}
            showCommunity
            onOpenCommunity={() => { onClose(); navigateTo(router, pathFor.community(null)); }}
            author={authorChip(p.author_id, p.author_username, p.author_display_name, p.author_avatar_url)}
            communityArt={{ name: p.community_name, color: p.community_color, avatarUrl: p.community_avatar_url }}
            embed={<RepostEmbed post={p} onOpenOriginal={openPost} />}
          />
        );
      }
      case "comment": {
        const c = r.payload;
        const excerpt = c.excerpt?.trim() || excerptAround(c.body, query);
        return (
          <div
            key={r.id}
            role="link"
            tabIndex={0}
            className="px-4 py-3 mb-3 cursor-pointer"
            style={card}
            onClick={() => openPost(c.post_id, c.id)}
            onKeyDown={(e) => { if (e.key === "Enter") openPost(c.post_id, c.id); }}
          >
            <p className="m-0 text-[11.5px] flex items-center gap-1.5 flex-wrap" style={{ color: "rgba(238,238,245,0.6)" }}>
              <Icon name="message-circle" size={12} />
              {c.author ? authorChip(c.author.id, c.author.username, c.author.display_name, c.author.avatar_url) : <span>(deleted)</span>}
              <span>commented on</span>
              <span className="truncate" style={{ color: "#eeeef5", maxWidth: 360 }}><Highlight text={c.post_title} query={query} /></span>
              <span>· {c.community_name} · {timeAgo(c.created_at)}</span>
            </p>
            <p className="m-0 mt-1 text-[12.5px]" style={{ color: "rgba(238,238,245,0.72)", lineHeight: 1.5 }}>
              <Highlight text={excerpt} query={query} />
            </p>
          </div>
        );
      }
      case "community": {
        const c = r.payload;
        const go = () => { onClose(); navigateTo(router, pathFor.community(c.id)); };
        return (
          <div
            key={r.id}
            role="link"
            tabIndex={0}
            className="px-4 py-3 mb-2 flex items-center gap-3 cursor-pointer"
            style={card}
            onClick={go}
            onKeyDown={(e) => { if (e.key === "Enter") go(); }}
          >
            {c.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={c.avatar_url} alt="" width={40} height={40} style={{ width: 40, height: 40, borderRadius: 10, objectFit: "cover", flexShrink: 0 }} />
            ) : (
              <span
                className="inline-flex items-center justify-center shrink-0"
                style={{ width: 40, height: 40, borderRadius: 10, background: c.color ?? "#4a9eff", color: "#fff", fontSize: 16, fontWeight: 700 }}
              >
                {c.name.charAt(0).toUpperCase()}
              </span>
            )}
            <div className="flex-1 min-w-0">
              <p className="m-0 text-[13.5px] font-semibold truncate inline-flex items-center gap-1.5" style={{ color: "#eeeef5" }}>
                <Highlight text={c.name} query={query} />
                {c.is_private && <Icon name="lock" size={11} />}
              </p>
              <p className="m-0 text-[11px]" style={{ color: "rgba(238,238,245,0.5)" }}>
                {c.members} {c.members === 1 ? "member" : "members"}
                {c.description && <> · <span className="truncate"><Highlight text={c.description.slice(0, 120)} query={query} /></span></>}
              </p>
            </div>
            <button
              onClick={(e) => { e.stopPropagation(); toggleJoin(c); }}
              disabled={joinBusy === c.id}
              className="cursor-pointer shrink-0"
              style={{
                fontFamily: "inherit", fontSize: 11.5, fontWeight: 600, padding: "5px 12px", borderRadius: 99,
                background: c.joined ? "rgba(255,255,255,0.06)" : "#4a9eff",
                border: c.joined ? "0.5px solid rgba(255,255,255,0.18)" : "0.5px solid transparent",
                color: c.joined ? "rgba(238,238,245,0.8)" : "#fff",
                opacity: joinBusy === c.id ? 0.6 : 1,
              }}
            >
              {c.joined ? "Joined" : "Join"}
            </button>
          </div>
        );
      }
      default:
        return null;
    }
  };

  const suggestAvatar = (s: Suggest) => {
    if (s.kind === "person") {
      return <UserAvatar size={30} username={s.sublabel?.replace(/^@/, "") ?? "?"} avatarUrl={s.avatar_url} seed={s.id} />;
    }
    if (s.avatar_url) {
      // eslint-disable-next-line @next/next/no-img-element
      return <img src={s.avatar_url} alt="" width={30} height={30} style={{ width: 30, height: 30, borderRadius: 8, objectFit: "cover", flexShrink: 0 }} />;
    }
    return (
      <span
        className="inline-flex items-center justify-center shrink-0"
        style={{ width: 30, height: 30, borderRadius: 8, background: s.kind === "community" ? "#4a9eff" : "rgba(255,255,255,0.08)", color: "#fff", fontSize: 12, fontWeight: 700 }}
      >
        {s.kind === "community" ? s.label.charAt(0).toUpperCase() : <Icon name="monitor-play" size={14} />}
      </span>
    );
  };

  const debates = (rows ?? []).filter((r): r is Extract<Row, { kind: "debate" }> => r.kind === "debate");
  const people = (rows ?? []).filter((r): r is Extract<Row, { kind: "person" }> => r.kind === "person");
  const others = (rows ?? []).filter((r) => r.kind !== "debate" && r.kind !== "person");

  const personFor = (p: PersonPayload): PersonSuggestion => ({
    id: p.id, username: p.username, display_name: p.display_name, avatar_url: p.avatar_url,
    verified: p.verified, reason: p.bio?.trim() || `${p.followers} ${p.followers === 1 ? "follower" : "followers"}`,
    mutual_count: 0, debates_30d: 0,
  });

  const empty = query && rows !== null && rows.length === 0 && !loading && status === "ok";
  const railClass = kind === "all" ? "flex gap-3 overflow-x-auto pb-1" : "flex gap-3 flex-wrap";
  const railStyle = kind === "all" ? { scrollbarWidth: "thin" as const } : undefined;

  return (
    <>
      <div className={`search-panel-scrim${shown ? " is-open" : ""}`} onMouseDown={(e) => e.preventDefault()} onClick={onClose} aria-hidden="true" />
      <div
        className={`search-panel${shown ? " is-open" : ""}${pinned ? " is-pinned" : ""}`}
        role="dialog"
        aria-label="Search"
        /* Keep focus in the navbar box while interacting with the panel. */
        onMouseDown={(e) => { const t = e.target as HTMLElement; if (!t.closest("input,textarea,[contenteditable]")) e.preventDefault(); }}
      >
        <div className="search-panel-body" ref={bodyRef}>
          {!query && (
            <div>
              {/* Recent searches as rows (clock · query · remove). */}
              {recent.length > 0 ? (
                <section className="mb-5">
                  <div className="flex items-center mb-1">
                    <p style={sectionLabel} className="inline-flex items-center gap-1.5"><Icon name="clock" size={12} /> RECENT</p>
                    <button onClick={clearRecent} className="ml-auto cursor-pointer text-[11px] mb-2" style={{ background: "none", border: 0, color: "rgba(238,238,245,0.5)", fontFamily: "inherit" }}>
                      Clear all
                    </button>
                  </div>
                  <div className="search-recent-list">
                    {recent.map((q) => (
                      <div
                        key={q}
                        className="search-recent-row"
                        role="button"
                        tabIndex={0}
                        onClick={() => { setNavQuery(q); applyQuery(q); }}
                        onKeyDown={(e) => { if (e.key === "Enter") { setNavQuery(q); applyQuery(q); } }}
                      >
                        <span className="search-recent-icon"><Icon name="clock" size={14} /></span>
                        <span className="search-recent-text">{q}</span>
                        <button
                          type="button"
                          aria-label={`Remove ${q} from recent searches`}
                          title="Remove"
                          className="search-recent-remove"
                          onClick={(e) => { e.stopPropagation(); removeRecent(q); }}
                        >
                          <Icon name="x" size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              ) : (
                <div className="search-empty">
                  <span className="search-empty-glyph"><Icon name="search" size={22} /></span>
                  <p className="search-empty-title">Search AgoraSphere</p>
                  <p className="search-empty-sub">Discussions, posts, people, communities and comments.</p>
                </div>
              )}

              {/* A way in without typing: one chip per field of study. */}
              <section className="mb-5">
                <p style={sectionLabel} className="inline-flex items-center gap-1.5"><Icon name="layout-grid" size={12} /> BROWSE A FIELD</p>
                <div className="flex gap-2 flex-wrap">
                  {TOPICS.map((cat) => (
                    <button
                      key={cat.key}
                      onClick={() => { setNavQuery(cat.label); applyQuery(cat.label); }}
                      className="cursor-pointer text-[12.5px] rounded-full inline-flex items-center gap-1.5 search-field-chip"
                      style={btnGhost}
                    >
                      <TopicIcon topicKey={cat.key} size={14} /> {cat.label}
                    </button>
                  ))}
                </div>
              </section>

              {trending && trending.length > 0 && (
                <section>
                  <p style={sectionLabel} className="inline-flex items-center gap-1.5"><Icon name="flame" size={12} /> TRENDING NOW</p>
                  <div className="flex gap-3 overflow-x-auto pb-1" style={{ scrollbarWidth: "thin" }}>
                    {trending.map((r) => (
                      <div key={r.id} className="shrink-0"><RoomCard room={r} size={168} /></div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {query && (
            <>
              {suggests.length > 0 && (
                <div className="search-panel-suggests" role="listbox" aria-label="Search suggestions">
                  <p style={sectionLabel}>SUGGESTIONS</p>
                  {suggests.map((s, i) => (
                    <div
                      key={`${s.kind}-${s.id}`}
                      role="option"
                      aria-selected={active === i}
                      onMouseEnter={() => setActive(i)}
                      onClick={() => openSuggest(s)}
                      className={`search-panel-suggest${active === i ? " is-active" : ""}`}
                    >
                      {suggestAvatar(s)}
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <p className="m-0 text-[12.5px] truncate" style={{ color: "#f5f5f0", fontWeight: 600 }}>{s.label}</p>
                        <p className="m-0 text-[10.5px]" style={{ color: "#8b8b94" }}>
                          {s.kind === "debate" && s.sublabel === "Live now"
                            ? <span style={{ color: "#e05a5a", fontWeight: 700 }}>LIVE</span>
                            : s.sublabel}
                          {s.sublabel ? " · " : ""}{KIND_LABEL[s.kind]}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex gap-2 mb-4 flex-wrap items-center search-tabs" role="tablist">
                {TABS.map((t) => {
                  const n = t.id === "all" ? undefined : counts[t.id];
                  return (
                    <button
                      key={t.id}
                      role="tab"
                      aria-selected={kind === t.id}
                      onClick={() => setKind(t.id)}
                      className="cursor-pointer text-[12px] px-3.5 py-1 rounded-lg"
                      style={
                        kind === t.id
                          ? { background: "rgba(255,255,255,0.12)", border: "0.5px solid #4a4a54", color: "#f5f5f0" }
                          : { background: "rgba(20,20,26,0.85)", border: "0.5px solid #34343c", color: "#c0c0c8" }
                      }
                    >
                      {t.label}{n !== undefined && n > 0 ? <span style={{ opacity: 0.65 }}> {n}{hasMore && kind === t.id ? "+" : ""}</span> : null}
                    </button>
                  );
                })}
                {hasSeeAll && (
                  <div
                    role="option"
                    aria-selected={active === seeAllIndex}
                    onMouseEnter={() => setActive(seeAllIndex)}
                    onClick={() => onPin(query)}
                    className={`search-panel-seeall${active === seeAllIndex ? " is-active" : ""}`}
                  >
                    <Icon name="search" size={12} /> See all results for &ldquo;{query}&rdquo; →
                  </div>
                )}
              </div>

              {status === "warming" && (
                <div className="p-8 text-center mb-4" style={card}>
                  <p className="m-0 mb-1 text-[15px] font-semibold" style={{ color: "#eeeef5", fontFamily: "'Space Grotesk', sans-serif" }}>
                    Search is warming up
                  </p>
                  <p className="m-0 text-[12px]" style={{ color: "rgba(238,238,245,0.5)" }}>
                    The search index isn&apos;t ready on this server yet. Try again in a moment.
                  </p>
                </div>
              )}
              {status === "error" && (
                <p className="text-[12px] px-4 py-3 mb-3 rounded-xl" style={{ background: "#111114", border: "1px solid #26262e", color: "#ff8a80" }}>
                  Couldn&apos;t search right now — try again.
                </p>
              )}

              {loading && rows === null && (
                <p className="text-[12px] text-center py-8" style={{ color: "rgba(238,238,245,0.5)" }}>Searching…</p>
              )}

              {empty && (
                <div className="p-8 text-center mb-4" style={card}>
                  <p className="m-0 mb-1 text-[15px] font-semibold" style={{ color: "#eeeef5", fontFamily: "'Space Grotesk', sans-serif" }}>
                    No results for &ldquo;{query}&rdquo;
                  </p>
                  <p className="m-0 text-[12px]" style={{ color: "rgba(238,238,245,0.5)" }}>
                    {kind === "all" ? "Try a different spelling or fewer words." : "Try another tab, or fewer words."}
                  </p>
                </div>
              )}

              {rows !== null && rows.length > 0 && (
                <>
                  {debates.length > 0 && (
                    <section className="mb-5">
                      {kind === "all" && <p className="m-0 mb-2 text-[12px] font-semibold" style={{ color: "rgba(238,238,245,0.7)" }}>Discussions</p>}
                      <div className={railClass} style={railStyle}>{debates.map(renderDebate)}</div>
                    </section>
                  )}

                  {people.length > 0 && (
                    <section className="mb-5">
                      {kind === "all" && <p className="m-0 mb-2 text-[12px] font-semibold" style={{ color: "rgba(238,238,245,0.7)" }}>People</p>}
                      <div className={railClass} style={railStyle}>
                        {people.map((r) => (
                          <PersonCard
                            key={r.id}
                            person={personFor(r.payload)}
                            following={following[r.id] ?? r.payload.is_following}
                            busy={followBusy === r.id}
                            compact={kind === "all"}
                            onToggle={(id, cur) => { toggleFollow(id, cur); }}
                          />
                        ))}
                      </div>
                    </section>
                  )}

                  {others.length > 0 && kind === "all" && (
                    <p className="m-0 mb-2 text-[12px] font-semibold" style={{ color: "rgba(238,238,245,0.7)" }}>Posts &amp; comments</p>
                  )}
                  {others.map(renderRow)}

                  {hasMore && (
                    <button
                      onClick={() => { setLoadingMore(true); run(query, kind, rows.length); }}
                      disabled={loadingMore}
                      className="block w-full cursor-pointer text-[12px] py-2.5 rounded-xl"
                      style={{ ...btnGhost, opacity: loadingMore ? 0.6 : 1 }}
                    >
                      {loadingMore ? "Loading…" : "Load more"}
                    </button>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
