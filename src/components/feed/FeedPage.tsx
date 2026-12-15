"use client";

/* "Your feed" — the signed-in home. One ranked stream from
   get_home_feed (live rooms, upcoming rooms, community posts/reposts,
   and — under Following — comments by people you follow), with a
   Live-now rail on top and "People to follow" woven in for accounts
   that follow fewer than five people.

   Overlay panel: `open` / `onClose`, same chrome as CommunitiesPage.
   Popular carries what the Trending tab was (TrendingDiscussions; the tab
   folded in here 2026-12-08, and /trending lands on ?filter=popular).
   Signed-out visitors see a sign-in prompt over the trending
   discussions, and nothing else is fetched. Posts open at /posts/<id> through the shell's router
   (pushState + popstate, which page.tsx re-parses). */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createClient } from "@/lib/supabase-browser";
import { Icon } from "@/components/icons";
import useEscapeClose from "@/lib/useEscapeClose";
import { pathFor } from "@/lib/routes";
import { roomPath, replayPath } from "@/lib/urls";
import { TOPICS } from "@/types/database";
import RoomCard, { type RoomCardRoom } from "@/components/RoomCard";
import UserAvatar from "@/components/UserAvatar";
import PostCard, { FEED_MARK, RepostEmbed, TagChip, authorLabel, timeAgo, type PostRow } from "@/components/community/PostCard";
import { fmtAgo, fmtViews, replayLength } from "@/lib/duration";
import VerifiedMark from "@/components/VerifiedMark";
import { useRoomTimes } from "@/lib/useRoomTimes";
import PeopleSuggestions from "@/components/people/PeopleSuggestions";
import CommunitySuggestions from "@/components/community/CommunitySuggestions";
import FeedRail from "@/components/feed/FeedRail";
import { useUserMenu } from "@/components/userMenuContext";
import { sessionUser } from "@/lib/session";
import { useRouter } from "next/navigation";
import { navigateTo } from "@/lib/progress";
import { layoutFeed } from "@/lib/feedLayout";
import useReelVotes from "@/lib/useReelVotes";
import { useMediaQuery } from "@/lib/media";
import useScrollMemory from "@/lib/useScrollMemory";
import VideoCard from "@/components/VideoCard";
import { sampleFeedPosts } from "@/lib/feedSample";
import { readNavUser } from "@/lib/navUserCache";
import PostActions from "@/components/community/PostActions";
import PostListSkeleton from "@/components/community/PostListSkeleton";
import TrendingDiscussions from "@/components/feed/TrendingDiscussions";
import "./feed-videos.css";

interface Props {
  /** Always open as a route; false only when hosted as an overlay. */
  open?: boolean;
  /** Leaving the page; by default, home. */
  onClose?: () => void;
  /** The address's ?filter= (old /trending links arrive with "popular"). */
  initialFilter?: string;
}

type Filter = "all" | "following" | "communities" | "popular";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "following", label: "Following" },
  { id: "communities", label: "My communities" },
  { id: "popular", label: "Popular" },
];
const FILTER_KEY = "agora:feed-filter";
const PAGE = 30;

/* The filter this browser saved, read through useSyncExternalStore: the
   server renders the default and the page re-renders with the stored one
   once hydrated, instead of an effect copying it in. Picks in this tab are
   held in state, so nothing needs to subscribe. */
const noSubscription = () => () => {};
function readSavedFilter(): Filter | null {
  try {
    const saved = localStorage.getItem(FILTER_KEY);
    return saved && FILTERS.some((f) => f.id === saved) ? (saved as Filter) : null;
  } catch {
    return null; // private mode
  }
}
const noSavedFilter = () => null;

type RoomPayload = RoomCardRoom & {
  speakers: number;
  reminder_count: number;
  am_set: boolean;
  created_at: string;
};

type CommentPayload = {
  id: string;
  post_id: string;
  post_title: string;
  body: string;
  created_at: string;
  community_name: string;
  author: { id: string; username: string; display_name: string | null; avatar_url: string | null };
};

type FeedPost = PostRow & { author_avatar_url?: string | null; community_color?: string | null; community_avatar_url?: string | null };

type FeedItem =
  | { kind: "live" | "scheduled" | "replay"; item_id: string; score: number; created_at: string; reason: string; payload: RoomPayload }
  | { kind: "post" | "repost"; item_id: string; score: number; created_at: string; reason: string; payload: FeedPost }
  | { kind: "comment"; item_id: string; score: number; created_at: string; reason: string; payload: CommentPayload };

const card: React.CSSProperties = {
  background: "#000",
  border: "var(--edge)",
  borderRadius: 14,
};

/* Suggestion rows (people, communities) stacked with even gaps. */
const stack: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 16 };

const btnGhost: React.CSSProperties = {
  background: "#000",
  border: "var(--edge-strong)",
  color: "rgba(238,238,245,0.8)",
  fontFamily: "inherit",
};

function whenLabel(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const hours = (d.getTime() - Date.now()) / 3_600_000;
  if (hours < 0) return "starting now";
  if (hours < 1) return `in ${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 24) return `in ${Math.round(hours)}h · ` + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function Reason({ text }: { text: string }) {
  return (
    <p className="m-0 mb-1 text-[12px] inline-flex items-center gap-1" style={{ color: "rgba(238,238,245,0.55)" }}>
      <Icon name="sparkles" size={12} /> {text}
    </p>
  );
}

const isFilter = (f: string | undefined): f is Filter => !!f && FILTERS.some((x) => x.id === f);

export default function FeedPage({ open = true, onClose, initialFilter }: Props) {
  const router = useRouter();
  const close = onClose ?? (() => navigateTo(router, "/"));
  const [supabase] = useState(() => createClient());
  const { openUserMenu } = useUserMenu();
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [followingCount, setFollowingCount] = useState<number | null>(null);
  /* Persisted filter choice: a pick here, else what this browser saved. */
  const [picked, setPicked] = useState<Filter | null>(null);
  const saved = useSyncExternalStore(noSubscription, readSavedFilter, noSavedFilter);
  const filter: Filter = picked ?? (isFilter(initialFilter) ? initialFilter : null) ?? saved ?? "all";
  const [items, setItems] = useState<FeedItem[] | null>(null);
  /* The day and the run of the past discussions in the feed (their rows carry neither). */
  const roomTimes = useRoomTimes((items ?? []).filter((i) => i.kind === "replay").map((i) => i.payload.id));
  /* Profile posts show their author's photo; the feed RPC doesn't send
     it, so it's fetched once per author (as on the Communities page). */
  const [avatars, setAvatars] = useState<Record<string, string | null>>({});
  /* Site moderators can put a post on the home page's carousel. */
  const [siteMod, setSiteMod] = useState(false);
  /* Room for two columns: posts on the left, discussions on the right. */
  const wide = useMediaQuery("(min-width: 1000px)", true);
  /* Your place in the feed (the page's scroll and the discussions
     column's), back where it was after opening a post. */
  const pageRef = useRef<HTMLDivElement>(null);
  useScrollMemory("agora:feed-scroll", filter, pageRef, items !== null);
  const requestedAvatars = useRef<Set<string>>(new Set());
  useEffect(() => {
    const missing = [...new Set((items ?? []).flatMap((i) =>
      (i.kind === "post" || i.kind === "repost") && i.payload.author_id && !i.payload.author_avatar_url
        && i.payload.community_name === `@${i.payload.author_username}`
        ? [i.payload.author_id] : []))].filter((id) => !requestedAvatars.current.has(id));
    if (!missing.length) return;
    missing.forEach((id) => requestedAvatars.current.add(id));
    supabase.from("users").select("id, avatar_url").in("id", missing).then(({ data }) => {
      if (!data) return;
      setAvatars((m) => {
        const next = { ...m };
        for (const u of data as { id: string; avatar_url: string | null }[]) next[u.id] = u.avatar_url;
        return next;
      });
    });
  }, [items, supabase]);
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    supabase.from("users").select("is_moderator").eq("id", userId).maybeSingle()
      .then(({ data }) => { if (alive) setSiteMod(!!(data as { is_moderator?: boolean } | null)?.is_moderator); });
    return () => { alive = false; };
  }, [userId, supabase]);
  /* The filter whose first page is on screen; any other is still loading. */
  const [shownFilter, setShownFilter] = useState<Filter | null>(null);
  const loading = !!userId && shownFilter !== filter;
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reminderBusy, setReminderBusy] = useState<string | null>(null);
  const [suggestionCount, setSuggestionCount] = useState<number | null>(null);
  const [communityCount, setCommunityCount] = useState<number | null>(null);
  const loadSeq = useRef(0);

  useEscapeClose(open, close);

  const pickFilter = (f: Filter) => {
    setPicked(f);
    setError(null);
    try { localStorage.setItem(FILTER_KEY, f); } catch { /* private mode */ }
    /* A ?filter= in the address has been answered: drop it, so a reload
       keeps this pick rather than the link's. */
    if (window.location.search.includes("filter=")) window.history.replaceState(window.history.state, "", "/feed");
  };

  /* Auth + how many people I follow (drives the suggestions placement). */
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const { data: auth } = await sessionUser(supabase);
      if (cancelled) return;
      const uid = auth?.user?.id ?? null;
      setUserId(uid);
      if (!uid) return;
      const { count } = await supabase
        .from("user_follows").select("*", { count: "exact", head: true }).eq("follower_id", uid);
      if (!cancelled) setFollowingCount(count ?? 0);
    })();
    return () => { cancelled = true; };
  }, [open, supabase]);

  /* One page of the feed. Loading is read off which filter's page is on
     screen (shownFilter), and "more" is flagged by its button. */
  const load = useCallback((before: string | null) => {
    const seq = ++loadSeq.current;
    return supabase.rpc("get_home_feed", {
      p_filter: filter, p_limit: PAGE, p_before: before,
    }).then(({ data, error: err }) => {
      if (seq !== loadSeq.current) return;
      setShownFilter(filter);
      setLoadingMore(false);
      if (err) {
        setError(err.message.includes("does not exist")
          ? "The feed isn't set up on this database yet (migration 20260849 pending)."
          : "Couldn't load your feed — try again.");
        if (!before) setItems([]);
        return;
      }
      setError(null);
      const rows = (data ?? []) as FeedItem[];
      /* ?sample=feed on a dev server: made-up @user posts after the first
         past discussion, to see the feed as people will post in it
         (lib/feedSample; never stored). */
      if (process.env.NODE_ENV !== "production" && !before && new URLSearchParams(window.location.search).get("sample") === "feed") {
        const first = rows.findIndex((r) => r.kind === "replay");
        rows.splice(first + 1, 0, ...sampleFeedPosts(readNavUser()?.username ?? null));
      }
      setItems((prev) => {
        if (!before || !prev) return rows;
        const seen = new Set(prev.map((i) => i.item_id));
        return [...prev, ...rows.filter((r) => !seen.has(r.item_id))];
      });
      /* Rooms only ride on the first page; "more" means a full page of
         dated items came back. */
      setHasMore(rows.filter((r) => r.kind !== "live" && r.kind !== "scheduled").length >= PAGE * 0.8);
    });
  }, [supabase, filter]);

  /* Joining a suggested community under My communities brings its posts
     straight in. */
  const onJoinCommunity = useCallback(() => {
    if (filter === "communities") load(null);
  }, [filter, load]);

  useEffect(() => {
    if (!open || !userId) return;
    load(null);
  }, [open, userId, load]);

  /* Live rail stays fresh: debate_rooms status changes re-fetch the
     first page (debounced; the ranked stream below is cheap to re-rank). */
  useEffect(() => {
    if (!open || !userId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase
      .channel("home-feed-live")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "debate_rooms" }, () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => load(null), 1500);
      })
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [open, userId, supabase, load]);

  /* Optimistic post votes (vote_post, as CommunitiesPage). */
  const vote = useCallback(async (post: FeedPost, value: number) => {
    if (!userId) { window.location.href = "/login"; return; }
    const delta = value - (post.my_vote ?? 0);
    const patch = (fn: (p: FeedPost) => FeedPost) =>
      setItems((list) => list?.map((i) =>
        (i.kind === "post" || i.kind === "repost") && i.payload.id === post.id ? { ...i, payload: fn(i.payload) } : i) ?? list);
    patch((p) => ({ ...p, score: p.score + delta, my_vote: value === 0 ? null : value }));
    const { error: err } = await supabase.rpc("vote_post", { p_post: post.id, p_value: value });
    if (err) patch((p) => ({ ...p, score: post.score, my_vote: post.my_vote }));
  }, [supabase, userId]);

  /* A vote cast in the full-screen clips (components/clips/ClipReel). */
  useReelVotes(useCallback((v) => setItems((list) => list?.map((i) =>
    (i.kind === "post" || i.kind === "repost") && i.payload.id === v.id ? { ...i, payload: { ...i.payload, score: v.score, my_vote: v.my_vote } } : i) ?? list), []));

  const toggleReminder = useCallback(async (roomId: string) => {
    if (!userId) { window.location.href = "/login"; return; }
    setReminderBusy(roomId);
    const { data, error: err } = await supabase.rpc("toggle_room_reminder", { p_room: roomId });
    setReminderBusy(null);
    if (err) return;
    const nowSet = data === true;
    setItems((list) => list?.map((i) =>
      i.kind === "scheduled" && i.payload.id === roomId
        ? { ...i, payload: { ...i.payload, am_set: nowSet, reminder_count: Math.max(0, i.payload.reminder_count + (nowSet ? 1 : -1)) } }
        : i) ?? list);
  }, [supabase, userId]);

  const live = useMemo(() => (items ?? []).filter((i) => i.kind === "live"), [items]);
  const stream = useMemo(() => (items ?? []).filter((i) => i.kind !== "live"), [items]);

  /* `content` replaces the label and the tick (it brings its own). */
  const authorChip = (id: string | null, username: string, dn: string | null, avatar?: string | null, label?: string, withAvatar = true, content?: React.ReactNode) =>
    id ? (
      <span
        onClick={(e) => { e.stopPropagation(); openUserMenu({ x: e.clientX, y: e.clientY }, { userId: id, username }); }}
        className="cursor-pointer inline-flex items-center gap-1"
        style={content ? undefined : { textDecoration: "underline dotted rgba(255,255,255,0.25)", textUnderlineOffset: 2 }}
      >
        {withAvatar && <UserAvatar size={14} username={username} avatarUrl={avatar ?? null} seed={id} />}
        {content ?? <>{label ?? authorLabel(dn, username)}<VerifiedMark id={id} username={username} spaced={false} /></>}
      </span>
    ) : content ? <span className="inline-flex items-center gap-1">{content}</span>
      : <>{label ?? authorLabel(dn, username)}<VerifiedMark username={username} /></>;

  const openPost = (id: string) => navigateTo(router, pathFor.post(id));


  if (!open) return null;

  const showSuggestionsInline = userId && followingCount !== null && followingCount < 5;

  const renderItem = (it: FeedItem) => {
    if (it.kind === "post" || it.kind === "repost") {
      const p = it.payload;
      /* A post on someone's own profile (their "@handle" community) reads
         like a tweet: their photo and one name line, not "@jordan ·
         @jordan" beside an "@" tile. */
      const onProfile = p.community_name === `@${p.author_username}`;
      const name = p.author_display_name?.trim();
      /* "Your post" and "@x posted" only repeat the name line below. */
      const reason = it.reason === "Your post" || it.reason === `@${p.author_username} posted` ? null : it.reason;
      return (
        <PostCard
          key={it.item_id}
          layout="feed"
          post={p}
          onOpen={(x) => openPost(x.id)}
          onVote={vote}
          showCommunity={!onProfile}
          onOpenCommunity={() => navigateTo(router, pathFor.community(null))}
          author={onProfile
            ? authorChip(p.author_id, p.author_username, p.author_display_name, null, undefined, false, name ? (
                <><span style={{ color: "#eeeef5", fontWeight: 700 }}>{name}</span><VerifiedMark id={p.author_id} username={p.author_username} spaced={false} /><span style={{ marginLeft: 3 }}>@{p.author_username}</span></>
              ) : undefined)
            : authorChip(p.author_id, p.author_username, p.author_display_name, null, undefined, false)}
          mark={onProfile ? (
            <UserAvatar size={FEED_MARK} username={p.author_username} avatarUrl={p.author_avatar_url ?? (p.author_id ? avatars[p.author_id] : null) ?? null} seed={p.author_id ?? p.author_username} />
          ) : undefined}
          communityArt={{ name: p.community_name, color: p.community_color, avatarUrl: p.community_avatar_url }}
          reason={reason}
          actions={
            <PostActions
              post={p}
              userId={userId ?? null}
              siteMod={siteMod}
              onDeleted={(id) => setItems((list) => list?.filter((i) => !((i.kind === "post" || i.kind === "repost") && i.payload.id === id)) ?? list)}
              onFeatured={(id, at) => setItems((list) => list?.map((i) =>
                (i.kind === "post" || i.kind === "repost") && i.payload.id === id ? { ...i, payload: { ...i.payload, featured_at: at } } : i) ?? list)}
            />
          }
          embed={<RepostEmbed post={p} onOpenOriginal={openPost} />}
        />
      );
    }
    if (it.kind === "scheduled") {
      const r = it.payload;
      const topic = TOPICS.find((t) => t.key === r.topic_key);
      return (
        <div key={it.item_id} className="p-4 mb-3 flex items-center gap-3" style={card}>
          <div className="flex-1 min-w-0">
            <Reason text={it.reason} />
            <p className="m-0 text-[12px] flex items-center gap-1.5 flex-wrap" style={{ color: "rgba(238,238,245,0.55)" }}>
              <span className="text-[11px] font-bold" style={{ color: "#c4b5fd" }}>Scheduled</span>
              {r.host && authorChip(r.host.id, r.host.username, r.host.display_name ?? null, r.host.avatar_url, r.host.display_name?.trim() || r.host.username)}
              {r.community && <><span>·</span><span style={{ color: "#e2b96b" }}>{r.community.name}</span></>}
            </p>
            <p className="m-0 mt-1 text-[15px] font-semibold leading-snug" style={{ color: "#eeeef5" }}>
              <a href={roomPath(r)} className="no-underline" style={{ color: "inherit" }}>{r.motion}</a>
            </p>
            <p className="m-0 mt-1 text-[12px] flex items-center gap-2 flex-wrap" style={{ color: "#f4d47c", fontWeight: 600 }}>
              {whenLabel(r.scheduled_start)}
              {topic && (
                <TagChip name={topic.label} color={topic.color} small />
              )}
              {r.reminder_count > 0 && <span style={{ color: "#8b8b94", fontWeight: 400 }}>{r.reminder_count} waiting</span>}
            </p>
          </div>
          <button
            onClick={() => toggleReminder(r.id)}
            disabled={reminderBusy === r.id}
            title={r.am_set ? "Reminder set — click to remove" : "Notify me when this goes live"}
            aria-pressed={r.am_set}
            className="cursor-pointer"
            style={{
              width: 34, height: 34, borderRadius: "50%",
              display: "inline-flex", alignItems: "center", justifyContent: "center", padding: 0, flexShrink: 0,
              background: r.am_set ? "rgba(226,185,107,0.92)" : "#000",
              border: r.am_set ? "1px solid #d9a238" : "var(--edge-strong)",
              color: r.am_set ? "#3a2a05" : "#c9c9d2",
            }}
          >
            <Icon name="bell" size={15} />
          </button>
        </div>
      );
    }
    if (it.kind === "comment") {
      const c = it.payload;
      return (
        <div
          key={it.item_id}
          className="px-4 py-3 mb-3 cursor-pointer"
          style={card}
          onClick={() => navigateTo(router, pathFor.post(c.post_id, c.id))}
        >
          <Reason text={it.reason} />
          <p className="m-0 text-[11.5px] flex items-center gap-1.5 flex-wrap" style={{ color: "rgba(238,238,245,0.6)" }}>
            <Icon name="message-circle" size={12} />
            {authorChip(c.author.id, c.author.username, c.author.display_name, null, undefined, false)}
            <span>commented on</span>
            <span className="truncate" style={{ color: "#eeeef5", maxWidth: 360 }}>{c.post_title}</span>
            <span>· {timeAgo(c.created_at)}</span>
          </p>
          <p className="m-0 mt-1 text-[12px]" style={{
            color: "rgba(238,238,245,0.5)", lineHeight: 1.5,
            display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
          }}>
            {c.body}
          </p>
        </div>
      );
    }
    return null;
  };

  /* A past discussion as the /replays page shows one (rp-* in
     globals.css): the picture large and whole — no play button or dimming
     over it — its length in the corner, then the title, the host, and
     views · when. */
  const videoCard = (it: FeedItem) => {
    if (it.kind !== "replay") return null;
    const r = it.payload;
    const tm = roomTimes[r.id];
    return (
      <VideoCard
        key={it.item_id}
        href={replayPath(r)}
        /* In place, as a post opens (navigateTo): this was goTo, which
           with no call on reloads the whole site first, so every
           recording opened from the feed began with a fresh page load
           (Jordan, 2026-12-09: "a massive delay… it takes forever"). */
        onOpen={() => navigateTo(router, replayPath({ ...r, thumbnail_url: r.thumbnail_url ?? r.host?.avatar_url }))}
        title={r.motion}
        thumbnail={r.thumbnail_url}
        face={r.host?.avatar_url}
        corner={replayLength(tm)}
        host={r.host ? { id: r.host.id, username: r.host.username, name: r.host.display_name?.trim() || r.host.username } : null}
        community={r.community?.name}
        meta={`${tm ? `${fmtViews(tm.replay_views)} · ` : ""}${fmtAgo(tm?.ended_at ?? it.created_at)}`}
      />
    );
  };

  /* People and communities to follow, for someone who follows few, a
     few posts in (fewer than that and they come after the feed). */
  const suggestionsInline = (
    <div key="suggestions-inline" className="mb-4 post-list-pad" style={stack}>
      <PeopleSuggestions limit={8} layout="row" onLoaded={setSuggestionCount} />
      <CommunitySuggestions limit={8} onJoin={onJoinCommunity} />
    </div>
  );
  const suggestAfter = showSuggestionsInline && stream.length > 4;

  /* After the posts: people to follow when the feed is short, then "Load more". */
  const suggestionsAfter = showSuggestionsInline && stream.length > 0 && stream.length <= 4 && (
    <div className="mb-4" style={stack}>
      <PeopleSuggestions limit={8} layout="row" onLoaded={setSuggestionCount} />
      <CommunitySuggestions limit={8} onJoin={onJoinCommunity} />
    </div>
  );
  const loadMore = hasMore && stream.length > 0 && (
    <button
      onClick={() => {
        /* The oldest dated item on screen, past discussions included:
           with only those in the feed, "Load more" used to do nothing. */
        const dated = stream
          .filter((i) => i.kind === "post" || i.kind === "repost" || i.kind === "comment" || i.kind === "replay")
          .map((i) => i.created_at).sort();
        if (dated[0]) { setLoadingMore(true); load(dated[0]); }
      }}
      disabled={loadingMore}
      className="block w-full cursor-pointer text-[12px] py-2.5 rounded-xl"
      style={{ ...btnGhost, opacity: loadingMore ? 0.6 : 1 }}
    >
      {loadingMore ? "Loading…" : "Load more"}
    </button>
  );

  const filterLabel = FILTERS.find((f) => f.id === filter)?.label ?? "";
  /* Popular: the discussions are the trending ones (TrendingDiscussions),
     not the feed's own past discussions, which would repeat them. */
  const popular = filter === "popular";
  let streamNodes: React.ReactNode = null;
  if (stream.length === 0 && !(popular && items !== null)) {
    /* Loading, or nothing: the placeholders and the empty state above cover it. */
  } else if (wide) {
    /* Two columns (feed-videos.css; Jordan, 2026-12-08): posts and
       comments down the left, one under another, scrolled with the page;
       discussions down the right — coming up, then past ones two across —
       in a column pinned beside them with a scroll of its own. The filter
       above covers both, so each says when it has nothing under it. */
    const isSide = (i: FeedItem) => i.kind === "replay" || i.kind === "scheduled";
    const main = stream.filter((i) => !isSide(i));
    const upcoming = stream.filter((i) => i.kind === "scheduled");
    const past = stream.filter((i) => i.kind === "replay");
    const none = (what: string) => (filter === "all" ? `No ${what} yet.` : `No ${what} under ${filterLabel}.`);
    streamNodes = (
      <div className="feed-cols">
        <section className="feed-main" aria-labelledby="feed-posts-head">
          <h2 id="feed-posts-head" className="feed-col-head">Posts</h2>
          {main.length > 0 ? (
            <div className="feed-posts post-list">
              {main.flatMap((it, i) => (suggestAfter && i === Math.min(3, main.length - 1) ? [renderItem(it), suggestionsInline] : [renderItem(it)]))}
            </div>
          ) : (
            <p className="feed-col-empty">{none("posts")}</p>
          )}
          <div className="feed-posts" style={{ marginTop: 12 }}>
            {suggestionsAfter}
            {loadMore}
          </div>
        </section>
        <aside className="feed-side-col" data-scroll-memory="side" aria-label="Discussions">
          {upcoming.length > 0 && (
            <section className="feed-side-upcoming" aria-labelledby="feed-upcoming-head">
              <h2 id="feed-upcoming-head" className="feed-col-head">Coming up</h2>
              {upcoming.map(renderItem)}
            </section>
          )}
          {popular ? <TrendingDiscussions variant="side" /> : (
            <section aria-labelledby="feed-past-head">
              <h2 id="feed-past-head" className="feed-col-head">Past discussions</h2>
              {past.length > 0
                ? <div className="feed-side-videos">{past.map(videoCard)}</div>
                : <p className="feed-col-empty">{none("past discussions")}</p>}
            </section>
          )}
        </aside>
      </div>
    );
  } else {
    /* One column: rows of past discussions between runs of posts
       (lib/feedLayout). */
    const nodes: React.ReactNode[] = popular ? [<TrendingDiscussions key="trending" variant="rows" />] : [];
    const flow = popular ? stream.filter((i) => i.kind !== "replay") : stream;
    const blocks = layoutFeed(flow, (i) => i.kind === "replay", (i) => i.item_id);
    let placed = false;
    let run: FeedItem[] = [];
    blocks.forEach((b, idx) => {
      if (b.kind === "row") nodes.push(<div key={b.key} className="fv-row vc-grid">{b.items.map(videoCard)}</div>);
      else run.push(b.item);
      const runEnds = b.kind === "item" && blocks[idx + 1]?.kind !== "item";
      if (runEnds) {
        nodes.push(<div key={`run-${run[0].item_id}`} className="fp-run post-list">{run.map(renderItem)}</div>);
        run = [];
      }
      if (suggestAfter && !placed && (runEnds || idx === blocks.length - 1) && idx >= 1) {
        placed = true;
        nodes.push(suggestionsInline);
      }
    });
    streamNodes = nodes;
  }

  return (
    <div
      ref={pageRef}
      className="fixed overflow-y-auto shell-page"
      style={{
        top: "var(--nav-height)",
        left: "calc(var(--sidebar-width) + 12px)",
        right: 0, bottom: 0, zIndex: 50,
        fontFamily: "'DM Sans', sans-serif",
      }}
    >
      <div className="shell-page-inner" style={{ maxWidth: 1800, margin: 0, padding: "20px 24px" }}>
        {/* The rail runs from the top of the page, level with the title,
            beside the head and the columns both (Jordan, 2026-12-08:
            "shift the side rail up"). The feed fills the page up to it:
            capped at 960px it left a gap the width of a column on a wide
            screen (Jordan, 2026-12-06), and the rows of past discussions
            grow into the room. */}
        <div className="flex gap-5 items-start justify-between feed-body">
        <div className="flex-1 min-w-0">
        <div className="page-head feed-head">
          <h1 className="page-title">Your feed</h1>
          <div className="flex gap-2 flex-1 flex-wrap feed-filters">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                onClick={() => pickFilter(f.id)}
                className="cursor-pointer text-[12px] px-3.5 py-1 rounded-lg"
                style={
                  filter === f.id
                    ? { background: "#ffb700", border: "1px solid #ffb700", color: "#1a0e00", fontWeight: 700 }
                    : { background: "#000", border: "var(--edge)", color: "#c0c0c8" }
                }
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {userId === null && (
          <div className="p-8 text-center" style={card}>
            <p className="m-0 mb-1 text-[15px] font-semibold" style={{ color: "#eeeef5", fontFamily: "'Space Grotesk', sans-serif" }}>
              Your feed is for members
            </p>
            <p className="m-0 mb-4 text-[12px]" style={{ color: "rgba(238,238,245,0.5)" }}>
              Sign in to see live discussions from people you follow, posts from your communities, and what&apos;s coming up.
            </p>
            <a href="/login" className="no-underline text-[12px] px-4 py-2 rounded-lg inline-block" style={{ background: "#4a9eff", color: "#fff", fontWeight: 600 }}>
              Sign in
            </a>
          </div>
        )}
        {/* What's on across the site, for anyone (the old Trending tab). */}
        {userId === null && <div className="mt-6"><TrendingDiscussions variant="grid" /></div>}

        {userId && (
          <div>
            {error && (
              <p className="text-[12px] px-4 py-3 mb-3 rounded-xl" style={{ background: "#000", border: "var(--edge)", color: "#ff8a80" }}>
                {error}
              </p>
            )}

            {/* Where the rail isn't shown (under 1440px) — there its Live block covers this. */}
            {live.length > 0 && (
              <section className="mb-5 min-[1440px]:hidden feed-live">
                <p className="m-0 mb-2 text-[12px] font-semibold inline-flex items-center gap-1.5" style={{ color: "rgba(238,238,245,0.7)" }}>
                  <span className="feed-live-dot" aria-hidden="true" /> Live now
                </p>
                <div className="flex gap-3 overflow-x-auto pb-1" style={{ scrollbarWidth: "thin" }}>
                  {live.map((it) => it.kind === "live" && (
                    <div key={it.item_id} className="shrink-0">
                      <RoomCard room={it.payload} size={168} />
                      <p className="m-0 mt-1 text-[12px] truncate" style={{ color: "rgba(238,238,245,0.55)", maxWidth: 168 }}>{it.reason}</p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {loading && items === null && <FeedSkeleton wide={wide} />}

            {items !== null && items.length === 0 && !loading && !error && !popular && (
              <div className="p-8 text-center mb-4" style={card}>
                <p className="m-0 mb-1 text-[15px] font-semibold" style={{ color: "#eeeef5", fontFamily: "'Space Grotesk', sans-serif" }}>
                  {filter === "all" ? "Your feed is empty" : `Nothing under ${FILTERS.find((f) => f.id === filter)?.label}`}
                </p>
                <p className="m-0 text-[12px]" style={{ color: "rgba(238,238,245,0.5)" }}>
                  Follow people and join communities to build your feed.
                </p>
              </div>
            )}

            {items !== null && items.length === 0 && !loading && !popular && (
              <div className="mb-4" style={stack}>
                {/* Under My communities, communities to join lead. */}
                {filter === "communities" && <CommunitySuggestions limit={8} onLoaded={setCommunityCount} onJoin={onJoinCommunity} />}
                <PeopleSuggestions limit={8} layout="row" onLoaded={setSuggestionCount} />
                {filter !== "communities" && <CommunitySuggestions limit={8} onLoaded={setCommunityCount} onJoin={onJoinCommunity} />}
                {suggestionCount === 0 && communityCount === 0 && (
                  <p className="m-0 text-[12px]" style={{ color: "rgba(238,238,245,0.5)" }}>No suggestions yet — check back once more people join.</p>
                )}
                <a
                  href={pathFor.community(null)}
                  onClick={(e) => { e.preventDefault(); navigateTo(router, pathFor.community(null)); }}
                  className="no-underline text-[12px] px-4 py-2 rounded-lg"
                  style={{ ...btnGhost, alignSelf: "flex-start" }}
                >
                  Browse communities →
                </a>
              </div>
            )}

            {streamNodes}

            {/* In two columns these sit at the foot of the posts' column. */}
            {!wide && suggestionsAfter}
            {!wide && loadMore}
          </div>
        )}
        </div>
        {/* From 1440px: under that, posts, discussions and the rail were
            three streams fighting for one screen. */}
        {userId && <FeedRail userId={userId} className="hidden min-[1440px]:block" stickyTop="var(--below-line, 16px)" onJoinCommunity={onJoinCommunity} />}
        </div>
      </div>
    </div>
  );
}

/* Grey stand-ins while the feed loads, in the shape of what's coming, so
   nothing jumps when it arrives: the posts as every post list loads
   (PostListSkeleton), and beside them the discussions' pictures. */
function FeedSkeleton({ wide }: { wide: boolean }) {
  const video = (i: number) => (
    <div key={i} aria-hidden="true">
      <span className="post-sk feed-sk-thumb" />
      <span className="post-sk post-sk-line" style={{ width: "75%", marginTop: 9 }} />
      <span className="post-sk post-sk-line" style={{ width: "50%" }} />
    </div>
  );
  if (!wide) return <PostListSkeleton label="Loading your feed" />;
  return (
    <div className="feed-cols">
      <div className="feed-main">
        <span className="post-sk post-sk-line feed-sk-head" style={{ width: 48 }} aria-hidden="true" />
        <PostListSkeleton label="Loading your feed" />
      </div>
      <div aria-hidden="true">
        <span className="post-sk post-sk-line feed-sk-head" style={{ width: 110 }} />
        <div className="feed-side-videos">{[0, 1, 2, 3, 4, 5].map(video)}</div>
      </div>
    </div>
  );
}
