"use client";

/* Communities — a forum, not just a membership list. Each community is
   a board of posts with up/down votes and threaded comments
   (Reddit/Quora-style), backed by 20260815_community_posts.sql and
   20260835_communities_v2.sql:
   - feed + scores via get_community_posts (votes are private rows;
     only aggregates and your own vote leave the database), sorted
     Best (Wilson lower bound) / New / Top
   - voting via vote_post (±1, 0 clears)
   - posts/comments written directly under RLS (as yourself, not
     suspended, rate-limited by trigger, invisible boards excluded)
   - private communities: listed in the rail, content member-only,
     joining goes through request_to_join + mod approval
   - moderation: owner/mods edit description/rules/privacy, manage
     tags, approve requests, delete posts; owner promotes mods
   - images (post-images bucket), reposts (repost_post RPC), share
     links (/?post=<id>)
   Guests can read public boards; any interaction routes to /login. */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { createClient } from "@/lib/supabase-browser";
import { Icon, type IconName } from "@/components/icons";
import { useUserMenu } from "./userMenuContext";
import UserAvatar from "./UserAvatar";
import useEscapeClose from "@/lib/useEscapeClose";
import { formatBookmarks, isGroup, parseBookmarks, safeBookmarks, type Bookmark } from "@/lib/communityBookmarks";
import { uploadPostImage, uploadSquareImage } from "@/lib/postImages";
import CreateCommunityModal from "@/components/community/CreateCommunityModal";
import { getPresenceSnapshot, subscribePresence } from "@/lib/presence";
import { communitySlug, findCommunityBySlug } from "@/lib/communityUrls";
import { pathFor, releaseSectionTitle, setSectionTitle } from "@/lib/routes";
import { BansPanel, ModLogPanel } from "./community/ModerationPanels";
import GifPicker, { giphyEnabled } from "./community/GifPicker";
import EmojiPicker from "./EmojiPicker";
import CommunityPicker from "./community/CommunityPicker";
import RichText from "./community/RichText";
import PostCard, { InlineVotes, PinnedBadge, RoleBadge, TagChip, VoteBox, pictureAlt, timeAgo, type PostRow } from "./community/PostCard";
import PostListSkeleton from "./community/PostListSkeleton";
import InviteFriends from "./community/InviteFriends";
import ReplayEmbed from "./community/ReplayEmbed";
import ClipEmbed, { VideoStill } from "./community/ClipEmbed";
import { stripClipLink } from "@/lib/clipVertical/link";
import { LINK_ROOM, stripVideoLink, videoInBody, videoLinkIn } from "@/lib/videos/link";
import { VideoStopped, usePostVideo } from "@/lib/videos/usePostVideo";
import useReelVotes from "@/lib/useReelVotes";
import { openImage } from "@/lib/lightbox";
import PostTopicQueue from "./community/PostTopicQueue";
import { EMPTY_TOPIC, attachPostTopic, type TopicDraft } from "@/lib/postTopics";
import RichEditor, { type RichEditorHandle } from "./community/RichEditor";
import CommentSheet from "./community/CommentSheet";
import ActionSheet, { type SheetItem } from "./community/ActionSheet";
import ReportModal, { reportPreview, type ReportTarget } from "./ReportModal";
import { createLongPress } from "@/lib/longPress";
import PostComposer, { POST_BODY_MAX } from "./community/PostComposer";
import { sessionUser } from "@/lib/session";
import { usePathname, useRouter } from "next/navigation";
import { requestCreate } from "@/components/GlobalActions";
import { navigateTo } from "@/lib/progress";
import { useCoarsePointer } from "@/lib/pointer";
import { useIsClient, useMediaQuery } from "@/lib/media";
import { readNavUser } from "@/lib/navUserCache";
import { BODY_MIN, NAME_MIN, cleanTextError } from "@/lib/cleanText";
import VerifiedMark from "@/components/VerifiedMark";
import "./communities-loading.css";
import { takePendingPostAction } from "@/lib/pendingPostAction";
import RepostSheet from "./community/RepostSheet";
import ShareSheet from "./community/ShareSheet";
import PostAuthorCard from "./community/PostAuthorCard";
import PostSuggestions from "./community/PostSuggestions";
import "./community/post-tweet.css";
import { displayName } from "@/lib/names";
import { userPath } from "@/lib/urls";
import { handedPost } from "@/lib/postHandoff";
import { largeGif } from "@/lib/giphy";
import useScrollMemory from "@/lib/useScrollMemory";

interface Props {
  /** Always open as a route; false only when hosted as an overlay. */
  open?: boolean;
  /** Leaving the page; by default, home. */
  onClose?: () => void;
  /* Open the room-create modal linked to a community — starts live by
     default; scheduling stays available inside the modal. By default the
     site-wide create modal. */
  onStartDiscussion?: (communityId: string, communityName: string) => void;
}

type Community = {
  id: string;
  name: string;
  kind: string;
  color: string;
  description: string | null;
  rules: string | null;
  is_private: boolean;
  application_prompt: string | null; // mod-written questions applicants must answer
  banner_url: string | null;
  avatar_url: string | null;
  members: number;
  joined: boolean;
  favorite: boolean;        // pinned to the top of the list
  bookmarks: Bookmark[];    // mod-curated sidebar links (Community Bookmarks)
  my_role: string | null;   // 'owner' | 'moderator' | 'member' | null
  requested: boolean;       // pending join request (private boards)
  blocked: boolean;         // you blocked this board (hidden from browse + feed)
};

/* A private community's members are hidden from anyone outside it, so
   its count would read 0 there: say "Private" instead. */
const memberLabel = (c: { members: number; is_private: boolean; joined: boolean }) =>
  c.is_private && !c.joined ? "Private" : `${c.members} member${c.members === 1 ? "" : "s"}`;

type Tag = { id: string; community_id: string; name: string; color: string };

type Post = PostRow;

/* A post being edited, every field as it stands in the composer: the
   picture kept (`imageUrl`, a GIF's too) or a new one picked (`file`,
   shown from `preview`). It starts as the post was written, its video's
   link aside: that is shown as the video (editVideo). */
type EditDraft = {
  id: string; title: string; body: string; tagId: string;
  imageUrl: string | null; file: File | null; preview: string | null;
};
const draftFor = (p: Post): EditDraft => ({
  id: p.id, title: p.title, body: stripVideoLink(p.body), tagId: p.tag_id ?? "",
  imageUrl: p.image_url ?? null, file: null, preview: null,
});


type Comment = {
  id: string;
  post_id: string;
  parent_id: string | null;
  author_id: string | null;
  author_username: string;
  author_display_name: string | null;
  body: string;
  created_at: string;
  score: number;
  my_vote: number | null;
  author_role: string | null;
  image_url: string | null;
  pinned_at: string | null;
};

type JoinRequest = {
  user_id: string;
  created_at: string;
  message: string | null;
  user: { username: string; display_name: string | null; avatar_url: string | null } | null;
};

type Member = {
  user_id: string;
  role: string;
  user: { username: string; display_name: string | null; avatar_url: string | null } | null;
};

type CommunityDebate = {
  id: string;
  motion: string;
  status: string;
  scheduled_start: string | null;
};

type RailDebate = CommunityDebate & {
  community_id: string;
  community_name: string;
  community_color: string;
};

const TAG_COLORS = ["#e2b96b", "#64B5F6", "#00b894", "#d98fb9", "#9d8fd9", "#e0956a"];

/* Homepage v5 glass: translucent card, blur, hairline border. */
const card: React.CSSProperties = {
  background: "#000",
  border: "var(--edge)",
  borderRadius: 14,
};

/* The post id in a /posts/<id> address, else null. */
function postIdIn(pathname: string | null): string | null {
  const m = /^\/posts\/([^/?#]+)/.exec(pathname ?? "");
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}

/* Stored markdown length cap for post bodies and comments. */
const BODY_MAX = POST_BODY_MAX;

/* A comment's first line without its markdown marks — the reply sheet
   shows it under the name of the person being answered. */
function firstLine(md: string): string {
  const line = md.split("\n").map((l) => l.trim()).find((l) => l && !/^!\[/.test(l)) ?? "";
  return line.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`~>#]+/g, "").trim();
}

const inputStyle: React.CSSProperties = {
  background: "#000",
  border: "var(--edge)",
  borderRadius: 9,
  color: "#eeeef5",
  fontSize: 13,
  padding: "9px 12px",
  outline: "none",
  fontFamily: "inherit",
  width: "100%",
  boxSizing: "border-box",
};

/* Solid pill blue — same as the queue Join button (#2f7fe0). */
const btnBlue: React.CSSProperties = {
  background: "#2f7fe0", border: "none",
  color: "#fff", borderRadius: 9, fontFamily: "inherit", cursor: "pointer",
};

const btnGhost: React.CSSProperties = {
  background: "transparent", border: "var(--edge-strong)",
  color: "rgba(238,238,245,0.65)", borderRadius: 9, fontFamily: "inherit", cursor: "pointer",
};

/* Premium header pills — shared base + tinted variants, with a hover
   lift applied via the mouse handlers below. */
const pillBase: React.CSSProperties = {
  fontFamily: "inherit", cursor: "pointer", borderRadius: 999,
  padding: "5px 13px", fontSize: 11, fontWeight: 600, letterSpacing: "0.01em",
  transition: "transform 0.15s ease, box-shadow 0.15s ease, filter 0.15s ease",
  whiteSpace: "nowrap",
  /* Icons sit on the text's centre line, not its baseline. */
  display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5, lineHeight: 1.2,
};
const pillGold: React.CSSProperties = {
  ...pillBase,
  background: "#ffb700",
  border: "none", color: "#1a0e00",
  boxShadow: "0 3px 10px rgba(255,183,0,0.2)",
};
const pillBlue: React.CSSProperties = {
  ...pillBase,
  background: "#2f7fe0",
  border: "none", color: "#fff",
  boxShadow: "0 3px 10px rgba(47,127,224,0.25)",
};
const pillGreen: React.CSSProperties = {
  ...pillBase,
  background: "#000",
  border: "var(--edge)", color: "#35d3ab",
};
const pillAmber: React.CSSProperties = {
  ...pillBase,
  background: "#000",
  border: "var(--edge)", color: "#e2b96b",
};
const pillGlass: React.CSSProperties = {
  ...pillBase,
  background: "#000",
  border: "var(--edge)", color: "#c9c9d2",
};
const liftIn = (e: React.MouseEvent<HTMLButtonElement>) => {
  e.currentTarget.style.transform = "translateY(-1px)";
  e.currentTarget.style.filter = "brightness(1.12)";
};
const liftOut = (e: React.MouseEvent<HTMLButtonElement>) => {
  e.currentTarget.style.transform = "";
  e.currentTarget.style.filter = "";
};

function fmtWhen(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/* One row of a post's ⋯ menu: the click stays in the menu, the menu
   closes, then the action runs. */
function PostMenuItem({ icon, label, onClose, onSelect, danger = false }: {
  icon: IconName;
  label: string;
  onClose: () => void;
  onSelect: () => void;
  danger?: boolean;
}) {
  return (
    <button
      role="menuitem"
      onClick={(e) => { e.stopPropagation(); onClose(); onSelect(); }}
      className="cursor-pointer text-left text-[12.5px] flex items-center gap-2 px-2.5 py-2 rounded-lg"
      style={{ background: "transparent", border: "none", color: danger ? "#ff8a80" : "#e8e8ee", fontFamily: "inherit" }}
      onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(255,255,255,0.07)"; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
    >
      <Icon name={icon} size={14} /> {label}
    </button>
  );
}

export default function CommunitiesPage({ open = true, onClose, onStartDiscussion: startDiscussion }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  /* A finger has no ⌘↩: the composers' placeholders keep the hint for a keyboard. */
  const coarse = useCoarsePointer();
  /* Phones compose in a sheet over the keyboard (CommentSheet.tsx),
     opened from a dock above the tab bar or a comment's Reply; wide
     screens keep the inline composers. `composerFor` is the post whose
     sheet is up, so a sheet never outlives its post. */
  const phone = useMediaQuery("(max-width: 639px)");
  const isClient = useIsClient();
  const [composerFor, setComposerFor] = useState<string | null>(null);
  /* Editing a post's body, as on Reddit: the author only, in the post's
     own view (edit_post). */
  const [editing, setEditing] = useState<EditDraft | null>(null);
  const editVideo = usePostVideo(!!editing);
  const { reset: resetEditVideo, send: sendEditVideo } = editVideo;
  const hasEditVideo = !!editVideo.picked || !!editVideo.kept;
  const close = onClose ?? (() => navigateTo(router, "/"));
  const onStartDiscussion = startDiscussion ?? ((communityId: string, communityName: string) => requestCreate({ motion: "", topic: "", communityId, communityName }));
  const { openUserMenu } = useUserMenu();

  /* Author label → unified user context menu (needs an id; system posts skip
     it). Renders the display name when one exists (no @ prefix), otherwise
     the @handle; the raw username still flows to openUserMenu. */
  /* Boards name people by handle (see PostCard.authorLabel). */
  const authorLabel = (_dn: string | null, username: string) => `@${username}`;
  const authorSpan = (authorId: string | null, username: string, dn: string | null) =>
    authorId ? (
      <span
        onClick={(e) => {
          e.stopPropagation();
          openUserMenu({ x: e.clientX, y: e.clientY }, { userId: authorId, username });
        }}
        className="cursor-pointer inline-flex items-center gap-1"
        style={{ textDecoration: "underline dotted rgba(255,255,255,0.25)", textUnderlineOffset: 2 }}
      >
        {authorLabel(dn, username)}
        <VerifiedMark id={authorId} username={username} spaced={false} />
      </span>
    ) : (
      <>{authorLabel(dn, username)}<VerifiedMark username={username} /></>
    );

  const [supabase] = useState(() => createClient());
  const [userId, setUserId] = useState<string | null>(null);
  /* Whether the viewer is a site moderator: the post menus offer
     "Feature on home" only to them. */
  const [siteMod, setSiteMod] = useState(false);
  useEffect(() => {
    if (!userId) { queueMicrotask(() => setSiteMod(false)); return; }
    let alive = true;
    supabase.from("users").select("is_moderator").eq("id", userId).maybeSingle()
      .then(({ data }) => { if (alive) setSiteMod(!!(data as { is_moderator?: boolean } | null)?.is_moderator); });
    return () => { alive = false; };
  }, [supabase, userId]);

  /* Live presence (45s heartbeat / 90s staleness) — the store is kept
     running by FriendsSection on the homepage shell; we only read it. */
  const presence = useSyncExternalStore(subscribePresence, getPresenceSnapshot, () => getPresenceSnapshot());

  const [communities, setCommunities] = useState<Community[]>([]);
  const [communitiesLoaded, setCommunitiesLoaded] = useState(false);
  const [tagsByCommunity, setTagsByCommunity] = useState<Record<string, Tag[]>>({});
  const [selected, setSelected] = useState<string>("all"); // 'all' | community id
  const [posts, setPosts] = useState<Post[]>([]);
  const [sort, setSort] = useState<"best" | "new" | "top">("best");
  /* The board and sort whose posts are on screen; any other is still loading. */
  const [postsFor, setPostsFor] = useState<string | null>(null);
  const loadingPosts = postsFor !== `${selected}|${sort}`;
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* Rail filter + per-community notification mutes (mine). */
  const [railQuery, setRailQuery] = useState("");
  const [myMutes, setMyMutes] = useState<Set<string>>(new Set());
  const [myBlocks, setMyBlocks] = useState<Set<string>>(new Set());
  /* The board ⋯ overflow menu — its anchor coords (fixed-positioned so it
     escapes the header card's overflow:hidden), or null when closed. */
  const [boardMenuAt, setBoardMenuAt] = useState<{ top: number; left: number } | null>(null);

  // Post detail
  const [openPost, setOpenPost] = useState<Post | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [hasMoreComments, setHasMoreComments] = useState(false);
  const [loadingMoreComments, setLoadingMoreComments] = useState(false);
  /* A thread just opened: its post is up, its first page of comments
     isn't in yet. A small loader holds their place (not "No comments
     yet", which used to show until they came). */
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [commentSort, setCommentSort] = useState<"top" | "new">("top");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [pendingCommentId, setPendingCommentId] = useState<string | null>(null);
  const [flashCommentId, setFlashCommentId] = useState<string | null>(null);


  // Composers
  const [composing, setComposing] = useState(false);
  /* Verified accounts can attach a conversation to a post (lib/postTopics). */
  const [meVerified, setMeVerified] = useState(false);
  const [newTopic, setNewTopic] = useState<TopicDraft>(EMPTY_TOPIC);
  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState("");
  const [newTagId, setNewTagId] = useState<string>("");
  const [newImage, setNewImage] = useState<File | null>(null);
  const newVideo = usePostVideo(composing);
  const { reset: resetNewVideo, send: sendNewVideo } = newVideo;
  const hasNewVideo = !!newVideo.picked;
  const [newImagePreview, setNewImagePreview] = useState<string | null>(null);
  /* GIPHY picks (mutually exclusive with a file attachment). */
  const [newGifUrl, setNewGifUrl] = useState<string | null>(null);
  const [gifPickerFor, setGifPickerFor] = useState<null | "post" | "comment" | "reply">(null);
  const [commentGifUrl, setCommentGifUrl] = useState<string | null>(null);
  /* Emoji picker (shared popover) for the post body / comment box. */
  const [emojiFor, setEmojiFor] = useState<null | "post" | "comment" | "reply">(null);
  const commentInputRef = useRef<RichEditorHandle | null>(null);
  const commentImageInputRef = useRef<HTMLInputElement | null>(null);
  const replyInputRef = useRef<RichEditorHandle | null>(null);
  const replyImageInputRef = useRef<HTMLInputElement | null>(null);
  const [composeCommunity, setComposeCommunity] = useState<string>("");
  /* /communities?compose=profile (the profile's "New post"): open the
     composer on my own u/ board once the list is in. */
  const composeParamRef = useRef(false);
  useEffect(() => {
    if (composeParamRef.current || !communitiesLoaded || !userId) return;
    let wanted: string | null = null;
    try { wanted = new URLSearchParams(window.location.search).get("compose"); } catch {}
    if (wanted !== "profile" && wanted !== "1") return;
    const mine = communities.find((c) => c.kind === "profile" && c.my_role === "owner");
    let target = mine?.id ?? null;
    if (wanted === "1") {
      /* Generic "Write a post": the board you last posted to, else your u/ board. */
      let last: string | null = null;
      try { last = window.localStorage.getItem("agora:lastPostCommunity"); } catch {}
      const ok = communities.find((c) => c.id === last && c.joined);
      target = ok?.id ?? mine?.id ?? communities.find((c) => c.joined)?.id ?? null;
    }
    if (!target) return;
    composeParamRef.current = true;
    queueMicrotask(() => {
      setSelected("all");
      setComposeCommunity(target as string);
      setComposing(true);
      try { window.history.replaceState(null, "", "/communities"); } catch {}
    });
  }, [communitiesLoaded, userId, communities]);

  /* "+ New community" opens CreateCommunityModal (community/). */
  const [creatingCommunity, setCreatingCommunity] = useState(false);
  /* The header's single "+" — a menu choosing between a post and a community. */
  const [plusOpen, setPlusOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Sharing / reposting
  /* What the share window is up for (ShareSheet): a post, or one of the
     open post's comments. */
  const [shareFor, setShareFor] = useState<{ path: string; title: string } | null>(null);
  const [repostFor, setRepostFor] = useState<Post | null>(null);
  /* The ⋯ menu under a post (pin / delete), anchored to its button. */
  const [postMenu, setPostMenu] = useState<{ id: string; top: number; right: number } | null>(null);
  /* Phones: press-and-hold on a post or a comment opens its action sheet. */
  const [sheet, setSheet] = useState<null | { kind: "post"; post: Post } | { kind: "comment"; comment: Comment }>(null);
  /* Report a post or a comment: the same modal and reasons as reporting a person. */
  const [reportFor, setReportFor] = useState<ReportTarget | null>(null);
  const [pressComment] = useState(() => createLongPress<Comment>((c) => {
    if (navigator.vibrate) navigator.vibrate(8);
    setSheet({ kind: "comment", comment: c });
  }));
  const [pressPost] = useState(() => createLongPress<Post>((p) => {
    if (navigator.vibrate) navigator.vibrate(8);
    setSheet({ kind: "post", post: p });
  }));

  // Application to a private board — the message dialog.
  const [applyFor, setApplyFor] = useState<Community | null>(null);
  const [applyMessage, setApplyMessage] = useState("");
  const [applyBusy, setApplyBusy] = useState(false);

  // Comment images (one active composer at a time: root box or open reply)
  const [commentImage, setCommentImage] = useState<File | null>(null);
  const [commentImagePreview, setCommentImagePreview] = useState<string | null>(null);
  const [replyImage, setReplyImage] = useState<File | null>(null);
  const [replyGifUrl, setReplyGifUrl] = useState<string | null>(null);
  const [replyImagePreview, setReplyImagePreview] = useState<string | null>(null);

  // Community header extras
  const [modOpen, setModOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [railDebates, setRailDebates] = useState<RailDebate[]>([]);
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  /* The open community's mod team — shown to everyone in the About card. */
  const [railMods, setRailMods] = useState<Member[]>([]);
  const [membersList, setMembersList] = useState<Member[]>([]);
  // Mod panel drafts
  const [draftDescription, setDraftDescription] = useState("");
  const [draftRules, setDraftRules] = useState("");
  const [draftBookmarks, setDraftBookmarks] = useState("");
  const [openBookmarkGroup, setOpenBookmarkGroup] = useState<string | null>(null);
  const [draftPrivate, setDraftPrivate] = useState(false);
  const [draftAppPrompt, setDraftAppPrompt] = useState("");
  const [newTagName, setNewTagName] = useState("");
  const [newTagColor, setNewTagColor] = useState(TAG_COLORS[0]);

  const requireAuth = useCallback((): boolean => {
    if (!userId) { window.location.href = "/login"; return false; }
    return true;
  }, [userId]);

  /* ── loading ── */

  /* Everything after the session check runs once it answers. */
  const loadCommunities = useCallback(
    () =>
      sessionUser(supabase).then(async ({ data: auth }) => {
        const uid = auth?.user?.id ?? null;
        setUserId(uid);
        if (uid) {
          /* Everyone has a u/ board to post on; made on first sight, idempotent. */
          await supabase.rpc("ensure_profile_community").then(undefined, () => {});
          supabase.from("users").select("verified").eq("id", uid).maybeSingle()
            .then(({ data }) => setMeVerified(!!data?.verified));
        }
        const [commRes, tagRes, reqRes, muteRes, blockRes] = await Promise.all([
          supabase
            .from("communities")
            .select("id, name, kind, color, description, rules, is_private, application_prompt, banner_url, avatar_url, bookmarks, community_members(user_id, role, favorite)"),
          supabase.from("community_tags").select("id, community_id, name, color"),
          uid
            ? supabase.from("community_join_requests").select("community_id").eq("user_id", uid)
            : Promise.resolve({ data: [] as { community_id: string }[] }),
          uid
            ? supabase.from("community_mutes").select("community_id").eq("user_id", uid)
            : Promise.resolve({ data: [] as { community_id: string }[] }),
          uid
            ? supabase.from("community_blocks").select("community_id").eq("user_id", uid)
            : Promise.resolve({ data: [] as { community_id: string }[] }),
        ]);
        setMyMutes(new Set(((muteRes.data ?? []) as { community_id: string }[]).map((m) => m.community_id)));
        const blockedIds = new Set(((blockRes.data ?? []) as { community_id: string }[]).map((b) => b.community_id));
        setMyBlocks(blockedIds);
        const myRequests = new Set(
          ((reqRes.data ?? []) as { community_id: string }[]).map((r) => r.community_id)
        );
        setCommunitiesLoaded(true);
        setCommunities(
          (commRes.data ?? []).map((c) => {
            const members = (c.community_members ?? []) as { user_id: string; role: string; favorite?: boolean }[];
            const mine = members.find((m) => m.user_id === uid);
            return {
              id: c.id,
              name: c.name,
              kind: c.kind,
              color: c.color ?? "#4a9eff",
              description: c.description ?? null,
              rules: c.rules ?? null,
              is_private: !!c.is_private,
              application_prompt: c.application_prompt ?? null,
              banner_url: c.banner_url ?? null,
              avatar_url: c.avatar_url ?? null,
              members: members.length,
              joined: !!mine,
              favorite: !!mine?.favorite,
              bookmarks: safeBookmarks(c.bookmarks),
              my_role: mine?.role ?? null,
              requested: myRequests.has(c.id),
              blocked: blockedIds.has(c.id),
            };
          })
        );
        const byCommunity: Record<string, Tag[]> = {};
        for (const t of (tagRes.data ?? []) as Tag[]) {
          (byCommunity[t.community_id] ??= []).push(t);
        }
        setTagsByCommunity(byCommunity);

        /* Rail: scheduled/live debates across the communities you joined —
           hosted by the community, so they're labeled with its name. */
        const joinedMeta = new Map(
          (commRes.data ?? [])
            .filter((c) => ((c.community_members ?? []) as { user_id: string }[]).some((m) => m.user_id === uid))
            .map((c) => [c.id as string, { name: c.name as string, color: (c.color as string) ?? "#4a9eff" }])
        );
        if (joinedMeta.size === 0) {
          setRailDebates([]);
        } else {
          const { data: rooms } = await supabase
            .from("debate_rooms")
            .select("id, motion, status, scheduled_start, community_id")
            .in("community_id", [...joinedMeta.keys()])
            .in("status", ["created", "scheduled", "live"])
            .order("scheduled_start", { ascending: true })
            .limit(8);
          setRailDebates(
            ((rooms ?? []) as (CommunityDebate & { community_id: string })[])
              .map((r) => ({
                ...r,
                community_name: joinedMeta.get(r.community_id)?.name ?? "Community",
                community_color: joinedMeta.get(r.community_id)?.color ?? "#4a9eff",
              }))
              // Live rooms first, then soonest scheduled.
              .sort((a, b) =>
                (b.status === "live" ? 1 : 0) - (a.status === "live" ? 1 : 0)
                || (a.scheduled_start ?? "9999").localeCompare(b.scheduled_start ?? "9999"))
          );
        }
      }),
    [supabase]
  );

  /* The posts/comments RPCs don't return avatars; fetch them per author id
     once and cache — profile photos then appear next to every author name. */
  const [avatars, setAvatars] = useState<Record<string, string | null>>({});
  const requestedAvatars = useRef<Set<string>>(new Set());
  const fetchAvatars = useCallback(async (ids: (string | null)[]) => {
    const missing = [...new Set(ids.filter((id): id is string => !!id))]
      .filter((id) => !requestedAvatars.current.has(id));
    if (!missing.length) return;
    missing.forEach((id) => requestedAvatars.current.add(id));
    const { data } = await supabase.from("users").select("id, avatar_url").in("id", missing);
    if (data) {
      setAvatars((m) => {
        const next = { ...m };
        for (const u of data as { id: string; avatar_url: string | null }[]) next[u.id] = u.avatar_url;
        return next;
      });
    }
  }, [supabase]);

  /* Guards against out-of-order responses: only the latest feed request
     and the currently-open post may write their results into state. */
  const feedKeyRef = useRef("");
  const openPostIdRef = useRef<string | null>(null);

  /* Root comments the viewer appended locally (their own new top-level
     comments) that the server hasn't paged past yet — excluded from the
     p_offset count so posting between pages doesn't skip a thread. */
  const localRootIdsRef = useRef<Set<string>>(new Set());

  /* The viewer's own username/display name, fetched once — used to
     append their freshly posted comment without a full refetch. */
  const myIdentityRef = useRef<{ username: string; display_name: string | null } | null>(null);
  const getMyIdentity = useCallback(async () => {
    if (myIdentityRef.current || !userId) return myIdentityRef.current;
    const { data } = await supabase
      .from("users").select("username, display_name").eq("id", userId).single();
    if (data) myIdentityRef.current = data as { username: string; display_name: string | null };
    return myIdentityRef.current;
  }, [supabase, userId]);

  const FEED_PAGE = 50;
  const COMMENT_PAGE = 60;

  /* Loading is read off which board's posts are on screen (postsFor). */
  const loadPosts = useCallback(() => {
    const key = `${selected}|${sort}`;
    feedKeyRef.current = key;
    return supabase.rpc("get_community_posts", {
      p_community: selected === "all" ? null : selected,
      p_sort: sort,
      p_limit: FEED_PAGE,
    }).then(({ data, error: err }) => {
      if (feedKeyRef.current !== key) return; // a newer request superseded this one
      setPostsFor(key);
      if (err) { setError(err.message); return; }
      setError(null);
      const rows = (data ?? []) as Post[];
      setPosts(rows);
      setHasMore(rows.length === FEED_PAGE);
      fetchAvatars(rows.map((p) => p.author_id));
    });
  }, [supabase, selected, sort, fetchAvatars]);

  /* Next page, appended. Offset-based — fine at this scale; duplicate
     guard covers posts that shifted between fetches. */
  const loadMorePosts = useCallback(async () => {
    const key = `${selected}|${sort}`;
    setLoadingMore(true);
    const { data, error: err } = await supabase.rpc("get_community_posts", {
      p_community: selected === "all" ? null : selected,
      p_sort: sort,
      p_limit: FEED_PAGE,
      p_offset: posts.length,
    });
    setLoadingMore(false);
    if (feedKeyRef.current !== key) return;
    if (err) { setError(err.message); return; }
    const rows = (data ?? []) as Post[];
    setPosts((prev) => {
      const seen = new Set(prev.map((p) => p.id));
      return [...prev, ...rows.filter((r) => !seen.has(r.id))];
    });
    setHasMore(rows.length === FEED_PAGE);
    fetchAvatars(rows.map((p) => p.author_id));
  }, [supabase, selected, sort, posts.length, fetchAvatars]);

  /* First page: 60 top-level threads, every descendant riding along.
     Has-more = a full page of roots came back (see 20260844). */
  const loadComments = useCallback(async (postId: string) => {
    const { data } = await supabase.rpc("get_post_comments", {
      p_post: postId, p_limit: COMMENT_PAGE, p_offset: 0,
    });
    if (openPostIdRef.current !== postId) return; // user moved on
    const rows = (data ?? []) as Comment[];
    localRootIdsRef.current = new Set();
    setCommentsLoading(false);
    setComments(rows);
    setHasMoreComments(rows.filter((c) => !c.parent_id).length === COMMENT_PAGE);
    fetchAvatars(rows.map((c) => c.author_id));
  }, [supabase, fetchAvatars]);

  /* Next page of threads, appended. p_offset counts server-paged roots
     only (the viewer's own locally-appended roots are excluded so their
     insertion doesn't skip a thread); dedupe by id absorbs rows that
     shifted between fetches. */
  const loadMoreComments = useCallback(async () => {
    const postId = openPostIdRef.current;
    if (!postId || loadingMoreComments) return;
    const offset = comments
      .filter((c) => !c.parent_id && !localRootIdsRef.current.has(c.id)).length;
    setLoadingMoreComments(true);
    const { data } = await supabase.rpc("get_post_comments", {
      p_post: postId, p_limit: COMMENT_PAGE, p_offset: offset,
    });
    setLoadingMoreComments(false);
    if (openPostIdRef.current !== postId) return; // user moved on
    const rows = (data ?? []) as Comment[];
    // A locally-appended root coming back means the server paged past it.
    for (const r of rows) localRootIdsRef.current.delete(r.id);
    setComments((prev) => {
      const seen = new Set(prev.map((c) => c.id));
      return [...prev, ...rows.filter((r) => !seen.has(r.id))];
    });
    setHasMoreComments(rows.filter((c) => !c.parent_id).length === COMMENT_PAGE);
    fetchAvatars(rows.map((c) => c.author_id));
  }, [supabase, comments, loadingMoreComments, fetchAvatars]);

  /* Resolve a deep-linked comment once the thread is in. Pages through
     the server roots until it's found or the thread is exhausted. The
     state it settles is set just after this pass (queueMicrotask, as the
     route reader below does). */
  const deepLinkTriesRef = useRef(0);
  useEffect(() => {
    if (!openPost || !pendingCommentId) return;
    if (comments.length === 0 && !hasMoreComments) return; // still loading first page
    const hit = comments.find((c) => c.id === pendingCommentId);
    if (hit) {
      deepLinkTriesRef.current = 0;
      /* Expand any collapsed ancestor so the target is actually visible. */
      const byId = new Map(comments.map((c) => [c.id, c]));
      const ancestors: string[] = [];
      let cur = hit.parent_id ? byId.get(hit.parent_id) : undefined;
      while (cur) { ancestors.push(cur.id); cur = cur.parent_id ? byId.get(cur.parent_id) : undefined; }
      queueMicrotask(() => {
        setPendingCommentId(null);
        if (ancestors.length) setCollapsed((prev) => {
          const next = new Set(prev); ancestors.forEach((a) => next.delete(a)); return next;
        });
        setFlashCommentId(hit.id);
      });
      /* The panel scrolls itself to the top when a post opens; land the
         scroll after that settles, then once more for late layout
         (images, avatar fetches). */
      const go = () => document.getElementById(`comment-${hit.id}`)?.scrollIntoView({ block: "center" });
      setTimeout(go, 120);
      setTimeout(go, 700);
      setTimeout(() => setFlashCommentId((id) => (id === hit.id ? null : id)), 2800);
      return;
    }
    if (hasMoreComments && !loadingMoreComments && deepLinkTriesRef.current < 20) {
      deepLinkTriesRef.current += 1;
      queueMicrotask(loadMoreComments);
    } else if (!hasMoreComments) {
      queueMicrotask(() => setPendingCommentId(null));
      deepLinkTriesRef.current = 0;
    }
  }, [openPost, pendingCommentId, comments, hasMoreComments, loadingMoreComments, loadMoreComments]);

  /* Opening/closing a post resets every per-post composer state —
     comments from the previous post, drafts, and pending image
     attachments must never bleed into the next context. */
  const clearCommentImages = useCallback(() => {
    setCommentImage(null);
    setCommentImagePreview((prev) => { if (prev) URL.revokeObjectURL(prev); return null; });
    setReplyImage(null);
    setReplyImagePreview((prev) => { if (prev) URL.revokeObjectURL(prev); return null; });
  }, []);

  /* Bookmark a community: pins it to the top of the list. Members only
     (the RPC enforces it); optimistic flip, reverted on error. */
  const toggleFavorite = useCallback(async (c: Community) => {
    if (!requireAuth() || !c.joined) return;
    const next = !c.favorite;
    setCommunities((cs) => cs.map((x) => (x.id === c.id ? { ...x, favorite: next } : x)));
    const { error } = await supabase.rpc("set_community_favorite", { p_community: c.id, p_favorite: next });
    if (error) setCommunities((cs) => cs.map((x) => (x.id === c.id ? { ...x, favorite: !next } : x)));
  }, [supabase, requireAuth]);

  /* Where "Back" returns to: the board a post was opened from, else All. */
  const backTargetRef = useRef<string>("all");

  const openPostDetail = useCallback((p: Post) => {
    openPostIdRef.current = p.id;
    backTargetRef.current = selected;
    setOpenPost(p);
    setComments([]);
    setCommentsLoading(true);
    setHasMoreComments(false);
    setLoadingMoreComments(false);
    localRootIdsRef.current = new Set();
    setCommentText("");
    setReplyTo(null);
    setReplyText("");
    clearCommentImages();
    loadComments(p.id);
  }, [loadComments, clearCommentImages, selected]);

  /* A post reached by its address (from the feed, a profile, a
     notification, a shared link) opens inside its own board: the board
     selected in the rail with its About card, and Back going up to it,
     a thread in its community rather than a page on its own. */
  const showInBoard = useCallback((p: Post) => {
    backTargetRef.current = p.community_id;
    setSelected(p.community_id);
  }, []);

  const closePostDetail = useCallback(() => {
    openPostIdRef.current = null;
    setOpenPost(null);
    setComments([]);
    setCommentsLoading(false);
    setHasMoreComments(false);
    setLoadingMoreComments(false);
    localRootIdsRef.current = new Set();
    setReplyTo(null);
    clearCommentImages();
  }, [clearCommentImages]);

  /* Community header extras: the mod team (public, for the About card),
     plus join requests and the member list for mods/owners. */
  const loadCommunityExtras = useCallback(
    (communityId: string, isMod: boolean, isOwner: boolean) =>
      supabase
        .from("community_members")
        .select("user_id, role, user:users!user_id(username, display_name, avatar_url)")
        .eq("community_id", communityId)
        .in("role", ["owner", "moderator"])
        .then(async ({ data: modRows }) => {
          setRailMods(
            ((modRows ?? []) as unknown as Member[])
              .sort((a, b) => (a.role === "owner" ? -1 : 0) - (b.role === "owner" ? -1 : 0))
          );
          if (isMod) {
            const { data: reqs } = await supabase
              .from("community_join_requests")
              .select("user_id, created_at, message, user:users!user_id(username, display_name, avatar_url)")
              .eq("community_id", communityId);
            setJoinRequests((reqs ?? []) as unknown as JoinRequest[]);
          } else {
            setJoinRequests([]);
          }
          // Every mod sees the member list; promoting/demoting stays owner-only
          // (set_community_role enforces that server-side regardless).
          if (isMod) {
            const { data: mems } = await supabase
              .from("community_members")
              .select("user_id, role, user:users!user_id(username, display_name, avatar_url)")
              .eq("community_id", communityId);
            setMembersList((mems ?? []) as unknown as Member[]);
          } else {
            setMembersList([]);
          }
        }),
    [supabase]
  );

  useEffect(() => { if (open) loadCommunities(); }, [open, loadCommunities]);
  useEffect(() => { if (open) loadPosts(); }, [open, loadPosts]);

  const selectedCommunity = useMemo(
    () => communities.find((c) => c.id === selected) ?? null,
    [communities, selected]
  );

  /* Switching boards closes the composer and drops the picked tag —
     a tag from community A must never ride along into community B
     (the validate_post_tag trigger would reject the insert). The
     About card's description also re-collapses. */
  const [aboutExpanded, setAboutExpanded] = useState(false);
  const [rulesExpanded, setRulesExpanded] = useState(false);
  const [boardShown, setBoardShown] = useState(selected);
  if (selected !== boardShown) {
    setBoardShown(selected);
    setComposing(false);
    setNewTagId("");
    setAboutExpanded(false);
    setRulesExpanded(false);
  }

  /* The mod sheet closes on a switch and its drafts follow the board shown
     (and the viewer's role in it) — settled during render; the header
     extras load after. */
  const extrasKey = `${open}|${selectedCommunity?.id ?? ""}|${selectedCommunity?.my_role ?? ""}`;
  const [extrasFor, setExtrasFor] = useState<string | null>(null);
  if (extrasKey !== extrasFor) {
    setExtrasFor(extrasKey);
    setModOpen(false);
    if (open && selectedCommunity) {
      setDraftDescription(selectedCommunity.description ?? "");
      setDraftRules(selectedCommunity.rules ?? "");
      setDraftBookmarks(formatBookmarks(selectedCommunity.bookmarks));
      setDraftPrivate(selectedCommunity.is_private);
      setDraftAppPrompt(selectedCommunity.application_prompt ?? "");
    }
  }
  useEffect(() => {
    if (!open || !selectedCommunity) return;
    const isMod = selectedCommunity.my_role === "owner" || selectedCommunity.my_role === "moderator";
    loadCommunityExtras(selectedCommunity.id, isMod, selectedCommunity.my_role === "owner");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selectedCommunity?.id, selectedCommunity?.my_role]);

  /* The aggregate "All" feed drops posts from communities you've blocked;
     a single board's own view (selected !== "all") is shown in full so you
     can reach it to unblock. */
  const visiblePosts = useMemo(
    () => (selected === "all" ? posts.filter((p) => !myBlocks.has(p.community_id)) : posts),
    [posts, myBlocks, selected]
  );

  /* Deep link from the discovery search / share links / the bell: open a
     specific post. The event arrives right after the Communities nav click,
     so `open` may still be flipping — stash the id and resolve once posts
     are in. */
  /* Arriving on a post's address, it's pending from the first render (the
     server's too), so the page never starts as the Communities list. */
  const [pendingPostId, setPendingPostId] = useState<string | null>(() => postIdIn(pathname));
  /* The feed's post menu (lib/pendingPostAction): once that post is
     showing and the session has answered (a deep-linked post can arrive
     first), its editor comes up — for its author only. */
  useEffect(() => {
    if (!openPost || !userId) return;
    const action = takePendingPostAction(openPost.id);
    if (action !== "edit" || openPost.author_id !== userId) return;
    const p = openPost;
    queueMicrotask(() => { setEditing(draftFor(p)); resetEditVideo(videoLinkIn(p.body)); });
  }, [openPost, userId, resetEditVideo]);
  const [pendingSlug, setPendingSlug] = useState<string | null>(null);
  const resolvingPostRef = useRef(false);
  /* The post being fetched by its id, for the placeholder while it comes. */
  const [resolvingPost, setResolvingPost] = useState(false);
  const [routeTick, setRouteTick] = useState(0);
  /* /?post=<id>&comment=<cid>: once the post is open, find the comment
     (paging deeper if it isn't in the first 60 threads), expand its
     ancestors, scroll to it and flash it. */
  /* Latest loadCommunities for the mount-once listeners below. */
  const loadCommunitiesRef = useRef<(() => Promise<unknown>) | null>(null);
  useEffect(() => { loadCommunitiesRef.current = loadCommunities; }, [loadCommunities]);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent).detail?.postId;
      const cid = (e as CustomEvent).detail?.commentId;
      if (typeof id === "string" && id) {
        setSelected("all");
        setOpenPost(null);
        setPendingPostId(id);
        setPendingCommentId(typeof cid === "string" && cid ? cid : null);
      }
    };
    /* Community names elsewhere in the app (room cards, feed rows) route
       here: open that community's home page. */
    const onOpenCommunity = (e: Event) => {
      const detail = (e as CustomEvent).detail as { communityId?: string; refresh?: boolean } | undefined;
      const id = detail?.communityId;
      if (typeof id === "string" && id) {
        setOpenPost(null);
        setPendingPostId(null);
        setSelected(id);
        /* A board created elsewhere (the site-wide modal) isn't in our
           list yet — refetch so it can render. */
        if (detail?.refresh) void loadCommunitiesRef.current?.();
      }
    };
    document.addEventListener("agora:open-post", onOpen);
    document.addEventListener("agora:open-community", onOpenCommunity);
    return () => {
      document.removeEventListener("agora:open-post", onOpen);
      document.removeEventListener("agora:open-community", onOpenCommunity);
    };
  }, []);
  /* A board slug from the address resolves once the list is in — settled
     during render, before the address-bar sync below sees it. */
  if (pendingSlug && communitiesLoaded) {
    const hit = findCommunityBySlug(pendingSlug, communities);
    setPendingSlug(null);
    setSelected(hit ? hit.id : "all");
  }

  /* Keep the address bar on the board/post being shown. Pushes only when
     the desired path changes and differs from the bar, so popstate-driven
     state (page.tsx re-parses the URL and dispatches agora:route) never
     adds duplicate entries. Skipped while a route is still resolving. */
  const lastPushedRef = useRef<string | null>(null);
  const routeReadRef = useRef(false); // the address has been read once (below)
  useEffect(() => {
    if (!open) { lastPushedRef.current = null; return; }
    if (!routeReadRef.current) return; // the address is read first (below)
    if (pendingSlug || pendingPostId || resolvingPostRef.current) return;
    const board = selected === "all" ? null : communities.find((c) => c.id === selected) ?? null;
    const desired = openPost
      ? pathFor.post(openPost.id)
      : pathFor.community(board ? communitySlug(board, communities) : null);
    setSectionTitle(openPost
      ? `${openPost.title} · AgoraSphere`
      : board ? `${board.name} · AgoraSphere` : "Communities · AgoraSphere");
    const first = lastPushedRef.current === null;
    if (first) lastPushedRef.current = window.location.pathname;
    if (lastPushedRef.current === desired) return;
    lastPushedRef.current = desired;
    if (window.location.pathname === desired) return;
    /* Landing on /communities/<uuid> (or a stale slug): canonicalise in
       place rather than stacking a second entry. */
    if (first && /^\/(communities|posts)\//.test(window.location.pathname)) {
      window.history.replaceState(null, "", desired + window.location.hash);
    } else {
      window.history.pushState(null, "", desired);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selected, openPost, communities, pendingSlug, pendingPostId, routeTick]);
  useEffect(() => () => releaseSectionTitle(), []);

  /* The address is the route: /communities, /communities/<slug> and
     /posts/<id>[#comment-<id>] (also ?comment=). Read on arrival and
     whenever the router moves it — Back, a link elsewhere; a path this
     page pushed itself is already showing. The slug resolves against
     the loaded list above; posts reuse the pending-post flow. */
  useEffect(() => {
    if (!open || !pathname) return;
    if (routeReadRef.current && pathname === lastPushedRef.current) return;
    const seg = pathname.replace(/\/+$/, "").split("/").filter(Boolean).map((x) => {
      try { return decodeURIComponent(x); } catch { return x; }
    });
    /* "Read" is marked with the state it sets, not before: in development
       React runs these effects twice on arrival, and the sync above,
       seeing the address read but no post pending yet, rewrote
       /posts/<id> to /communities — an extra entry Back stopped on. */
    queueMicrotask(() => {
      routeReadRef.current = true;
      if (seg[0] === "posts" && seg[1]) {
        let comment: string | null = /^#comment-(.+)$/.exec(window.location.hash)?.[1] ?? null;
        if (!comment) { try { comment = new URLSearchParams(window.location.search).get("comment"); } catch {} }
        setPendingSlug(null);
        setOpenPost(null);
        setPendingPostId(seg[1]);
        setPendingCommentId(comment);
      } else if (seg[0] === "communities") {
        setPendingPostId(null);
        setPendingCommentId(null);
        setOpenPost(null);
        if (seg[1]) setPendingSlug(seg[1]);
        else { setPendingSlug(null); setSelected("all"); }
      }
      setRouteTick((t) => t + 1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pathname]);
  /* A deep-linked post opens straight away when it's already in hand:
     handed over by the card that was clicked (lib/postHandoff), or in the
     list already loaded. It's then refreshed from the server behind
     (real score, my vote, counts). Otherwise it's fetched by its id, the
     post's placeholder showing meanwhile; the board's list is never
     waited on. Its state is settled just after this pass, as the route
     reader above does. */
  useEffect(() => {
    if (!open || !pendingPostId) return;
    const id = pendingPostId;
    const known = handedPost<Post>(id) ?? posts.find((p) => p.id === id) ?? null;
    queueMicrotask(() => setPendingPostId(null));
    if (known) {
      queueMicrotask(() => {
        openPostDetail(known);
        showInBoard(known);
      });
      fetchAvatars([known.author_id]);
    } else {
      resolvingPostRef.current = true;
      queueMicrotask(() => setResolvingPost(true));
    }
    (async () => {
      const { data } = await supabase.rpc("get_community_post", { p_post: id });
      const row = (data as Post[] | null)?.[0];
      if (known) {
        if (row) setOpenPost((cur) => (cur && cur.id === row.id ? { ...cur, ...row } : cur));
        return;
      }
      resolvingPostRef.current = false;
      setResolvingPost(false);
      if (!row) { setRouteTick((t) => t + 1); return; } // re-sync the URL to the board
      fetchAvatars([row.author_id]);
      openPostDetail(row);
      showInBoard(row);
    })();
  }, [open, pendingPostId, posts, openPostDetail, showInBoard, fetchAvatars, supabase]);
  /* A post is on its way: its placeholder stands in, not the list. */
  const awaitingPost = !openPost && (!!pendingPostId || resolvingPost);
  /* The sidebar lights Communities for a community's thread, nothing for
     a personal post (SiteChrome listens). */
  const openPostKind = openPost ? (openPost.community_name.startsWith("@") ? "profile" : "community") : null;
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("agora:post-kind", { detail: openPostKind }));
  }, [openPostKind]);
  useEffect(() => () => { window.dispatchEvent(new CustomEvent("agora:post-kind", { detail: null })); }, []);

  /* The repost window, when up, is its own Escape layer above this one. */
  useEscapeClose(open, () => (openPost ? closePostDetail() : close()));

  /* ── actions ── */

  const vote = useCallback(async (post: Post, value: number) => {
    if (!requireAuth()) return;
    const prev = { score: post.score, my_vote: post.my_vote };
    const delta = value - (post.my_vote ?? 0);
    const apply = (p: Post): Post =>
      p.id === post.id ? { ...p, score: p.score + delta, my_vote: value === 0 ? null : value } : p;
    setPosts((ps) => ps.map(apply));
    setOpenPost((p) => (p && p.id === post.id ? apply(p) : p));
    const { error: err } = await supabase.rpc("vote_post", { p_post: post.id, p_value: value });
    if (err) {
      const rollback = (p: Post): Post =>
        p.id === post.id ? { ...p, score: prev.score, my_vote: prev.my_vote } : p;
      setPosts((ps) => ps.map(rollback));
      setOpenPost((p) => (p && p.id === post.id ? rollback(p) : p));
      setError(err.message.includes("suspended") ? "Your account is suspended." : "Vote failed — try again.");
    }
  }, [supabase, requireAuth]);

  useReelVotes(useCallback((v) => {
    const apply = (p: Post): Post => (p.id === v.id ? { ...p, score: v.score, my_vote: v.my_vote } : p);
    setPosts((ps) => ps.map(apply));
    setOpenPost((p) => (p ? apply(p) : p));
  }, []));

  const voteComment = useCallback(async (comment: Comment, value: number) => {
    if (!requireAuth()) return;
    const prev = { score: comment.score, my_vote: comment.my_vote };
    const delta = value - (comment.my_vote ?? 0);
    setComments((cs) => cs.map((c) =>
      c.id === comment.id ? { ...c, score: c.score + delta, my_vote: value === 0 ? null : value } : c));
    const { error: err } = await supabase.rpc("vote_comment", { p_comment: comment.id, p_value: value });
    if (err) {
      setComments((cs) => cs.map((c) =>
        c.id === comment.id ? { ...c, score: prev.score, my_vote: prev.my_vote } : c));
      setError(err.message.includes("suspended") ? "Your account is suspended." : "Vote failed — try again.");
    }
  }, [supabase, requireAuth]);

  const pickImage = useCallback((file: File | null) => {
    setNewImage(file);
    if (file) setNewGifUrl(null); // one attachment at a time
    setNewImagePreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return file ? URL.createObjectURL(file) : null;
    });
  }, []);

  const pickCommentImage = useCallback((file: File | null) => {
    setCommentImage(file);
    setCommentImagePreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return file ? URL.createObjectURL(file) : null;
    });
  }, []);

  const pickReplyImage = useCallback((file: File | null) => {
    setReplyImage(file);
    setReplyImagePreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return file ? URL.createObjectURL(file) : null;
    });
  }, []);

  const submitPost = useCallback(async () => {
    if (!requireAuth()) return;
    const communityId = selected !== "all" ? selected : composeCommunity;
    const title = newTitle.trim();
    if (!communityId || !title) return;
    const most = BODY_MAX - (hasNewVideo ? LINK_ROOM : 0);
    if (newBody.length > most) { setError(`Post body is too long (${newBody.length.toLocaleString()} / ${most.toLocaleString()} characters).`); return; }
    { const issue = cleanTextError(title, NAME_MIN) ?? cleanTextError(newBody, BODY_MIN); if (issue) { setError(issue); return; } }
    setBusy(true);
    let imageUrl: string | null = null;
    if (newImage && userId) {
      try {
        imageUrl = await uploadPostImage(newImage);
      } catch (e) {
        setBusy(false);
        setError(e instanceof Error ? e.message : "Image upload failed.");
        return;
      }
    }
    let videoAt: string | null = null;
    try {
      setError(null);
      videoAt = await sendNewVideo();
    } catch (e) {
      setBusy(false);
      if (!(e instanceof VideoStopped)) setError((e as Error).message);
      return;
    }
    const { data: inserted, error: err } = await supabase.from("community_posts").insert({
      community_id: communityId,
      author_id: userId,
      title,
      body: [newBody.trim(), videoAt].filter(Boolean).join("\n\n") || null,
      tag_id: newTagId || null,
      image_url: imageUrl ?? newGifUrl,
    }).select("id").single();
    if (err) {
      setBusy(false);
      setError(err.message.includes("rate_limited")
        ? "You're posting too quickly — try again in a few minutes."
        : err.message.includes("profile_board")
          ? "Only the profile's owner can post there."
          : err.message);
      return;
    }
    if (newTopic.on && inserted) {
      /* The post is up; the topic is a second step that can be refused
         (unverified, bad question). Clear the draft so a retry can't
         post twice, and say what happened. */
      try {
        await attachPostTopic(supabase, (inserted as { id: string }).id, newTopic, title);
      } catch (e) {
        setBusy(false);
        setNewTitle(""); setNewBody(""); setNewTagId(""); setNewGifUrl(null); pickImage(null); resetNewVideo();
        setNewTopic(EMPTY_TOPIC);
        setError(`Posted, but the conversation wasn't attached: ${e instanceof Error ? e.message : "try again"}`);
        loadPosts();
        return;
      }
    }
    setBusy(false);
    setNewTopic(EMPTY_TOPIC);
    setComposing(false);
    try { window.localStorage.setItem("agora:lastPostCommunity", composeCommunity); } catch {}
    setNewTitle(""); setNewBody(""); setNewTagId("");
    setNewGifUrl(null);
    pickImage(null);
    resetNewVideo();
    loadPosts();
  }, [supabase, requireAuth, selected, composeCommunity, newTitle, newBody, newTagId, newImage, newGifUrl, hasNewVideo, sendNewVideo, resetNewVideo, newTopic, userId, loadPosts, pickImage]);

  const submitComment = useCallback(async (parentId: string | null, body: string, image: File | null, gif: string | null = null) => {
    if (busy || !openPost || !requireAuth()) return; // busy: Enter can auto-repeat
    const text = body.trim();
    if (!text) return;
    if (text.length > BODY_MAX) { setError(`Comment is too long (${text.length.toLocaleString()} / ${BODY_MAX.toLocaleString()} characters).`); return; }
    { const issue = cleanTextError(text, BODY_MIN); if (issue) { setError(issue); return; } }
    setBusy(true);
    let imageUrl: string | null = null;
    if (image && userId) {
      try {
        imageUrl = await uploadPostImage(image);
      } catch (e) {
        setBusy(false);
        setError(e instanceof Error ? e.message : "Image upload failed.");
        return;
      }
    }
    const { data: inserted, error: err } = await supabase.from("community_comments").insert({
      post_id: openPost.id,
      parent_id: parentId,
      author_id: userId,
      body: text,
      image_url: imageUrl ?? gif,
    }).select("id, created_at, image_url").single();
    setBusy(false);
    if (err) {
      setError(err.message.includes("rate_limited")
        ? "Slow down — you're commenting too quickly."
        : err.message);
      return;
    }
    setCommentText(""); setReplyTo(null); setReplyText("");
    setCommentGifUrl(null); setReplyGifUrl(null);
    pickCommentImage(null); pickReplyImage(null);
    /* Append the new comment locally instead of refetching — a refetch
       would reset the section to page 1, and a new top-level comment
       sorts last server-side so page 1 might not even contain it. */
    const me = await getMyIdentity();
    if (inserted && me) {
      const mine: Comment = {
        id: inserted.id,
        post_id: openPost.id,
        parent_id: parentId,
        author_id: userId,
        author_username: me.username,
        author_display_name: me.display_name,
        body: text,
        created_at: inserted.created_at,
        score: 0,
        my_vote: null,
        author_role: (() => {
          const board = communities.find((x) => x.id === openPost.community_id);
          return board && board.kind !== "profile" ? board.my_role ?? null : null;
        })(),
        image_url: inserted.image_url,
        pinned_at: null,
      };
      if (openPostIdRef.current === openPost.id) {
        if (!parentId) localRootIdsRef.current.add(mine.id);
        setComments((cs) => (cs.some((c) => c.id === mine.id) ? cs : [...cs, mine]));
        if (userId) fetchAvatars([userId]);
      }
    } else {
      // Couldn't read the row back — fall back to the full refetch.
      loadComments(openPost.id);
    }
    const bump = (p: Post): Post =>
      p.id === openPost.id ? { ...p, comment_count: p.comment_count + 1 } : p;
    setPosts((ps) => ps.map(bump));
    setOpenPost((p) => (p ? bump(p) : p));
    return true;
  }, [busy, supabase, requireAuth, openPost, userId, communities, getMyIdentity, fetchAvatars, loadComments, pickCommentImage, pickReplyImage]);

  /* Mods can delete anything in their board (RLS-backed). */
  const canModerate = useCallback((communityId: string): boolean => {
    const c = communities.find((x) => x.id === communityId);
    return c?.my_role === "owner" || c?.my_role === "moderator";
  }, [communities]);

  const deletePost = useCallback(async (post: Post) => {
    if (!confirm("Delete this post? Its comments go with it.")) return;
    const { error: err } = await supabase.from("community_posts").delete().eq("id", post.id);
    if (!err) {
      closePostDetail();
      setPosts((ps) => ps.filter((p) => p.id !== post.id));
    }
  }, [supabase, closePostDetail]);

  const deleteComment = useCallback(async (comment: Comment) => {
    if (!openPost) return;
    if (!confirm("Delete this comment? Replies to it go with it.")) return;
    const { error: err } = await supabase.from("community_comments").delete().eq("id", comment.id);
    if (!err) loadComments(openPost.id);
  }, [supabase, openPost, loadComments]);

  /* Anyone but its author can report a post or a comment (signed out: to the login page first). */
  const canReport = (authorId: string | null) => !!authorId && authorId !== userId;
  const reportPost = (p: Post) => {
    if (!p.author_id || !requireAuth()) return;
    setReportFor({
      userId: p.author_id, username: p.author_username, context: "post", postId: p.id,
      messagePreview: reportPreview([p.title, p.body].filter(Boolean).join(" — ")),
    });
  };
  const reportComment = (c: Comment) => {
    if (!c.author_id || !requireAuth()) return;
    setReportFor({
      userId: c.author_id, username: c.author_username, context: "comment", postId: c.post_id, commentId: c.id,
      messagePreview: reportPreview(c.body),
    });
  };

  /* Join / request / leave. Private boards go through join requests. */
  const toggleJoin = useCallback(async (c: Community) => {
    if (!requireAuth()) return;
    if (c.joined) {
      if (c.my_role === "owner") {
        setError("Owners can't leave their own community.");
        return;
      }
      await supabase.from("community_members").delete()
        .eq("community_id", c.id).eq("user_id", userId!);
    } else if (c.is_private) {
      if (c.requested) {
        await supabase.from("community_join_requests").delete()
          .eq("community_id", c.id).eq("user_id", userId!);
      } else {
        /* Application flow: the dialog collects an optional message and
           submits request_to_join itself. */
        setApplyFor(c);
        setApplyMessage("");
        return;
      }
    } else {
      await supabase.from("community_members").insert({ community_id: c.id, user_id: userId });
    }
    loadCommunities();
  }, [supabase, requireAuth, userId, loadCommunities]);

  /* Copy link (the ⋯ menus): a deep link that reopens this post or
     comment. Share opens the share window instead (shareFor). */
  const shareComment = useCallback(async (c: Comment) => {
    const url = `${window.location.origin}${pathFor.post(c.post_id, c.id)}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      setError("Couldn't copy the link — copy it from the address bar instead.");
    }
  }, []);

  const sharePost = useCallback(async (post: Post) => {
    const url = `${window.location.origin}${pathFor.post(post.id)}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      setError("Couldn't copy the link — copy it from the address bar instead.");
    }
  }, []);


  /* ── mod actions ── */

  const saveSettings = useCallback(async () => {
    if (!selectedCommunity) return;
    setBusy(true);
    const { error: err } = await supabase.rpc("update_community_settings", {
      p_community: selectedCommunity.id,
      p_description: draftDescription.trim() || "",
      p_rules: draftRules.trim() || "",
      p_is_private: selectedCommunity.my_role === "owner" ? draftPrivate : null,
      p_application_prompt: draftAppPrompt.trim() || "",
    });
    if (!err) {
      const { error: bmErr } = await supabase.rpc("set_community_bookmarks", {
        p_community: selectedCommunity.id,
        p_bookmarks: parseBookmarks(draftBookmarks),
      });
      if (bmErr) { setBusy(false); setError(bmErr.message); return; }
    }
    setBusy(false);
    if (err) { setError(err.message); return; }
    loadCommunities();
  }, [supabase, selectedCommunity, draftDescription, draftRules, draftBookmarks, draftPrivate, draftAppPrompt, loadCommunities]);

  /* Branding: banner (wide) and avatar (square-cropped) upload to the
     post-images bucket, then the guarded settings RPC stores the URL.
     Passing '' clears a slot back to the color/letter fallback. */
  const [brandingBusy, setBrandingBusy] = useState<"banner" | "avatar" | null>(null);
  const setBranding = useCallback(async (kind: "banner" | "avatar", file: File | null) => {
    if (!selectedCommunity || !userId) return;
    setBrandingBusy(kind);
    try {
      let url = "";
      if (file) {
        url = kind === "banner"
          ? await uploadPostImage(file)
          : await uploadSquareImage(file);
      }
      const { error: err } = await supabase.rpc("update_community_settings", {
        p_community: selectedCommunity.id,
        ...(kind === "banner" ? { p_banner_url: url } : { p_avatar_url: url }),
      });
      if (err) throw new Error(err.message);
      loadCommunities();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Image upload failed.");
    } finally {
      setBrandingBusy(null);
    }
  }, [supabase, selectedCommunity, userId, loadCommunities]);

  /* Bumps whenever a mod action lands so the bans/log panels refetch. */
  const [modRefresh, setModRefresh] = useState(0);

  /* Ban a plain member (mods; owners/mods are refused server-side). */
  const banMember = useCallback(async (m: Member) => {
    if (!selectedCommunity) return;
    const name = m.user?.display_name?.trim() || `@${m.user?.username ?? "user"}`;
    const reason = prompt(`Ban ${name} from ${selectedCommunity.name}? Optional reason:`);
    if (reason === null) return; // cancelled
    const { error: err } = await supabase.rpc("ban_community_member", {
      p_community: selectedCommunity.id,
      p_user: m.user_id,
      p_reason: reason.trim() || null,
    });
    if (err) { setError(err.message); return; }
    setMembersList((ms) => ms.filter((x) => x.user_id !== m.user_id));
    setModRefresh((k) => k + 1);
    loadCommunities();
  }, [supabase, selectedCommunity, loadCommunities]);

  /* Per-community notification mute — own-row toggle on community_mutes. */
  const toggleMute = useCallback(async (communityId: string) => {
    if (!requireAuth() || !userId) return;
    const muted = myMutes.has(communityId);
    setMyMutes((s) => {
      const next = new Set(s);
      if (muted) next.delete(communityId); else next.add(communityId);
      return next;
    });
    const { error: err } = muted
      ? await supabase.from("community_mutes").delete()
          .eq("community_id", communityId).eq("user_id", userId)
      : await supabase.from("community_mutes")
          .insert({ community_id: communityId, user_id: userId });
    if (err) {
      setMyMutes((s) => {
        const next = new Set(s);
        if (muted) next.add(communityId); else next.delete(communityId);
        return next;
      });
      setError("Couldn't update notifications — try again.");
    }
  }, [supabase, requireAuth, userId, myMutes]);

  /* Block / unblock a community. Blocking leaves the board and hides it
     from browse + feed (server-side in set_community_block); a follow-up
     loadCommunities refreshes joined/blocked flags. */
  const toggleBlock = useCallback(async (c: Community) => {
    if (!requireAuth()) return;
    const next = !c.blocked;
    if (next && c.my_role === "owner") {
      setError("You own this community — you can't block it.");
      return;
    }
    setMyBlocks((s) => {
      const n = new Set(s);
      if (next) n.add(c.id); else n.delete(c.id);
      return n;
    });
    const { error: err } = await supabase.rpc("set_community_block", { p_community: c.id, p_blocked: next });
    if (err) {
      setMyBlocks((s) => {
        const n = new Set(s);
        if (next) n.delete(c.id); else n.add(c.id);
        return n;
      });
      setError(err.message.includes("owner_cannot_block") ? "You own this community — you can't block it." : "Couldn't update — try again.");
      return;
    }
    loadCommunities();
  }, [supabase, requireAuth, loadCommunities]);

  /* Mods pin/unpin posts; pinned posts lead their board's feed. */
  const togglePostPin = useCallback(async (post: Post) => {
    const pinned = !post.pinned_at;
    const { error: err } = await supabase.rpc("set_post_pinned", {
      p_post: post.id, p_pinned: pinned,
    });
    if (err) { setError(err.message); return; }
    const stamp = pinned ? new Date().toISOString() : null;
    setOpenPost((p) => (p && p.id === post.id ? { ...p, pinned_at: stamp } : p));
    loadPosts();
  }, [supabase, loadPosts]);

  /* Site moderators feature a post on the home page's carousel, or take
     it off (set_post_featured; the guard in the database keeps it to
     them). The home page picks featured posts up on its next refresh. */
  const toggleFeatured = useCallback(async (post: Post) => {
    const on = !post.featured_at;
    const { data, error: err } = await supabase.rpc("set_post_featured", { p_post: post.id, p_featured: on });
    if (err) { setError(err.message); return; }
    const stamp = (data as string | null) ?? null;
    setOpenPost((p) => (p && p.id === post.id ? { ...p, featured_at: stamp } : p));
    setPosts((ps) => ps.map((p) => (p.id === post.id ? { ...p, featured_at: stamp } : p)));
  }, [supabase]);

  const startEdit = useCallback((post: Post) => {
    if (!requireAuth()) return;
    setEditing(draftFor(post));
    resetEditVideo(videoLinkIn(post.body));
    if (openPost?.id !== post.id) navigateTo(router, pathFor.post(post.id));
  }, [requireAuth, openPost, router, resetEditVideo]);
  /* A new picture for the post being edited; picking a GIF or removing
     the picture comes through here with null. */
  const pickEditImage = useCallback((file: File | null) => {
    setEditing((x) => {
      if (!x) return x;
      if (x.preview) URL.revokeObjectURL(x.preview);
      return { ...x, file, preview: file ? URL.createObjectURL(file) : null, imageUrl: file ? null : x.imageUrl };
    });
  }, []);
  const closeEdit = useCallback(() => {
    setEditing((x) => { if (x?.preview) URL.revokeObjectURL(x.preview); return null; });
    resetEditVideo();
    setError(null);
  }, [resetEditVideo]);
  const saveEdit = useCallback(async () => {
    if (!editing || busy) return;
    const before = openPost?.id === editing.id ? openPost : posts.find((p) => p.id === editing.id);
    if (!before) return;
    let body = editing.body.trim();
    const most = BODY_MAX - (hasEditVideo ? LINK_ROOM : 0);
    /* A repost's title and picture are its original's: only the take is yours. */
    const title = before.is_repost ? before.title : editing.title.trim();
    if (!title) { setError("A post needs a title."); return; }
    if (body.length > most) { setError(`Post is too long (${body.length.toLocaleString()} / ${most.toLocaleString()} characters).`); return; }
    { const issue = cleanTextError(title, NAME_MIN) ?? cleanTextError(body, BODY_MIN); if (issue) { setError(issue); return; } }
    setBusy(true);
    let imageUrl = editing.imageUrl;
    if (editing.file && userId) {
      try {
        imageUrl = await uploadPostImage(editing.file);
      } catch (e) {
        setBusy(false);
        setError(e instanceof Error ? e.message : "Image upload failed.");
        return;
      }
    }
    try {
      setError(null);
      body = [body, await sendEditVideo()].filter(Boolean).join("\n\n");
    } catch (e) {
      setBusy(false);
      if (!(e instanceof VideoStopped)) setError((e as Error).message);
      return;
    }
    const titleChanged = !before.is_repost && title !== before.title;
    const imageChanged = !before.is_repost && (imageUrl ?? null) !== (before.image_url ?? null);
    const tagChanged = !before.is_repost && (editing.tagId || null) !== (before.tag_id ?? null);
    /* Only what changed goes along: the database learned to take the
       title, picture and tag in 20261208_edit_post_title, and the text
       alone still saves without it. */
    const { data, error: err } = await supabase.rpc("edit_post", {
      p_post: editing.id,
      p_body: body,
      ...(titleChanged ? { p_title: title } : {}),
      ...(imageChanged ? { p_image_url: imageUrl ?? "" } : {}),
      ...(tagChanged ? { p_tag: editing.tagId || "" } : {}),
    });
    setBusy(false);
    if (err) {
      setError(err.code === "PGRST202" && (titleChanged || imageChanged || tagChanged)
        ? "Changing the title, picture or tag isn't switched on yet: only the text can be saved for now."
        : err.message);
      return;
    }
    const stamp = (data as string | null) ?? new Date().toISOString();
    const tag = (tagsByCommunity[before.community_id] ?? []).find((t) => t.id === editing.tagId);
    const patch = {
      title, body, edited_at: stamp,
      ...(imageChanged ? { image_url: imageUrl } : {}),
      ...(tagChanged ? { tag_id: tag?.id ?? null, tag_name: tag?.name ?? null, tag_color: tag?.color ?? null } : {}),
    };
    setOpenPost((p) => (p && p.id === editing.id ? { ...p, ...patch } : p));
    setPosts((ps) => ps.map((p) => (p.id === editing.id ? { ...p, ...patch } : p)));
    closeEdit();
  }, [editing, busy, supabase, openPost, posts, userId, hasEditVideo, sendEditVideo, tagsByCommunity, closeEdit]);

  /* Mods pin/unpin root comments; pinned threads float to the top. */
  const togglePin = useCallback(async (comment: Comment) => {
    const pinned = !comment.pinned_at;
    const { error: err } = await supabase.rpc("set_comment_pinned", {
      p_comment: comment.id, p_pinned: pinned,
    });
    if (err) { setError(err.message); return; }
    setComments((cs) => cs.map((c) =>
      c.id === comment.id ? { ...c, pinned_at: pinned ? new Date().toISOString() : null } : c));
  }, [supabase]);

  const createTag = useCallback(async () => {
    if (!selectedCommunity || !userId) return;
    const name = newTagName.trim();
    if (!name) return;
    const { error: err } = await supabase.from("community_tags").insert({
      community_id: selectedCommunity.id, name, color: newTagColor, created_by: userId,
    });
    if (err) {
      setError(err.message.includes("duplicate") ? "That tag already exists." : err.message);
      return;
    }
    setNewTagName("");
    loadCommunities();
  }, [supabase, selectedCommunity, userId, newTagName, newTagColor, loadCommunities]);

  const deleteTag = useCallback(async (tag: Tag) => {
    await supabase.from("community_tags").delete().eq("id", tag.id);
    loadCommunities();
  }, [supabase, loadCommunities]);

  const handleRequest = useCallback(async (targetUserId: string, approve: boolean) => {
    if (!selectedCommunity) return;
    const { error: err } = await supabase.rpc(
      approve ? "approve_join_request" : "deny_join_request",
      { p_community: selectedCommunity.id, p_user: targetUserId }
    );
    if (err) { setError(err.message); return; }
    setJoinRequests((rs) => rs.filter((r) => r.user_id !== targetUserId));
    if (approve) {
      loadCommunities();
      // The new member should appear in the owner's roles list right away.
      const mod = selectedCommunity.my_role === "owner" || selectedCommunity.my_role === "moderator";
      loadCommunityExtras(selectedCommunity.id, mod, selectedCommunity.my_role === "owner");
    }
  }, [supabase, selectedCommunity, loadCommunities, loadCommunityExtras]);

  const setRole = useCallback(async (targetUserId: string, role: "moderator" | "member") => {
    if (!selectedCommunity) return;
    const { error: err } = await supabase.rpc("set_community_role", {
      p_community: selectedCommunity.id, p_user: targetUserId, p_role: role,
    });
    if (err) { setError(err.message); return; }
    setMembersList((ms) => ms.map((m) => (m.user_id === targetUserId ? { ...m, role } : m)));
    loadCommunities();
  }, [supabase, selectedCommunity, loadCommunities]);

  /* ── derived ── */

  // True threading: parent_id -> children, siblings sorted by the active
  // comment sort (top = score desc, then oldest; new = newest first).
  const commentTree = useMemo(() => {
    const roots: Comment[] = [];
    const children = new Map<string, Comment[]>();
    for (const c of comments) {
      if (!c.parent_id) roots.push(c);
      else {
        const list = children.get(c.parent_id) ?? [];
        list.push(c);
        children.set(c.parent_id, list);
      }
    }
    const bySort = (a: Comment, b: Comment) =>
      commentSort === "top"
        ? b.score - a.score || +new Date(a.created_at) - +new Date(b.created_at)
        : +new Date(b.created_at) - +new Date(a.created_at);
    // Pinned roots float above everything, oldest pin first.
    roots.sort((a, b) => {
      if (!!a.pinned_at !== !!b.pinned_at) return a.pinned_at ? -1 : 1;
      if (a.pinned_at && b.pinned_at) return +new Date(a.pinned_at) - +new Date(b.pinned_at);
      return bySort(a, b);
    });
    for (const list of children.values()) list.sort(bySort);
    const subtreeSize = (id: string): number => {
      const direct = children.get(id) ?? [];
      return direct.reduce((n, d) => n + 1 + subtreeSize(d.id), 0);
    };
    return { roots, children, subtreeSize };
  }, [comments, commentSort]);

  /* Your place in a board's list, kept while a post is open over it (the
     same box scrolls both) and across leaving the page; a post opens at
     its top. */
  const scrollRef = useRef<HTMLDivElement>(null);
  useScrollMemory(
    "agora:board-scroll", `${selected}|${sort}`, scrollRef,
    open && !openPost && !pendingPostId && !loadingPosts && posts.length > 0,
  );
  const openPostId = openPost?.id ?? null;
  useEffect(() => {
    if (openPostId && scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [openPostId]);

  const composerTags = useMemo(() => {
    const target = selected !== "all" ? selected : composeCommunity;
    return tagsByCommunity[target] ?? [];
  }, [selected, composeCommunity, tagsByCommunity]);

  /* Locked out of a private board: rail shows it, feed shows the lock. */
  const lockedOut = !!selectedCommunity?.is_private && !selectedCommunity?.joined;

  if (!open) return null;

  /* ── render helpers ── */

  const MAX_INDENT = 5;

  const toggleCollapse = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /* The embedded original inside a repost card. */
  const repostEmbed = (p: Post) => {
    if (!p.is_repost) return null;
    if (!p.repost_of) {
      return (
        <p className="m-0 px-3 py-2 text-[11.5px] rounded-lg"
          style={{ background: "#000", border: "0.5px dashed rgba(255,255,255,0.14)", color: "rgba(238,238,245,0.5)", marginTop: 10 }}>
          The original post was unavailable or deleted.
        </p>
      );
    }
    return (
      <div
        className="rounded-lg cursor-pointer"
        style={{
          background: "#000", border: "var(--edge)",
          marginTop: 10, padding: "10px 12px 11px",
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (p.repost_of) {
            setOpenPost(null);
            setPendingPostId(p.repost_of);
          }
        }}
      >
        <p className="m-0 text-[10px] inline-flex items-center gap-1" style={{ color: "rgba(238,238,245,0.5)" }}>
          <Icon name="repeat" size={11} /> from <span style={{ color: "#e2b96b" }}>{p.orig_community_name ?? "a community"}</span>
          {p.orig_author_username && <> · {authorLabel(p.orig_author_display_name, p.orig_author_username)}<VerifiedMark username={p.orig_author_username} spaced={false} /></>}
        </p>
        <p className="m-0 text-[12.5px] font-medium" style={{ color: "rgba(238,238,245,0.88)", marginTop: 5 }}>
          <RichText text={p.orig_title ?? ""} inline />
        </p>
        {stripVideoLink(p.orig_body) && (
          <div className="text-[11.5px]" style={{
            color: "rgba(238,238,245,0.55)", marginTop: 4, lineHeight: 1.5,
            display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
          }}>
            <RichText text={stripVideoLink(p.orig_body)} />
          </div>
        )}
        <VideoStill body={p.orig_body} />
        {p.orig_image_url && (
          <button type="button" onClick={(e) => { e.stopPropagation(); if (p.orig_image_url) openImage(p.orig_image_url); }} aria-label="Open image" style={{ display: "block", padding: 0, border: "none", background: "none", cursor: "zoom-in", marginTop: 6, maxWidth: "100%" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.orig_image_url} alt="" className="rounded-lg"
              style={{ maxHeight: 160, maxWidth: "100%", objectFit: "cover", display: "block" }} />
          </button>
        )}
      </div>
    );
  };

  /* "+ New post" (page header): compose into the open board, else where
     you last posted, then a favorite, then any joined board. */
  const startCompose = () => {
    if (!requireAuth()) return;
    setComposing((v) => !v);
    setComposeCommunity(selected !== "all" ? selected : (() => {
      const last = typeof window !== "undefined" ? window.localStorage.getItem("agora:lastPostCommunity") : null;
      const ok = (id: string | null | undefined) => !!id && communities.some((c) => c.id === id && (!c.is_private || c.joined));
      if (ok(last)) return last as string;
      return communities.find((c) => c.joined && c.favorite)?.id ?? communities.find((c) => c.joined)?.id ?? communities[0]?.id ?? "";
    })());
  };

  /* Under a post: comments · Share · Repost, then a ⋯ menu holding the
     owner / mod actions (pin, delete) — those don't belong in the main
     row next to Share. The row swallows clicks so the card doesn't open. */
  const closePostMenu = () => setPostMenu(null);
  const postActions = (p: Post, inDetail: boolean) => {
    const canPin = canModerate(p.community_id);
    const canDelete = p.author_id === userId || canModerate(p.community_id);
    const canReportP = canReport(p.author_id);
    const quiet: React.CSSProperties = { color: "#c9c9d2", fontFamily: "inherit" };
    /* The same row as everywhere else posts show (PostActions): icons,
       each a 28px target, named in aria-label and the tooltip. */
    const iconBtn: React.CSSProperties = { ...quiet, fontSize: 12.5, padding: "0 6px", minWidth: 28, height: 28, borderRadius: 8 };
    const open = postMenu?.id === p.id;
    return (
      <span className="flex items-center gap-2 cm-post-actions" onClick={(e) => e.stopPropagation()}>
        {!inDetail && (
          <span className="text-[12.5px] inline-flex items-center gap-1.5" style={{ ...quiet, marginRight: 4 }}
            title={`${p.comment_count} comment${p.comment_count === 1 ? "" : "s"}`}>
            <Icon name="message-circle" size={15} /> {p.comment_count}
          </span>
        )}
        <button
          onClick={() => { if (requireAuth()) setRepostFor(p); }}
          aria-label="Repost"
          title="Repost"
          className="cursor-pointer bg-transparent border-none inline-flex items-center justify-center post-act"
          style={iconBtn}
        >
          <Icon name="repeat" size={16} />
        </button>
        <button
          onClick={() => setShareFor({ path: pathFor.post(p.id), title: p.title })}
          aria-label="Share"
          title="Share"
          aria-haspopup="dialog"
          className="cursor-pointer bg-transparent border-none inline-flex items-center justify-center post-act"
          style={iconBtn}
        >
          <Icon name="share" size={16} />
        </button>
        {(canPin || canDelete || siteMod || canReportP) && (
          <span className="inline-flex ml-auto">
            <button
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setPostMenu(open ? null : { id: p.id, top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
              }}
              aria-label="More actions"
              title="More"
              aria-haspopup="menu"
              aria-expanded={open}
              className="cursor-pointer inline-flex items-center justify-center border-none p-0 post-act"
              style={{ ...quiet, width: 28, height: 28, borderRadius: 8, background: open ? "#1a1a1f" : "transparent" }}
            >
              <Icon name="more-horizontal" size={16} />
            </button>
            {open && postMenu && createPortal(
              <>
                <div className="fixed inset-0" style={{ zIndex: 998 }} onClick={(e) => { e.stopPropagation(); setPostMenu(null); }} />
                <div
                  className="fixed flex flex-col"
                  role="menu"
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    top: postMenu.top, right: postMenu.right, minWidth: 190, zIndex: 999,
                    background: "#000", backdropFilter: "blur(20px)", WebkitBackdropFilter: "blur(20px)",
                    border: "0.5px solid rgba(255,255,255,0.12)", borderRadius: 12,
                    boxShadow: "0 16px 48px rgba(0,0,0,0.5)", padding: 6, gap: 1,
                  }}
                >
                  {p.author_id === userId && <PostMenuItem icon="pencil" label="Edit post" onClose={closePostMenu} onSelect={() => startEdit(p)} />}
                  {siteMod && <PostMenuItem icon="star" label={p.featured_at ? "Remove from home" : "Feature on home"} onClose={closePostMenu} onSelect={() => toggleFeatured(p)} />}
                  {canPin && <PostMenuItem icon="pin" label={p.pinned_at ? "Unpin post" : "Pin post"} onClose={closePostMenu} onSelect={() => togglePostPin(p)} />}
                  {canReportP && <PostMenuItem icon="flag" label="Report post" onClose={closePostMenu} onSelect={() => reportPost(p)} />}
                  {canDelete && <PostMenuItem icon="trash" label={p.author_id === userId ? "Delete post" : "Remove post (mod)"} onClose={closePostMenu} onSelect={() => deletePost(p)} danger />}
                </div>
              </>,
              document.body,
            )}
          </span>
        )}
      </span>
    );
  };

  /* One thread node: collapse toggle, vote pips, body, actions, reply
     box, then children — visual indent caps at MAX_INDENT so deep
     chains stay readable while true nesting is preserved. */
  const renderThread = (c: Comment, depth: number): React.ReactNode => {
    const kids = commentTree.children.get(c.id) ?? [];
    const isCollapsed = collapsed.has(c.id);
    const hidden = commentTree.subtreeSize(c.id);
    const canModC = !!openPost && canModerate(openPost.community_id);
    const isAuthor = !!openPost && !!c.author_id && c.author_id === openPost.author_id; // the post's author
    const canPinC = !c.parent_id && canModC; // mods pin root comments (children live under parents)
    const canDeleteC = c.author_id === userId || canModC;
    const canReportC = canReport(c.author_id);
    return (
      <div key={c.id} className={depth === 0 ? "cm-node cm-node--root" : "cm-node"} id={`comment-${c.id}`}>
        {/* After Reddit's app: no card — the avatar row, the text flush
            beneath it, the actions to the right; replies hang off a rail
            from under this avatar (globals.css, "The comment thread").
            Reddit's collapse too: click anywhere on the comment to fold it
            (and its replies) down to the author line, click again to open
            — at any depth, replies or not. Links, buttons, the editor, and
            a text selection keep their own click. */}
        <div
          className={`cm-comment${isCollapsed ? " is-collapsed" : ""}${flashCommentId === c.id ? " is-flash" : ""}`}
          onPointerDown={(e) => pressComment.onPointerDown(e, c)}
          onPointerMove={pressComment.onPointerMove}
          onPointerUp={pressComment.onPointerUp}
          onPointerCancel={pressComment.onPointerCancel}
          onContextMenu={(e) => { if (pressComment.lastPointerType() !== "mouse") e.preventDefault(); }}
          onClick={(e) => {
            if (pressComment.consumeClick()) { e.preventDefault(); return; }
            const t = e.target as HTMLElement;
            if (t.closest("a, button, input, textarea, [contenteditable='true'], .rich-editor, .cm-popover-host, img, video")) return;
            if (window.getSelection()?.toString()) return;
            toggleCollapse(c.id);
          }}
        >
            <div className="cm-head">
              <span
                className="cm-avatar"
                onClick={(e) => {
                  if (!c.author_id) return;
                  e.stopPropagation();
                  openUserMenu({ x: e.clientX, y: e.clientY }, { userId: c.author_id, username: c.author_username });
                }}
              >
                <UserAvatar size={24} username={c.author_username} avatarUrl={avatars[c.author_id ?? ""] ?? null} seed={c.author_id ?? c.author_username} />
              </span>
              <span className="cm-author">{authorSpan(c.author_id, c.author_username, c.author_display_name)}</span>
              {isAuthor && <span className="cm-author-tag">author</span>}
              <span className="cm-time">· {timeAgo(c.created_at)}</span>
              <RoleBadge role={c.author_role} />
              {c.pinned_at && <PinnedBadge />}
              {isCollapsed && hidden > 0 && (
                <span className="cm-time shrink-0" style={{ fontWeight: 600 }}>
                  · {hidden} repl{hidden === 1 ? "y" : "ies"}
                </span>
              )}
            </div>
            {!isCollapsed && (
              <>
                <div className="cm-body">
                  <RichText text={c.body} />
                </div>
                {c.image_url && (
                  <button type="button" onClick={(e) => { e.stopPropagation(); if (c.image_url) openImage(c.image_url); }} aria-label="Open image" style={{ display: "block", padding: 0, border: "none", background: "none", cursor: "zoom-in", marginTop: 6, maxWidth: "100%" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={c.image_url} alt="" className="rounded-lg"
                      style={{ maxHeight: 260, maxWidth: "100%", display: "block" }} />
                  </button>
                )}
                {/* Reddit's row, right-aligned: ⋯ (phones — the sheet), share,
                    reply, then the votes. Pin and delete stay inline on wide
                    screens; the sheet carries them on phones. */}
                <div className="cm-comment-actions">
                  <span className="cm-votes">
                    <button
                      onClick={() => voteComment(c, c.my_vote === 1 ? 0 : 1)}
                      className="cm-act"
                      style={c.my_vote === 1 ? { color: "#e2b96b" } : undefined}
                      aria-label="Upvote comment"
                    >
                      <Icon name="chevron-up" size={16} />
                    </button>
                    <span className="cm-score">{c.score}</span>
                    <button
                      onClick={() => voteComment(c, c.my_vote === -1 ? 0 : -1)}
                      className="cm-act"
                      style={c.my_vote === -1 ? { color: "#64B5F6" } : undefined}
                      aria-label="Downvote comment"
                    >
                      <Icon name="chevron-down" size={16} />
                    </button>
                  </span>
                  <button
                    onClick={() => { if (requireAuth()) { setReplyTo(replyTo === c.id ? null : c.id); setReplyText(""); pickReplyImage(null); setReplyGifUrl(null); } }}
                    className="cm-act"
                  >
                    <Icon name="message-circle" size={13} /> Reply
                  </button>
                  <button
                    onClick={() => setShareFor({ path: pathFor.post(c.post_id, c.id), title: `@${c.author_username}: ${firstLine(c.body).replace(/^[-*+>#\s]+/, "")}` })}
                    className="cm-act"
                    aria-haspopup="dialog"
                  >
                    <Icon name="share" size={13} /> Share
                  </button>
                  {/* Pin, delete and report stay inline on wide screens; the ⋯ sheet carries them on phones. */}
                  {(canPinC || canDeleteC || canReportC) && (
                    <span className="cm-mod-inline">
                      {canPinC && (
                        <button onClick={() => togglePin(c)} className="cm-act">
                          {c.pinned_at ? "Unpin" : <><Icon name="pin" size={12} /> Pin</>}
                        </button>
                      )}
                      {canReportC && (
                        <button onClick={() => reportComment(c)} className="cm-act">
                          <Icon name="flag" size={12} /> Report
                        </button>
                      )}
                      {canDeleteC && (
                        <button onClick={() => deleteComment(c)} className="cm-act" style={c.author_id === userId ? undefined : { color: "#e2b96b" }}>
                          {c.author_id === userId ? "Delete" : "Remove (mod)"}
                        </button>
                      )}
                    </span>
                  )}
                  <button
                    onClick={(e) => { e.stopPropagation(); setSheet({ kind: "comment", comment: c }); }}
                    className="cm-act cm-more"
                    aria-label="More"
                  >
                    <Icon name="more-horizontal" size={16} />
                  </button>
                </div>
                {replyTo === c.id && !phone && (
                  <div className="mt-2">
                    <div className="flex gap-2 items-end cm-composer-row">
                      <span className="relative flex-1 min-w-0">
                        <RichEditor
                          ref={replyInputRef}
                          compact
                          autoFocus
                          value={replyText}
                          onChange={setReplyText}
                          placeholder={coarse ? `Reply to @${c.author_username}…` : `Reply to @${c.author_username}… (⌘↩ to send)`}
                          onSubmit={() => submitComment(c.id, replyText, replyImage, replyGifUrl)}
                          onImage={() => replyImageInputRef.current?.click()}
                          onGif={giphyEnabled ? () => setGifPickerFor(gifPickerFor === "reply" ? null : "reply") : undefined}
                          onEmoji={() => setEmojiFor(emojiFor === "reply" ? null : "reply")}
                          trailing={
                            <span className="relative inline-block cm-popover-host" style={{ alignSelf: "stretch" }}>
                              {emojiFor === "reply" && (
                                <EmojiPicker
                                  onPick={(e) => replyInputRef.current?.insertText(e)}
                                  onClose={() => setEmojiFor(null)}
                                />
                              )}
                              {gifPickerFor === "reply" && (
                                <GifPicker
                                  onPick={(u) => { setReplyGifUrl(u); pickReplyImage(null); setGifPickerFor(null); }}
                                  onClose={() => setGifPickerFor(null)}
                                />
                              )}
                            </span>
                          }
                        />
                        <input ref={replyImageInputRef} type="file" accept="image/*" className="hidden"
                          onChange={(e) => { pickReplyImage(e.target.files?.[0] ?? null); setReplyGifUrl(null); e.target.value = ""; }} />
                      </span>
                      <button
                        onClick={() => submitComment(c.id, replyText, replyImage, replyGifUrl)}
                        disabled={busy || !replyText.trim()}
                        className="cm-send cursor-pointer text-[12px] shrink-0 off-solid disabled:cursor-default"
                        style={{ ...btnBlue, height: 34, borderRadius: 999, padding: "0 16px", fontWeight: 600 }}
                      >
                        Reply
                      </button>
                    </div>
                    {replyGifUrl && (
                      <span className="inline-flex items-center gap-2 mt-1.5">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={replyGifUrl} alt="" className="rounded" style={{ height: 40 }} />
                        <button onClick={() => setReplyGifUrl(null)}
                          className="cursor-pointer bg-transparent border-none p-0 text-[10.5px]" style={{ color: "rgba(238,238,245,0.5)" }}>
                          remove
                        </button>
                      </span>
                    )}
                    {replyImagePreview && (
                      <span className="inline-flex items-center gap-2 mt-1.5">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={replyImagePreview} alt="" className="rounded" style={{ height: 36 }} />
                        <button onClick={() => pickReplyImage(null)}
                          className="cursor-pointer bg-transparent border-none p-0 text-[10.5px]" style={{ color: "rgba(238,238,245,0.5)" }}>
                          remove
                        </button>
                      </span>
                    )}
                  </div>
                )}
              </>
            )}
        </div>
        {!isCollapsed && kids.length > 0 && (
          <div className={depth < MAX_INDENT ? "cm-children" : "cm-children cm-children--flat"}>
            {kids.map((k) => (
              <div key={k.id} className="cm-child">
                {renderThread(k, depth + 1)}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  /* The comment a phone's reply sheet answers (its Reply set replyTo),
     the open post's board colour for the comment sheet's line, and the
     viewer for the dock's avatar. */
  const replyTarget = phone && replyTo ? comments.find((x) => x.id === replyTo) ?? null : null;
  const openBoard = openPost ? communities.find((x) => x.id === openPost.community_id) : undefined;
  const openBoardColor = openBoard?.color || "#ffb700";
  /* A personal post (its author's own profile board, not a community)
     opens as X opens a post (renderTweet): the author on top, the words
     large, replies under it, the author's card beside it. Before the
     boards are in, a profile board is known by its "@name". */
  const tw = !!openPost && (openBoard ? openBoard.kind === "profile" : openPost.community_name.startsWith("@"));
  /* X's back arrow: back where you came from, or, arriving cold on the
     post's address, to its author's profile. */
  const goBackOr = (fallback: string) => {
    const nav = (window as unknown as { navigation?: { canGoBack?: boolean } }).navigation;
    if (nav?.canGoBack ?? window.history.length > 1) { router.back(); return; }
    closePostDetail();
    navigateTo(router, fallback);
  };
  const leaveTweet = () => {
    const who = openPost?.author_username;
    goBackOr(who ? userPath(who) : "/feed");
  };
  const fullTime = (iso: string) => {
    const d = new Date(iso);
    return `${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} · ${d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
  };
  const renderTweet = (p: Post) => {
    const who = (e: React.MouseEvent) => {
      if (!p.author_id) return;
      e.stopPropagation();
      openUserMenu({ x: e.clientX, y: e.clientY }, { userId: p.author_id, username: p.author_username });
    };
    const body = stripClipLink(p.body);
    const replies = Math.max(p.comment_count, comments.length);
    return (
      <article
        className="tw-post"
        onPointerDown={(e) => pressPost.onPointerDown(e, p)}
        onPointerMove={pressPost.onPointerMove}
        onPointerUp={pressPost.onPointerUp}
        onPointerCancel={pressPost.onPointerCancel}
        onContextMenu={(e) => { if (pressPost.lastPointerType() !== "mouse") e.preventDefault(); }}
        onClickCapture={(e) => { if (pressPost.consumeClick()) { e.preventDefault(); e.stopPropagation(); } }}
      >
        {p.is_repost && <p className="tw-post-repost"><Icon name="repeat" size={13} /> Reposted</p>}
        <div className="tw-post-head">
          <span className="tw-post-pic" onClick={who}>
            <UserAvatar size={44} username={p.author_username} avatarUrl={avatars[p.author_id ?? ""] ?? null} seed={p.author_id ?? p.author_username} />
          </span>
          <span className="tw-post-who">
            <span className="tw-post-name" onClick={who}>
              {displayName({ display_name: p.author_display_name, username: p.author_username })}
              <VerifiedMark id={p.author_id} username={p.author_username} />
            </span>
            <span className="tw-post-handle">@{p.author_username}</span>
          </span>
          <span className="tw-post-badges">
            <RoleBadge role={p.author_role} />
            {p.pinned_at && <PinnedBadge />}
            {p.tag_name && <TagChip name={p.tag_name} color={p.tag_color} />}
          </span>
        </div>
        <p className="tw-post-text"><RichText text={p.title} inline /></p>
        {body && <div className="tw-post-body"><RichText text={body} /></div>}
        <ReplayEmbed postId={p.id} />
        <ClipEmbed post={p} />
        <PostTopicQueue postId={p.id} />
        {p.image_url && (
          <button type="button" className="tw-post-media" onClick={(e) => { e.stopPropagation(); if (p.image_url) openImage(largeGif(p.image_url)); }} aria-label="Open image">
            {/* The full-size GIF, not Giphy's small one (lib/giphy). */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={largeGif(p.image_url)} alt={pictureAlt(p.title)}
              onLoad={(e) => { const i = e.currentTarget; if (i.naturalWidth && i.naturalHeight) i.style.setProperty("--ar", String(i.naturalWidth / i.naturalHeight)); }}
              onError={(e) => { if (p.image_url && e.currentTarget.src !== p.image_url) e.currentTarget.src = p.image_url; }} />
          </button>
        )}
        {repostEmbed(p)}
        <p className="tw-post-time">
          <time dateTime={p.created_at}>{fullTime(p.created_at)}</time>
          {p.edited_at && <> · <span title={`Edited ${timeAgo(p.edited_at)}`}>Edited</span></>}
        </p>
        <div className="tw-post-actions">
          <button
            type="button"
            className="tw-reply-count"
            onClick={() => { if (requireAuth()) commentInputRef.current?.focus(); }}
            aria-label={`Reply, ${replies} repl${replies === 1 ? "y" : "ies"}`}
            title="Reply"
          >
            <Icon name="message-circle" size={16} />{replies > 0 && <span>{replies}</span>}
          </button>
          <InlineVotes post={p} onVote={vote} />
          {postActions(p, true)}
        </div>
      </article>
    );
  };
  const me = userId && isClient ? readNavUser() : null;
  const isMod = selectedCommunity?.my_role === "owner" || selectedCommunity?.my_role === "moderator";
  const isOwner = selectedCommunity?.my_role === "owner";

  const sheetItems = (): SheetItem[] => {
    if (!sheet) return [];
    /* Built as one list (no push): the actions only run from the sheet. */
    if (sheet.kind === "comment") {
      const c = sheet.comment;
      const modHere = !!openPost && canModerate(openPost.community_id);
      const pin: SheetItem[] = !c.parent_id && modHere
        ? [{ icon: "pin", label: c.pinned_at ? "Unpin" : "Pin", run: () => { void togglePin(c); } }]
        : [];
      const remove: SheetItem[] = c.author_id === userId || modHere
        ? [{ icon: "trash", label: c.author_id === userId ? "Delete" : "Remove (mod)", run: () => { void deleteComment(c); }, danger: true }]
        : [];
      const report: SheetItem[] = canReport(c.author_id)
        ? [{ icon: "flag", label: "Report comment", run: () => reportComment(c) }]
        : [];
      return [
        { icon: "message-circle", label: "Reply", run: () => {
          if (!requireAuth()) return;
          setCollapsed((prev) => { if (!prev.has(c.id)) return prev; const n = new Set(prev); n.delete(c.id); return n; });
          setReplyTo(c.id); setReplyText(""); pickReplyImage(null); setReplyGifUrl(null);
        } },
        { icon: "copy", label: "Copy text", run: () => { void navigator.clipboard?.writeText(c.body); } },
        { icon: "link", label: "Copy link", run: () => { void shareComment(c); } },
        { icon: collapsed.has(c.id) ? "chevron-down" : "chevron-up", label: collapsed.has(c.id) ? "Show comment" : "Hide comment", run: () => toggleCollapse(c.id) },
        ...pin,
        ...report,
        ...remove,
      ];
    }
    const p = sheet.post;
    const mine = p.author_id === userId;
    const modHere = canModerate(p.community_id);
    const edit: SheetItem[] = mine ? [{ icon: "pencil", label: "Edit post", run: () => startEdit(p) }] : [];
    const feature: SheetItem[] = siteMod
      ? [{ icon: "star", label: p.featured_at ? "Remove from home" : "Feature on home", run: () => { void toggleFeatured(p); } }]
      : [];
    const pin: SheetItem[] = modHere
      ? [{ icon: "pin", label: p.pinned_at ? "Unpin post" : "Pin post", run: () => { void togglePostPin(p); } }]
      : [];
    const remove: SheetItem[] = mine || modHere
      ? [{ icon: "trash", label: mine ? "Delete post" : "Remove post (mod)", run: () => { void deletePost(p); }, danger: true }]
      : [];
    const report: SheetItem[] = canReport(p.author_id)
      ? [{ icon: "flag", label: "Report post", run: () => reportPost(p) }]
      : [];
    return [
      { icon: "share", label: "Share", run: () => setShareFor({ path: pathFor.post(p.id), title: p.title }) },
      { icon: "link", label: "Copy link", run: () => { void sharePost(p); } },
      { icon: "repeat", label: "Repost", run: () => { if (requireAuth()) setRepostFor(p); } },
      { icon: "copy", label: "Copy text", run: () => { void navigator.clipboard?.writeText([p.title, p.body].filter(Boolean).join("\n\n")); } },
      ...edit,
      ...feature,
      ...pin,
      ...report,
      ...remove,
    ];
  };

  return (
    <>
    {/* Portaled: the page's layer sits under the top bar. */}
    {reportFor && isClient && createPortal(<ReportModal target={reportFor} onClose={() => setReportFor(null)} />, document.body)}
    {sheet && (
      <ActionSheet
        title={sheet.kind === "comment" ? `@${sheet.comment.author_username}'s comment` : sheet.post.title}
        items={sheetItems()}
        onClose={() => setSheet(null)}
      />
    )}
    {/* Phones: the dock above the tab bar opens the comment sheet; a
        comment's Reply opens it for that comment. */}
    {openPost && isClient && createPortal(
      <div className="cm-dock">
        <button
          type="button"
          className="cm-dock-pill"
          onClick={() => { if (requireAuth()) setComposerFor(openPost.id); }}
        >
          {userId && <UserAvatar size={26} username={me?.username ?? undefined} avatarUrl={me?.avatarUrl ?? null} seed={userId} />}
          <span>{userId ? "Take the floor" : "Sign in to comment"}</span>
        </button>
      </div>,
      document.body,
    )}
    {phone && openPost && composerFor === openPost.id && (
      <CommentSheet
        context={<>
          <i className="cm-sheet-dot" style={{ background: openBoardColor }} aria-hidden="true" />
          <b>{openPost.community_name}</b>
          <span className="cm-sheet-snippet">{openPost.title}</span>
        </>}
        placeholder="Make your point"
        submitLabel="Post"
        value={commentText}
        onChange={setCommentText}
        onSubmit={async () => { if (await submitComment(null, commentText, commentImage, commentGifUrl)) setComposerFor(null); }}
        canSubmit={!!commentText.trim()}
        busy={busy}
        onClose={() => setComposerFor(null)}
        imagePreview={commentImagePreview}
        gifUrl={commentGifUrl}
        onPickImage={(f) => { pickCommentImage(f); if (f) setCommentGifUrl(null); }}
        onGif={(u) => { setCommentGifUrl(u); if (u) pickCommentImage(null); }}
        giphyEnabled={giphyEnabled}
        mentions={!!userId}
      />
    )}
    {phone && openPost && replyTarget && (
      <CommentSheet
        context={<>
          <UserAvatar size={20} username={replyTarget.author_username} avatarUrl={avatars[replyTarget.author_id ?? ""] ?? null} seed={replyTarget.author_id ?? replyTarget.author_username} />
          <b>@{replyTarget.author_username}</b><VerifiedMark id={replyTarget.author_id} username={replyTarget.author_username} spaced={false} />
          <span className="cm-sheet-snippet">{firstLine(replyTarget.body)}</span>
        </>}
        placeholder={`Your reply to @${replyTarget.author_username}`}
        submitLabel="Reply"
        value={replyText}
        onChange={setReplyText}
        onSubmit={() => { void submitComment(replyTarget.id, replyText, replyImage, replyGifUrl); }}
        canSubmit={!!replyText.trim()}
        busy={busy}
        onClose={() => setReplyTo(null)}
        imagePreview={replyImagePreview}
        gifUrl={replyGifUrl}
        onPickImage={(f) => { pickReplyImage(f); if (f) setReplyGifUrl(null); }}
        onGif={(u) => { setReplyGifUrl(u); if (u) pickReplyImage(null); }}
        giphyEnabled={giphyEnabled}
        mentions={!!userId}
      />
    )}
    <div
      ref={scrollRef}
      className="fixed overflow-y-auto shell-page cm-overlay"
      style={{
        top: "var(--nav-height)",
        left: "calc(var(--sidebar-width) + 12px)",
        right: 0,
        bottom: 0,
        zIndex: 50,
        fontFamily: "'DM Sans', sans-serif",
        /* Translucent veil instead of solid: the homepage star canvas
           lives behind this overlay (the MVP main content is hidden
           while a tab is open), so the sky shows through. */
        background: "rgba(0,0,0,0.45)",
      }}
    >
      <div className="shell-page-inner" style={{ maxWidth: 1800, margin: 0, padding: "20px 24px" }}>

        {/* header — matches the homepage section-title treatment; clicking
            it returns to the All-posts feed */}
        <div className={`page-head cm-head cm-width${!openPost && !awaitingPost && selected === "all" ? " has-sub" : ""}${openPost || awaitingPost ? " cm-tw-head" : ""}`}>
          {(openPost || awaitingPost || selected !== "all") && (
            <button
              onClick={() => {
                if (openPost && tw) {
                  leaveTweet();
                } else if (!openPost && awaitingPost) {
                  goBackOr("/communities");
                } else if (openPost) {
                  const target = backTargetRef.current;
                  closePostDetail();
                  setSelected(communities.some((c) => c.id === target) ? target : "all");
                } else {
                  setSelected("all");
                }
              }}
              title={openPost || awaitingPost ? "Back" : "Back to all posts"}
              aria-label={openPost || awaitingPost ? "Back" : "Back to all posts"}
              className="cm-back"
            >
              {/* The arrow alone (Jordan, 2026-12-08); the label is read out. */}
              <Icon name="arrow-left" size={16} />
            </button>
          )}
          {awaitingPost ? (
            /* Post or community name: not known until the post is in. */
            <span className="post-sk cm-title-sk" aria-hidden="true" />
          ) : (
          <h1
            className={`page-title${tw ? "" : " cursor-pointer"}`}
            title={tw ? undefined : openPost ? `Back to ${openPost.community_name}` : "Back to all posts"}
            style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}
            onClick={tw ? undefined : () => { closePostDetail(); setSelected("all"); }}
          >
            {tw ? "Post" : openPost ? openPost.community_name : "Communities"}
          </h1>
          )}
          {/* One "+" at the far right of the header: a menu with the two
              things you can add. Hidden inside a post. */}
          {!openPost && !awaitingPost && (
            <span className="relative inline-flex ml-auto cm-head-plus">
              <button
                onClick={() => setPlusOpen((v) => !v)}
                aria-label="Add"
                aria-haspopup="menu"
                aria-expanded={plusOpen}
                title="New post or community"
                className={`cursor-pointer inline-flex items-center justify-center border-none cm-plus-btn${plusOpen ? " is-open" : ""}`}
                style={{ width: 48, height: 48, borderRadius: 999, background: "#ffb700", color: "#1a0e00" }}
              >
                <span className="cm-plus-icon" style={{ display: "inline-flex", lineHeight: 0 }}>
                  <Icon name="plus" size={24} />
                </span>
              </button>
              {plusOpen && (
                <>
                  <div className="fixed inset-0" style={{ zIndex: 998 }} onClick={() => setPlusOpen(false)} />
                  <div
                    role="menu"
                    className="absolute flex flex-col cm-plus-menu"
                    style={{
                      top: 54, right: 0, minWidth: 190, zIndex: 999,
                      background: "#000", border: "var(--edge-strong)", borderRadius: 12,
                      boxShadow: "0 16px 48px rgba(0,0,0,0.5)", padding: 6, gap: 1,
                    }}
                  >
                    {([
                      { icon: "file-text" as IconName, label: "New post", run: startCompose },
                      { icon: "users" as IconName, label: "New community", run: () => { if (requireAuth()) setCreatingCommunity(true); } },
                    ]).map((it) => (
                      <button
                        key={it.label}
                        role="menuitem"
                        onClick={() => { setPlusOpen(false); it.run(); }}
                        className="cursor-pointer flex items-center gap-2.5 text-left border-none"
                        style={{ padding: "9px 10px", borderRadius: 8, background: "transparent", color: "#eeeef5", fontSize: 13, fontWeight: 600, fontFamily: "inherit", whiteSpace: "nowrap" }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = "#1a1a1f"; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
                      >
                        <Icon name={it.icon} size={15} /> {it.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </span>
          )}
        </div>

        {!openPost && !awaitingPost && selected === "all" && (
          <p className="page-sub cm-width">Communities for your school, team, or topic</p>
        )}

        {error && (
          <p className="mb-3 px-4 py-2.5 rounded-lg text-[12px]"
            style={{ background: "#000", border: "var(--edge)", color: "#ff8a80" }}>
            {error}
            <button onClick={() => setError(null)} className="ml-3 cursor-pointer bg-transparent border-none text-[11px]" style={{ color: "rgba(238,238,245,0.5)" }}>
              dismiss
            </button>
          </p>
        )}

        <CreateCommunityModal
          open={creatingCommunity}
          onClose={() => setCreatingCommunity(false)}
          onCreated={(c) => { setSelected(c.id); loadCommunities(); }}
        />

        {/* Reddit-style split: feed left at a reading width, rail at the
            right (rail first on mobile) — the pair capped and centred, so a
            wide screen doesn't open a gulf between them. An open post,
            personal or a community's, takes the narrower centred column
            instead (cm-tw, post-tweet.css; Jordan, 2026-12-08). */}
        <div className={`flex gap-5 items-start flex-col md:flex-row-reverse md:justify-between cm-width${openPost || awaitingPost ? " cm-tw" : ""}`}>

          {/* community rail — right side */}
          {awaitingPost ? (
          <aside className="w-full md:w-[28%] md:max-w-[310px] md:min-w-[224px] md:shrink-0 cm-rail" aria-hidden="true" />
          ) : tw && openPost ? (
          <aside className="w-full md:w-[28%] md:max-w-[310px] md:min-w-[224px] md:shrink-0 cm-rail">
            {openPost.author_id && (
              <PostAuthorCard
                key={openPost.author_id}
                authorId={openPost.author_id}
                userId={userId}
                fallback={{ username: openPost.author_username, display_name: openPost.author_display_name }}
              />
            )}
            <PostSuggestions key={`suggest-${openPost.id}`} post={openPost} />
          </aside>
          ) : (
          <nav className="w-full md:w-[28%] md:max-w-[310px] md:min-w-[224px] md:shrink-0 cm-rail">
            {/* About card — the open board's name and description, up top */}
            {selectedCommunity && (
              <div className="mb-3 overflow-hidden" style={{
                background: "#000",
                backdropFilter: "blur(20px)",
                WebkitBackdropFilter: "blur(20px)",
                border: "var(--edge)",
                borderRadius: 12,
              }}>
                <div className="px-3.5" style={{ paddingTop: 14, paddingBottom: 18 }}>
                  <p className="m-0 text-[13px] font-semibold flex items-center" style={{ color: "rgba(238,238,245,0.78)", marginBottom: 10 }}>
                    About community
                    {selectedCommunity.joined && (
                      <button
                        onClick={() => toggleMute(selectedCommunity.id)}
                        title={myMutes.has(selectedCommunity.id)
                          ? "Notifications muted — click to unmute"
                          : "Notifying you about new posts — click to mute"}
                        className="cursor-pointer bg-transparent border-none p-0 ml-auto"
                        style={{ fontSize: 12, opacity: myMutes.has(selectedCommunity.id) ? 0.5 : 0.9, lineHeight: 1 }}
                      >
                        {myMutes.has(selectedCommunity.id) ? <Icon name="bell-off" size={14} /> : <Icon name="bell" size={14} />}
                      </button>
                    )}
                  </p>
                  <div className="flex items-center gap-2.5">
                    <span
                      className="flex items-center justify-center shrink-0 overflow-hidden"
                      style={{ width: 32, height: 32, borderRadius: 10, background: selectedCommunity.color, color: "#fff", fontSize: 14, fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700 }}
                    >
                      {selectedCommunity.avatar_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={selectedCommunity.avatar_url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                      ) : (
                        selectedCommunity.name.charAt(0).toUpperCase()
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[13.5px] truncate" style={{ color: "#eeeef5", fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700 }}>
                        {selectedCommunity.is_private && <Icon name="lock" size={11} style={{ marginRight: 4 }} />}
                        {selectedCommunity.name}
                      </span>
                      <span className="block text-[10px]" style={{ color: "rgba(238,238,245,0.5)", marginTop: 1 }}>
                        {selectedCommunity.is_private && !selectedCommunity.joined
                          ? "Private"
                          : `${memberLabel(selectedCommunity)}${selectedCommunity.is_private ? " · private" : " · public"}`}
                      </span>
                    </span>
                  </div>
                  {selectedCommunity.description && (() => {
                    /* Clamp long descriptions to three lines; a Read-more
                       toggle reveals the rest in place. */
                    const long = selectedCommunity.description.length > 130;
                    return (
                      <>
                        <p className="m-0 text-[11.5px]" style={{
                          marginTop: 10, color: "rgba(238,238,245,0.62)", lineHeight: 1.6,
                          ...(long && !aboutExpanded
                            ? {
                                display: "-webkit-box",
                                WebkitLineClamp: 3,
                                WebkitBoxOrient: "vertical" as const,
                                overflow: "hidden",
                              }
                            : {}),
                        }}>
                          {selectedCommunity.description}
                        </p>
                        {long && (
                          <button
                            onClick={() => setAboutExpanded((v) => !v)}
                            className="cursor-pointer bg-transparent border-none p-0 text-[10.5px] font-semibold"
                            style={{
                              marginTop: 7, color: "#e2b96b", fontFamily: "inherit",
                              letterSpacing: "0.02em",
                              transition: "filter 0.15s ease",
                            }}
                            onMouseEnter={(e) => { e.currentTarget.style.filter = "brightness(1.2)"; }}
                            onMouseLeave={(e) => { e.currentTarget.style.filter = ""; }}
                          >
                            {aboutExpanded ? "Show less ▴" : "Read more ▾"}
                          </button>
                        )}
                      </>
                    );
                  })()}

                  {/* the board's mod team — online first, with a live count */}
                  {railMods.length > 0 && (() => {
                    const onlineCount = railMods.filter((m) => presence.has(m.user_id)).length;
                    const sorted = [...railMods].sort((a, b) =>
                      (presence.has(b.user_id) ? 1 : 0) - (presence.has(a.user_id) ? 1 : 0));
                    return (
                    <>
                      {selectedCommunity.joined && (!selectedCommunity.is_private || isMod) && (
                        <button
                          type="button"
                          onClick={() => setInviteOpen(true)}
                          className="cursor-pointer inline-flex items-center gap-1.5"
                          style={{ marginTop: 10, fontFamily: "inherit", fontSize: 12, fontWeight: 600, padding: "7px 12px", borderRadius: 999, background: "#000", border: "var(--edge-strong)", color: "#e8e8ee" }}
                        >
                          <Icon name="user-plus" size={13} /> Invite friends
                        </button>
                      )}
                      <div style={{ height: 1, background: "#000", margin: "12px 0 10px" }} />
                      <p className="m-0 text-[13px] font-semibold flex items-center gap-1.5" style={{ color: "rgba(238,238,245,0.78)", marginBottom: 8 }}>
                        Moderators
                        {onlineCount > 0 && (
                          <span className="inline-flex items-center gap-1" style={{ color: "#00b894" }}>
                            <span style={{ width: 5, height: 5, borderRadius: "50%", background: "#00b894", boxShadow: "0 0 5px rgba(0,184,148,0.7)" }} />
                            {onlineCount} ONLINE
                          </span>
                        )}
                      </p>
                      {sorted.map((m) => {
                        const online = presence.has(m.user_id);
                        return (
                          <div
                            key={m.user_id}
                            className="flex items-center gap-2 cursor-pointer"
                            style={{ padding: "3px 0" }}
                            onClick={(e) => {
                              if (m.user?.username) {
                                openUserMenu({ x: e.clientX, y: e.clientY }, { userId: m.user_id, username: m.user.username });
                              }
                            }}
                          >
                            <UserAvatar size={20} username={m.user?.username ?? "?"} avatarUrl={m.user?.avatar_url ?? null} seed={m.user_id} />
                            <span className="flex-1 min-w-0 truncate text-[11.5px]" style={{ color: "rgba(238,238,245,0.8)" }}>
                              {m.user?.display_name?.trim() || `@${m.user?.username ?? "unknown"}`}
                              <VerifiedMark id={m.user_id} username={m.user?.username} />
                              {m.role === "owner" && (
                                <span className="text-[8.5px] font-bold ml-1.5" style={{ color: "#e2b96b", letterSpacing: "0.04em" }}>OWNER</span>
                              )}
                            </span>
                            <span
                              title={online ? "Active now" : "Offline"}
                              style={{
                                width: 7, height: 7, borderRadius: "50%", flexShrink: 0,
                                background: online ? "#00b894" : "rgba(238,238,245,0.18)",
                                boxShadow: online ? "0 0 6px rgba(0,184,148,0.6)" : "none",
                              }}
                            />
                          </div>
                        );
                      })}
                    </>
                    );
                  })()}
                </div>
              </div>
            )}
            {/* quick filter over the community lists */}
            {communities.length > 3 && (
              <input
                value={railQuery}
                onChange={(e) => setRailQuery(e.target.value)}
                placeholder="Find a community…"
                className="w-full mb-1"
                style={{ ...inputStyle, padding: "7px 12px", fontSize: 12, borderRadius: 10 }}
              />
            )}
            {(() => {
              const q = railQuery.trim().toLowerCase();
              const match = (c: Community) => !q || c.name.toLowerCase().includes(q);
              /* u/ boards live on profiles, not in the directory. */
              const joined = communities
                .filter((c) => c.kind !== "profile" && c.joined && !c.blocked && match(c))
                .sort((a, b) => Number(b.favorite) - Number(a.favorite));
              const discover = communities.filter((c) => c.kind !== "profile" && !c.joined && !c.blocked && match(c));
              const row = (c: Community) => (
                <div
                  key={c.id}
                  className="flex items-center gap-2 mb-1 px-3.5 py-2 cursor-pointer"
                  style={{
                    borderRadius: 10,
                    background: selected === c.id ? "rgba(255,255,255,0.07)" : "transparent",
                  }}
                  onClick={() => { setSelected(c.id); setOpenPost(null); }}
                >
                  <span
                    className="flex items-center justify-center shrink-0 overflow-hidden"
                    style={{ width: 26, height: 26, borderRadius: 8, background: c.color, color: "#fff", fontSize: 12, fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700 }}
                  >
                    {c.avatar_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={c.avatar_url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                    ) : (
                      c.name.charAt(0).toUpperCase()
                    )}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[12.5px] truncate" style={{ color: "#eeeef5" }}>
                      {c.is_private && <Icon name="lock" size={12} title="Private community" style={{ marginRight: 3 }} />}
                      {c.name}
                    </span>
                    <span className="block text-[12px]" style={{ color: "rgba(238,238,245,0.55)" }}>
                      {memberLabel(c)}
                    </span>
                  </span>
                  {c.joined && (
                    <button
                      onClick={(e) => { e.stopPropagation(); toggleFavorite(c); }}
                      title={c.favorite ? "Remove bookmark" : "Bookmark this community"}
                      aria-label={c.favorite ? "Remove bookmark" : "Bookmark this community"}
                      className="cursor-pointer shrink-0 flex items-center justify-center border-none bg-transparent"
                      style={{ width: 22, height: 22, color: c.favorite ? "#e2b96b" : "rgba(238,238,245,0.5)", padding: 0 }}
                    >
                      <Icon name="bookmark" size={14} style={{ fill: c.favorite ? "currentColor" : "none" }} />
                    </button>
                  )}
                  {/* Membership needs no badge here — boards you've joined
                      simply lose the Join button (leave via the board's
                      own controls). */}
                  {!c.joined && (
                    <button
                      onClick={(e) => { e.stopPropagation(); toggleJoin(c); }}
                      className="cursor-pointer text-[10px] px-2 py-1 rounded-md shrink-0"
                      style={
                        c.requested
                          ? { background: "transparent", border: "0.5px solid rgba(226,185,107,0.35)", color: "#e2b96b", fontFamily: "inherit" }
                          : { ...btnBlue, borderRadius: 6 }
                      }
                    >
                      {c.requested ? "Pending" : c.is_private ? "Request" : "Join"}
                    </button>
                  )}
                </div>
              );
              /* Headings in sentence case, as the feed's sidebar has them. */
              const sectionTitle = (label: string) => (
                <h2 className="m-0 mt-4 mb-1.5 px-3.5 text-[13px] font-semibold" style={{ color: "rgba(238,238,245,0.78)", lineHeight: "18px" }}>
                  {label}
                </h2>
              );
              return (
                <>
                  {joined.length > 0 && (
                    <>
                      {sectionTitle("Your communities")}
                      {joined.map(row)}
                    </>
                  )}
                  {discover.length > 0 && (
                    <>
                      {sectionTitle(joined.length > 0 ? "DISCOVER" : "COMMUNITIES")}
                      {discover.map(row)}
                    </>
                  )}
                  {communities.length === 0 && (
                    <p className="px-3.5 text-[11px]" style={{ color: "rgba(238,238,245,0.5)" }}>
                      No communities yet — create the first one.
                    </p>
                  )}
                  {/* Two rail sections — LIVE (joinable) above SCHEDULED
                      (informational); each hidden entirely when empty. */}
                  {(() => {
                    const railInner = (d: RailDebate, live: boolean) => (
                      <>
                        <span className="flex items-center gap-1.5 text-[10px]" style={{ color: live ? "#e84040" : "#e2b96b" }}>
                          <span
                            className="inline-block shrink-0"
                            style={{ width: 8, height: 8, borderRadius: 3, background: d.community_color }}
                          />
                          <span className="truncate" style={{ color: "rgba(238,238,245,0.5)" }}>{d.community_name}</span>
                          <span className="ml-auto shrink-0">
                            {live ? <><span className="feed-live-dot" aria-hidden="true" style={{ marginRight: 5 }} /> LIVE — join</> : fmtWhen(d.scheduled_start)}
                          </span>
                        </span>
                        <span className="block mt-0.5 text-[11.5px] leading-snug" style={{
                          color: "rgba(238,238,245,0.88)",
                          display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
                        }}>
                          {d.motion}
                        </span>
                      </>
                    );
                    const liveRail = railDebates.filter((d) => d.status === "live");
                    const schedRail = railDebates.filter((d) => d.status !== "live");
                    return (
                      <>
                        {liveRail.length > 0 && (
                          <>
                            {sectionTitle("Live discussions")}
                            {liveRail.map((d) => (
                              <a
                                key={d.id}
                                href={`/agora/${d.id}`}
                                className="block mb-1 px-3.5 py-2 no-underline"
                                style={{ borderRadius: 10, background: "#000", border: "var(--edge)" }}
                              >
                                {railInner(d, true)}
                              </a>
                            ))}
                          </>
                        )}
                        {schedRail.length > 0 && (
                          <>
                            {sectionTitle("Scheduled discussions")}
                            {schedRail.map((d) => (
                              <div
                                key={d.id}
                                className="block mb-1 px-3.5 py-2"
                                title="Joining opens when the discussion starts"
                                style={{ borderRadius: 10, background: "#000", border: "var(--edge)", cursor: "default" }}
                              >
                                {railInner(d, false)}
                              </div>
                            ))}
                          </>
                        )}
                      </>
                    );
                  })()}

                  {/* Community Bookmarks — mod-curated links, pill buttons;
                      groups expand into their links. */}
                  {selectedCommunity && selectedCommunity.bookmarks.length > 0 && (
                    <>
                      {sectionTitle("Community bookmarks")}
                      <div className="flex flex-col gap-2 mb-4">
                        {selectedCommunity.bookmarks.map((b) => {
                          const pill: React.CSSProperties = {
                            display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                            width: "100%", padding: "10px 14px", borderRadius: 999,
                            background: "#000", border: "var(--edge)",
                            color: "#eeeef5", fontSize: 13, fontWeight: 600, fontFamily: "inherit",
                            textDecoration: "none", cursor: "pointer",
                          };
                          if (!isGroup(b)) {
                            return (
                              <a key={b.label} href={b.url} target="_blank" rel="noopener noreferrer nofollow" style={pill}>
                                {b.label}
                              </a>
                            );
                          }
                          const open = openBookmarkGroup === b.label;
                          return (
                            <div key={b.label}>
                              <button
                                onClick={() => setOpenBookmarkGroup(open ? null : b.label)}
                                aria-expanded={open}
                                style={pill}
                              >
                                {b.label}
                                <Icon name="chevron-down" size={12} style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s" }} />
                              </button>
                              {open && (
                                <div className="flex flex-col gap-1.5 mt-1.5 px-1">
                                  {b.items.map((it) => (
                                    <a
                                      key={it.url}
                                      href={it.url}
                                      target="_blank"
                                      rel="noopener noreferrer nofollow"
                                      style={{ ...pill, padding: "8px 12px", fontSize: 12, fontWeight: 500, background: "rgba(255,255,255,0.035)" }}
                                    >
                                      {it.label} ↗
                                    </a>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {/* community rules — anchored at the very bottom of the
                      rail for the board currently open */}
                  {selectedCommunity?.rules && (
                    <>
                      {sectionTitle(`${selectedCommunity.name.toUpperCase()} RULES`)}
                      {(() => {
                        /* Compact preview — the first three rules; a toggle
                           reveals the full list, mirroring the About card. */
                        const allRules = selectedCommunity.rules.split("\n").filter((r) => r.trim());
                        const shown = rulesExpanded ? allRules : allRules.slice(0, 3);
                        return (
                          <div className="px-3 mb-1" style={{
                            borderRadius: 10,
                            background: "#000",
                            border: "var(--edge)",
                            paddingTop: 9, paddingBottom: 10,
                          }}>
                            {shown.map((r, i) => (
                              <p key={i} className="m-0 text-[10.5px]" style={{
                                color: "rgba(238,238,245,0.65)", lineHeight: 1.5,
                                marginTop: i === 0 ? 0 : 5,
                              }}>
                                <span style={{ color: "#e2b96b", marginRight: 6, fontWeight: 700, fontSize: 9.5 }}>{i + 1}</span>
                                {r.trim()}
                              </p>
                            ))}
                            {allRules.length > 3 && (
                              <button
                                onClick={() => setRulesExpanded((v) => !v)}
                                className="cursor-pointer bg-transparent border-none p-0 text-[10px] font-semibold"
                                style={{
                                  marginTop: 7, color: "#e2b96b", fontFamily: "inherit",
                                  letterSpacing: "0.02em",
                                  transition: "filter 0.15s ease",
                                }}
                                onMouseEnter={(e) => { e.currentTarget.style.filter = "brightness(1.2)"; }}
                                onMouseLeave={(e) => { e.currentTarget.style.filter = ""; }}
                              >
                                {rulesExpanded ? "Show less ▴" : `Show all ${allRules.length} rules ▾`}
                              </button>
                            )}
                          </div>
                        );
                      })()}
                    </>
                  )}
                </>
              );
            })()}
          </nav>
          )}

          {/* main column */}
          <main className="flex-1 min-w-0 w-full max-w-[960px] cm-main">

            {openPost ? (
              /* ── post detail ── */
              <div>
                {/* (the header's Back pill handles navigation) */}
                {tw ? renderTweet(openPost) : (
                <div
                  className="p-4 mb-4 flex gap-3"
                  style={card}
                  onPointerDown={(e) => pressPost.onPointerDown(e, openPost)}
                  onPointerMove={pressPost.onPointerMove}
                  onPointerUp={pressPost.onPointerUp}
                  onPointerCancel={pressPost.onPointerCancel}
                  onContextMenu={(e) => { if (pressPost.lastPointerType() !== "mouse") e.preventDefault(); }}
                  onClickCapture={(e) => { if (pressPost.consumeClick()) { e.preventDefault(); e.stopPropagation(); } }}
                >
                  <VoteBox post={openPost} onVote={vote} size={14} />
                  <div className="flex-1 min-w-0">
                    <p className="m-0 text-[11px] flex items-center gap-1.5 flex-wrap" style={{ color: "rgba(238,238,245,0.5)" }}>
                      <span className="inline-flex items-center gap-1">
                        <span
                          onClick={() => { const cid = openPost.community_id; closePostDetail(); setSelected(cid); }}
                          className="cursor-pointer"
                          title={`Go to ${openPost.community_name}`}
                          style={{ color: "#e2b96b", textDecoration: "underline dotted rgba(226,185,107,0.4)", textUnderlineOffset: 2 }}
                        >
                          {openPost.community_name}
                        </span>
                        <span>·</span>
                        {authorSpan(openPost.author_id, openPost.author_username, openPost.author_display_name)}
                        <span>·</span>
                        <span>{timeAgo(openPost.created_at)}</span>
                        {openPost.edited_at && <><span>·</span><span title={`Edited ${timeAgo(openPost.edited_at)}`}>edited</span></>}
                      </span>
                      <RoleBadge role={openPost.author_role} />
                      {openPost.is_repost && <span className="inline-flex items-center gap-1" style={{ color: "#e2b96b" }}><Icon name="repeat" size={12} /> repost</span>}
                      {openPost.pinned_at && <PinnedBadge />}
                      {openPost.tag_name && <TagChip name={openPost.tag_name} color={openPost.tag_color} />}
                    </p>
                    <h2 className="m-0 mt-1 text-[17px]" style={{ color: "#eeeef5", fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700 }}>
                      <RichText text={openPost.title} inline />
                    </h2>
                    {stripClipLink(openPost.body) && (
                      <div className="mt-2 text-[13px] leading-relaxed" style={{ color: "rgba(238,238,245,0.85)" }}>
                        <RichText text={stripClipLink(openPost.body)} />
                      </div>
                    )}
                    {/* Replay threads get the VOD player inline — the
                        component no-ops for every ordinary post. */}
                    <ReplayEmbed postId={openPost.id} />
                    {/* Posts sharing a clip link embed the clip the same way. */}
                    <ClipEmbed post={openPost} />
                    {/* A conversation attached by a verified author: queue in here. */}
                    <PostTopicQueue postId={openPost.id} />
                    {openPost.image_url && (
                      <button type="button" onClick={(e) => { e.stopPropagation(); if (openPost.image_url) openImage(largeGif(openPost.image_url)); }} aria-label="Open image" style={{ display: "block", padding: 0, border: "none", background: "none", cursor: "zoom-in", marginTop: 8, maxWidth: "100%" }}>
                        {/* Full-size GIFs; tall pictures up to just over half the
                            screen, as a personal post's (post-tweet.css). */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={largeGif(openPost.image_url)} alt={pictureAlt(openPost.title)} className="rounded-xl"
                          onError={(e) => { if (openPost.image_url && e.currentTarget.src !== openPost.image_url) e.currentTarget.src = openPost.image_url; }}
                          style={{ maxWidth: "100%", maxHeight: "min(56vh, 600px)", display: "block" }} />
                      </button>
                    )}
                    {repostEmbed(openPost)}
                    <div style={{ marginTop: 16 }}>{postActions(openPost, true)}</div>
                  </div>
                </div>
                )}

                {/* comment composer — media/emoji live in the editor toolbar; only
                    the submit button sits beside the box, bottom-aligned. */}
                <div className="cm-composer-inline mb-4">
                  <div className="flex gap-2 items-end cm-composer-row">
                    <span className="relative flex-1 min-w-0">
                      <RichEditor
                        ref={commentInputRef}
                        compact
                        value={commentText}
                        onChange={setCommentText}
                        placeholder={tw
                          ? (userId ? "Post your reply" : "Sign in to reply")
                          : userId ? (coarse ? "Add a comment…" : "Add a comment… (@ to mention, ⌘↩ to send)") : "Sign in to comment"}
                        onSubmit={() => submitComment(null, commentText, commentImage, commentGifUrl)}
                        mentions={!!userId}
                        onFocus={() => { if (!userId) window.location.href = "/login"; }}
                        onImage={() => commentImageInputRef.current?.click()}
                        onGif={giphyEnabled ? () => setGifPickerFor(gifPickerFor === "comment" ? null : "comment") : undefined}
                        onEmoji={() => setEmojiFor(emojiFor === "comment" ? null : "comment")}
                        trailing={
                          <span className="relative inline-block cm-popover-host" style={{ alignSelf: "stretch" }}>
                            {emojiFor === "comment" && (
                              <EmojiPicker
                                onPick={(e) => commentInputRef.current?.insertText(e)}
                                onClose={() => setEmojiFor(null)}
                              />
                            )}
                            {gifPickerFor === "comment" && (
                              <GifPicker
                                onPick={(u) => { setCommentGifUrl(u); pickCommentImage(null); setGifPickerFor(null); }}
                                onClose={() => setGifPickerFor(null)}
                              />
                            )}
                          </span>
                        }
                      />
                      <input ref={commentImageInputRef} type="file" accept="image/*" className="hidden"
                        onChange={(e) => { pickCommentImage(e.target.files?.[0] ?? null); setCommentGifUrl(null); e.target.value = ""; }} />
                    </span>
                    <button
                      onClick={() => submitComment(null, commentText, commentImage, commentGifUrl)}
                      disabled={busy || !commentText.trim()}
                      className="cm-send cursor-pointer text-[12.5px] shrink-0 off-solid disabled:cursor-default"
                      style={{ ...btnBlue, height: 36, borderRadius: 999, padding: "0 18px", fontWeight: 600 }}
                    >
                      {tw ? "Reply" : "Comment"}
                    </button>
                  </div>
                  {commentImagePreview && (
                    <span className="inline-flex items-center gap-2 mt-1.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={commentImagePreview} alt="" className="rounded" style={{ height: 40 }} />
                      <button onClick={() => pickCommentImage(null)}
                        className="cursor-pointer bg-transparent border-none p-0 text-[11px]" style={{ color: "rgba(238,238,245,0.5)" }}>
                        remove
                      </button>
                    </span>
                  )}
                  {commentGifUrl && (
                    <span className="inline-flex items-center gap-2 mt-1.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={commentGifUrl} alt="" className="rounded" style={{ height: 40 }} />
                      <button onClick={() => setCommentGifUrl(null)}
                        className="cursor-pointer bg-transparent border-none p-0 text-[11px]" style={{ color: "rgba(238,238,245,0.5)" }}>
                        remove
                      </button>
                    </span>
                  )}
                </div>

                {/* comments */}
                {commentTree.roots.length > 0 && (
                  <div className="flex items-center gap-2 mb-3 cm-comments-head">
                    <span className="text-[12px]" style={{ color: "rgba(238,238,245,0.5)", fontWeight: 600 }}>
                      {(() => { const n = comments.length; return tw ? `${n} repl${n === 1 ? "y" : "ies"}` : `${n} comment${n === 1 ? "" : "s"}`; })()}
                    </span>
                    <span className="ml-auto flex items-center gap-1.5">
                    {(["top", "new"] as const).map((cs) => (
                      <button
                        key={cs}
                        onClick={() => setCommentSort(cs)}
                        className="cursor-pointer text-[11px] px-2.5 py-1 rounded-full"
                        style={{
                          background: commentSort === cs ? "rgba(255,255,255,0.1)" : "transparent",
                          border: commentSort === cs ? "0.5px solid rgba(255,255,255,0.22)" : "var(--edge)",
                          color: commentSort === cs ? "#eeeef5" : "rgba(238,238,245,0.5)",
                          fontFamily: "inherit",
                        }}
                      >
                        {cs === "top" ? "Top" : "New"}
                      </button>
                    ))}
                    </span>
                  </div>
                )}
                {commentTree.roots.length === 0 && commentsLoading ? (
                  <div className="cm-comments-loading" role="status" aria-label="Loading comments">
                    <span className="cm-spinner" />
                  </div>
                ) : commentTree.roots.length === 0 ? (
                  <p className="text-[12px] text-center py-6" style={{ color: "rgba(238,238,245,0.5)" }}>
                    {tw ? "No replies yet." : "No comments yet — start the discussion."}
                  </p>
                ) : (
                  <div className="cm-thread">
                    {commentTree.roots.map((root) => renderThread(root, 0))}
                  </div>
                )}

                {/* pagination — appears whenever a full page of threads came back */}
                {hasMoreComments && commentTree.roots.length > 0 && (
                  <button
                    onClick={loadMoreComments}
                    disabled={loadingMoreComments}
                    className="block w-full cursor-pointer text-[12px] py-2.5 rounded-xl"
                    style={{ ...btnGhost, opacity: loadingMoreComments ? 0.6 : 1, marginTop: 14 }}
                  >
                    {loadingMoreComments ? "Loading…" : "Load more comments"}
                  </button>
                )}
                <div className="cm-dock-spacer" aria-hidden="true" />
              </div>
            ) : awaitingPost ? (
              /* ── a post on its way: its shape, not the list ── */
              <div className="tw-post cm-post-sk" role="status" aria-label="Loading the post">
                <div className="tw-post-head">
                  <span className="post-sk" style={{ width: 44, height: 44, borderRadius: 999, flexShrink: 0 }} />
                  <span className="tw-post-who">
                    <span className="post-sk post-sk-line" style={{ width: 140 }} />
                    <span className="post-sk post-sk-line" style={{ width: 90, marginBottom: 0 }} />
                  </span>
                </div>
                <span className="post-sk post-sk-line" style={{ width: "78%", height: 16, marginTop: 18 }} />
                <span className="post-sk post-sk-line" style={{ width: "92%" }} />
                <span className="post-sk post-sk-line" style={{ width: "60%" }} />
                <span className="post-sk post-sk-line" style={{ width: 150, marginTop: 14, marginBottom: 14 }} />
              </div>
            ) : (
              /* ── feed ── */
              <div>
                {/* community header — Reddit-style banner card */}
                {selectedCommunity && (<>
                  <div className="mb-3 overflow-hidden" style={card}>
                    {/* banner: custom image when set, else the community color.
                        Mods get a pencil (and ✕ when a custom image is set)
                        that fades in on hover anywhere over the banner. */}
                    <div className="group relative">
                      {selectedCommunity.banner_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={selectedCommunity.banner_url}
                          alt=""
                          style={{ width: "100%", height: 140, objectFit: "cover", display: "block" }}
                        />
                      ) : (
                        <div
                          style={{
                            height: 140,
                            background: `linear-gradient(120deg, ${selectedCommunity.color} 0%, ${selectedCommunity.color}55 45%, rgba(18,18,24,0) 100%)`,
                          }}
                        />
                      )}
                      {isMod && (
                        <span className="absolute flex items-center gap-1.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity cm-brand-tools"
                          style={{ right: 10, bottom: 10 }}>
                          {selectedCommunity.banner_url && (
                            <button
                              onClick={() => setBranding("banner", null)}
                              disabled={brandingBusy !== null}
                              title="Remove banner"
                              className="cursor-pointer flex items-center justify-center"
                              style={{
                                width: 28, height: 28, borderRadius: "50%", fontSize: 12,
                                background: "rgba(0,0,0,0.7)", border: "0.5px solid rgba(255,255,255,0.25)",
                                color: "rgba(238,238,245,0.88)",
                              }}
                            >
                              <Icon name="x" size={12} />
                            </button>
                          )}
                          <label
                            title={selectedCommunity.banner_url ? "Change banner" : "Upload a banner"}
                            className="cursor-pointer flex items-center justify-center"
                            style={{
                              width: 28, height: 28, borderRadius: "50%", fontSize: 13,
                              background: "rgba(0,0,0,0.7)", border: "0.5px solid rgba(255,255,255,0.25)",
                            }}
                          >
                            {brandingBusy === "banner" ? "…" : <Icon name="pencil" size={13} />}
                            <input type="file" accept="image/*" className="hidden" disabled={brandingBusy !== null}
                              onChange={(e) => { const f = e.target.files?.[0]; if (f) setBranding("banner", f); e.target.value = ""; }} />
                          </label>
                        </span>
                      )}
                    </div>
                    <div className="px-5 pb-5 cm-board-head">
                    {/* Identity row: avatar flush left straddling the banner
                        edge, name beside it; actions (incl. the ⋯ menu)
                        float on the right just under the banner. */}
                    <div className="flex items-start gap-4 flex-wrap">
                      <span
                        className="group relative flex items-center justify-center shrink-0"
                        style={{
                          width: 76, height: 76, borderRadius: 20, background: selectedCommunity.color,
                          color: "#fff", fontSize: 30, fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700,
                          border: "3px solid #000",
                          marginTop: -41,
                        }}
                      >
                        <span className="flex items-center justify-center overflow-hidden"
                          style={{ width: "100%", height: "100%", borderRadius: 17 }}>
                          {selectedCommunity.avatar_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={selectedCommunity.avatar_url} alt=""
                              style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                          ) : (
                            selectedCommunity.name.charAt(0).toUpperCase()
                          )}
                        </span>
                        {isMod && (
                          <span className="absolute flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity cm-brand-tools"
                            style={{ right: -4, bottom: -4 }}>
                            {selectedCommunity.avatar_url && (
                              <button
                                onClick={() => setBranding("avatar", null)}
                                disabled={brandingBusy !== null}
                                title="Remove picture"
                                className="cursor-pointer flex items-center justify-center"
                                style={{
                                  width: 22, height: 22, borderRadius: "50%", fontSize: 10,
                                  background: "rgba(0,0,0,0.9)", border: "0.5px solid rgba(255,255,255,0.25)",
                                  color: "rgba(238,238,245,0.88)",
                                }}
                              >
                                <Icon name="x" size={12} />
                              </button>
                            )}
                            <label
                              title={selectedCommunity.avatar_url ? "Change picture" : "Upload a picture"}
                              className="cursor-pointer flex items-center justify-center"
                              style={{
                                width: 22, height: 22, borderRadius: "50%", fontSize: 10,
                                background: "rgba(0,0,0,0.9)", border: "0.5px solid rgba(255,255,255,0.25)",
                              }}
                            >
                              {brandingBusy === "avatar" ? "…" : <Icon name="pencil" size={13} />}
                              <input type="file" accept="image/*" className="hidden" disabled={brandingBusy !== null}
                                onChange={(e) => { const f = e.target.files?.[0]; if (f) setBranding("avatar", f); e.target.value = ""; }} />
                            </label>
                          </span>
                        )}
                      </span>
                      {/* identity cluster: name and stats beside the avatar,
                          lifted off the row's bottom edge */}
                      <span className="flex-1 min-w-0 cm-board-identity" style={{ paddingTop: 6, paddingBottom: 12, minWidth: 200 }}>
                        <span className="block text-[21px]" style={{ color: "#eeeef5", fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.15 }}>
                          {selectedCommunity.is_private && <Icon name="lock" size={16} title="Private community" style={{ marginRight: 5 }} />}
                          {selectedCommunity.name}
                        </span>
                        <span className="block text-[11px]" style={{ color: "rgba(238,238,245,0.5)", marginTop: 3, letterSpacing: "0.01em" }}>
                          {selectedCommunity.is_private && !selectedCommunity.joined
                            ? "Private"
                            : `${memberLabel(selectedCommunity)}${selectedCommunity.is_private ? " · private" : " · public"}`}
                          {selectedCommunity.my_role && ` · you're ${selectedCommunity.my_role === "owner" ? "the owner" : selectedCommunity.my_role === "moderator" ? "a moderator" : "a member"}`}
                        </span>
                      </span>

                      {/* right column — action pills hovering between the
                          banner edge and the content, description beneath
                          them, all clear of the card border */}
                      <span className="flex flex-col items-end gap-2 ml-auto" style={{ paddingTop: 10, maxWidth: "46ch" }}>
                      <span className="flex items-center gap-2 flex-wrap justify-end">
                        {/* community discussions are a mod privilege — the
                            RPC enforces this server-side too */}
                        {isMod && onStartDiscussion && (
                          <button
                            onClick={() => onStartDiscussion(selectedCommunity.id, selectedCommunity.name)}
                            onMouseEnter={liftIn} onMouseLeave={liftOut}
                            style={pillGold}
                          >
                            <Icon name="mic" size={13} /> Start a discussion
                          </button>
                        )}
                        {/* Members see no badge in the header — Leave lives in
                            the ⋯ menu; the pill only exists to get you in. */}
                        {!selectedCommunity.joined && selectedCommunity.kind !== "profile" && (
                          <button
                            onClick={() => toggleJoin(selectedCommunity)}
                            onMouseEnter={liftIn} onMouseLeave={liftOut}
                            style={selectedCommunity.requested ? pillAmber : pillBlue}
                          >
                            {selectedCommunity.requested ? "Pending" : selectedCommunity.is_private ? "Request to join" : "Join"}
                          </button>
                        )}
                        {selectedCommunity.joined && (!selectedCommunity.is_private || isMod) && (
                          <button
                            onClick={() => setInviteOpen(true)}
                            onMouseEnter={liftIn} onMouseLeave={liftOut}
                            style={{ ...pillBase, background: "#000", border: "var(--edge-strong)", color: "#e8e8ee" }}
                          >
                            <Icon name="user-plus" size={13} /> Invite
                          </button>
                        )}
                        {isMod && (
                          <button
                            onClick={() => setModOpen((v) => !v)}
                            onMouseEnter={liftIn} onMouseLeave={liftOut}
                            style={pillBlue}
                          >
                            {modOpen ? "Close mod tools" : <><Icon name="shield" size={13} /> Mod tools{joinRequests.length ? ` (${joinRequests.length})` : ""}</>}
                          </button>
                        )}
                        {/* ⋯ community options — copy link / mute / leave / block */}
                        <button
                          onClick={(e) => {
                            const r = e.currentTarget.getBoundingClientRect();
                            /* Right-align the 226px-wide menu to the button,
                               clamped to the viewport — computed from left so
                               it doesn't depend on window.innerWidth. */
                            setBoardMenuAt((o) => (o ? null : { top: r.bottom + 6, left: Math.max(8, r.right - 226) }));
                          }}
                          title="Community options"
                          aria-label="Community options"
                          className="cursor-pointer flex items-center justify-center"
                          style={{
                            background: "transparent", border: "none", padding: 4,
                            color: boardMenuAt ? "#eeeef5" : "rgba(238,238,245,0.62)",
                            transition: "color 0.15s ease",
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.color = "#eeeef5"; }}
                          onMouseLeave={(e) => { e.currentTarget.style.color = boardMenuAt ? "#eeeef5" : "rgba(238,238,245,0.62)"; }}
                        >
                          <Icon name="more-horizontal" size={20} />
                        </button>
                        {inviteOpen && typeof document !== "undefined" && createPortal(
                          <div
                            className="fixed inset-0 z-[1200] flex items-center justify-center p-5 crm-overlay"
                            style={{ background: "rgba(0,0,0,0.82)" }}
                            onClick={() => setInviteOpen(false)}
                          >
                            <div
                              role="dialog"
                              aria-label="Invite friends"
                              className="w-full"
                              style={{ maxWidth: 440, background: "#000", border: "var(--edge)", borderRadius: 20, padding: "20px 24px 22px", boxShadow: "0 24px 80px rgba(0,0,0,0.6)" }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="flex items-center justify-between" style={{ marginBottom: 12 }}>
                                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, letterSpacing: "-0.02em", color: "#f5f5f0" }}>Invite friends</h2>
                                <button type="button" onClick={() => setInviteOpen(false)} aria-label="Close" className="cursor-pointer inline-flex items-center justify-center" style={{ width: 28, height: 28, borderRadius: 8, color: "rgba(238,238,245,0.6)", background: "#000", border: "var(--edge-strong)" }}>
                                  <Icon name="x" size={14} />
                                </button>
                              </div>
                              <InviteFriends communityId={selectedCommunity.id} communityName={selectedCommunity.name} isPrivate={selectedCommunity.is_private} />
                            </div>
                          </div>,
                          document.body
                        )}
                        {boardMenuAt && typeof document !== "undefined" && createPortal(
                          (() => {
                            const c = selectedCommunity;
                            const isOwner = c.my_role === "owner";
                            const item = (icon: IconName, label: string, onClick: () => void, danger?: boolean) => (
                              <button
                                key={label}
                                onClick={() => { setBoardMenuAt(null); onClick(); }}
                                className="w-full flex items-center gap-2.5 cursor-pointer text-left"
                                style={{
                                  padding: "9px 11px", borderRadius: 8, background: "transparent",
                                  border: "none", color: danger ? "#f08a8a" : "rgba(238,238,245,0.92)",
                                  fontFamily: "'DM Sans', sans-serif", fontSize: 12.5,
                                }}
                                onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(255,255,255,0.06)"; }}
                                onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
                              >
                                <Icon name={icon} size={14} /> {label}
                              </button>
                            );
                            return (
                              <>
                                <div className="fixed inset-0" style={{ zIndex: 998 }} onClick={() => setBoardMenuAt(null)} />
                                <div
                                  className="fixed flex flex-col"
                                  style={{
                                    top: boardMenuAt.top, left: boardMenuAt.left, minWidth: 214, zIndex: 999,
                                    background: "#000", backdropFilter: "blur(20px)",
                                    WebkitBackdropFilter: "blur(20px)",
                                    border: "0.5px solid rgba(255,255,255,0.12)", borderRadius: 12,
                                    boxShadow: "0 16px 48px rgba(0,0,0,0.5)", padding: 6, gap: 1,
                                  }}
                                >
                                  {item("link", "Copy link", () => {
                                    const url = `${window.location.origin}${pathFor.community(communitySlug(c, communities))}`;
                                    navigator.clipboard.writeText(url).catch(() => {});
                                  })}
                                  {c.joined && item(
                                    myMutes.has(c.id) ? "bell" : "bell-off",
                                    myMutes.has(c.id) ? "Unmute notifications" : "Mute notifications",
                                    () => toggleMute(c.id),
                                  )}
                                  {c.joined && !isOwner && item("log-out", "Leave community", () => toggleJoin(c), true)}
                                  {!isOwner && item(
                                    "ban",
                                    c.blocked ? "Unblock community" : "Block community",
                                    () => toggleBlock(c),
                                    !c.blocked,
                                  )}
                                </div>
                              </>
                            );
                          })(),
                          document.body,
                        )}
                      </span>
                      </span>
                    </div>

                    </div>
                  </div>

                    {/* mod panel — floats on the page itself (not inside the
                        frosted header card) so the starfield shows through;
                        each sub-panel carries its own dark translucent
                        surface, deliberately unblurred. */}
                    {modOpen && isMod && (() => {
                      const panel: React.CSSProperties = {
                        background: "rgba(0,0,0,0.55)",
                        border: "var(--edge)",
                        borderRadius: 12,
                        padding: "12px 14px",
                      };
                      const panelLabel = (label: string) => (
                        <h3 className="m-0 mb-2 text-[13px] font-semibold" style={{ color: "rgba(238,238,245,0.78)" }}>
                          {label}
                        </h3>
                      );
                      const activePill = (uid: string) => {
                        const online = presence.has(uid);
                        return (
                          <span className="inline-flex items-center gap-1.5 text-[10px] shrink-0"
                            style={{ color: online ? "#00b894" : "rgba(238,238,245,0.5)" }}>
                            <span style={{
                              width: 7, height: 7, borderRadius: "50%",
                              background: online ? "#00b894" : "rgba(238,238,245,0.22)",
                              boxShadow: online ? "0 0 6px rgba(0,184,148,0.6)" : "none",
                            }} />
                            {online ? "Active" : "Offline"}
                          </span>
                        );
                      };
                      const personRow = (uid: string, u: Member["user"], right: React.ReactNode) => (
                        <div key={uid} className="flex items-center gap-2.5 py-1.5">
                          <UserAvatar size={24} username={u?.username ?? "?"} avatarUrl={u?.avatar_url ?? null} seed={uid} />
                          <span className="flex-1 min-w-0 flex items-center gap-1 text-[12px]" style={{ color: "rgba(238,238,245,0.88)" }}>
                            <span className="truncate">{u?.display_name?.trim() || `@${u?.username ?? "unknown"}`}</span>
                            <VerifiedMark id={uid} username={u?.username} spaced={false} />
                          </span>
                          {right}
                        </div>
                      );
                      const modsList = membersList.filter((m) => m.role === "owner" || m.role === "moderator");
                      const plainMembers = membersList.filter((m) => m.role === "member");
                      return (
                      <div className="mb-3 grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
                        {/* moderators + activity */}
                        <div style={panel}>
                          {panelLabel("Moderators")}
                          {modsList.length === 0 ? (
                            <p className="m-0 text-[11px]" style={{ color: "rgba(238,238,245,0.5)" }}>Loading…</p>
                          ) : modsList.map((m) => personRow(m.user_id, m.user, (
                            <>
                              {activePill(m.user_id)}
                              <RoleBadge role={m.role} />
                              {isOwner && m.role === "moderator" && m.user_id !== userId && (
                                <button onClick={() => setRole(m.user_id, "member")}
                                  className="cursor-pointer text-[10.5px] px-2.5 py-1 rounded-md" style={{ ...btnGhost, borderRadius: 6 }}>
                                  Remove
                                </button>
                              )}
                            </>
                          )))}
                        </div>

                        {/* members (mods see; owner promotes) */}
                        <div style={panel}>
                          {panelLabel(`MEMBERS${plainMembers.length ? ` · ${plainMembers.length}` : ""}`)}
                          {plainMembers.length === 0 ? (
                            <p className="m-0 text-[11px]" style={{ color: "rgba(238,238,245,0.5)" }}>No members beyond the mod team yet.</p>
                          ) : plainMembers.map((m) => personRow(m.user_id, m.user, (
                            <>
                              {activePill(m.user_id)}
                              {isOwner && m.user_id !== userId && (
                                <button onClick={() => setRole(m.user_id, "moderator")}
                                  className="cursor-pointer text-[10.5px] px-2.5 py-1 rounded-md" style={{ ...btnGhost, borderRadius: 6 }}>
                                  Make mod
                                </button>
                              )}
                              {m.user_id !== userId && (
                                <button onClick={() => banMember(m)}
                                  className="cursor-pointer text-[10.5px] px-2.5 py-1 rounded-md"
                                  style={{ background: "transparent", border: "0.5px solid rgba(232,64,64,0.35)", color: "#e88", fontFamily: "inherit", borderRadius: 6 }}>
                                  Ban
                                </button>
                              )}
                            </>
                          )))}
                        </div>

                        {/* agent-built panels: bans + mod log */}
                        <BansPanel supabase={supabase} communityId={selectedCommunity.id} refreshKey={modRefresh} />
                        <ModLogPanel supabase={supabase} communityId={selectedCommunity.id} refreshKey={modRefresh} />

                        {/* applications */}
                        {selectedCommunity.is_private && (
                          <div style={panel}>
                            {panelLabel(`APPLICATIONS${joinRequests.length ? ` · ${joinRequests.length}` : ""}`)}
                            {joinRequests.length === 0 ? (
                              <p className="m-0 text-[11px]" style={{ color: "rgba(238,238,245,0.5)" }}>No pending applications.</p>
                            ) : joinRequests.map((r) => (
                              <div key={r.user_id} className="py-1">
                                {personRow(r.user_id, r.user, (
                                  <>
                                    <span className="text-[10px] shrink-0" style={{ color: "rgba(238,238,245,0.5)" }}>{timeAgo(r.created_at)}</span>
                                    <button onClick={() => handleRequest(r.user_id, true)}
                                      className="cursor-pointer text-[10.5px] px-2.5 py-1 rounded-md"
                                      style={{ background: "transparent", border: "0.5px solid rgba(0,184,148,0.4)", color: "#00b894", fontFamily: "inherit" }}>
                                      Approve
                                    </button>
                                    <button onClick={() => handleRequest(r.user_id, false)}
                                      className="cursor-pointer text-[10.5px] px-2.5 py-1 rounded-md"
                                      style={{ background: "transparent", border: "0.5px solid rgba(232,64,64,0.35)", color: "#e88", fontFamily: "inherit" }}>
                                      Deny
                                    </button>
                                  </>
                                ))}
                                {r.message && (
                                  <p className="m-0 mb-1 text-[11.5px]" style={{
                                    color: "rgba(238,238,245,0.6)", fontStyle: "italic", lineHeight: 1.45,
                                    paddingLeft: 34, whiteSpace: "pre-wrap", wordBreak: "break-word",
                                  }}>
                                    &ldquo;{r.message}&rdquo;
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {/* about & rules editor */}
                        <div style={panel}>
                          {panelLabel("About & rules")}
                          <input
                            style={{ ...inputStyle, marginBottom: 8 }}
                            placeholder="Description (what is this community for?)"
                            maxLength={500}
                            value={draftDescription}
                            onChange={(e) => setDraftDescription(e.target.value)}
                          />
                          <textarea
                            style={{ ...inputStyle, minHeight: 70, resize: "vertical" }}
                            placeholder={"Rules — one per line\nBe civil.\nStay on topic."}
                            maxLength={4000}
                            value={draftRules}
                            onChange={(e) => setDraftRules(e.target.value)}
                          />
                          <textarea
                            style={{ ...inputStyle, minHeight: 90, resize: "vertical", marginTop: 8, fontFamily: "'DM Mono', monospace", fontSize: 11.5 }}
                            placeholder={"Community bookmarks — one per line\nDiscord | https://discord.gg/yourboard\n## Social Links\nX | https://x.com/yourboard\nInstagram | https://instagram.com/yourboard"}
                            maxLength={4000}
                            value={draftBookmarks}
                            onChange={(e) => setDraftBookmarks(e.target.value)}
                          />
                          <p className="m-0 mt-1 text-[10.5px]" style={{ color: "rgba(238,238,245,0.5)" }}>
                            Bookmarks: <code>Label | URL</code> per line; a line starting with <code>##</code> begins a dropdown group.
                          </p>
                          {(draftPrivate || selectedCommunity.is_private) && (
                            <>
                              <textarea
                                className="w-full mt-2.5"
                                style={{ ...inputStyle, minHeight: 56, resize: "vertical" }}
                                maxLength={1000}
                                placeholder={"Application questions — what should applicants tell you?\ne.g. What school are you from? Why do you want to join?"}
                                value={draftAppPrompt}
                                onChange={(e) => setDraftAppPrompt(e.target.value)}
                              />
                              <p className="m-0 mt-1 text-[10.5px]" style={{ color: "rgba(238,238,245,0.5)" }}>
                                Shown to everyone who applies; when set, an application must answer it. Leave empty for a plain optional message.
                              </p>
                            </>
                          )}
                          <div className="flex items-center gap-3 mt-2.5 flex-wrap">
                            {isOwner && (
                              <label className="flex items-center gap-1.5 text-[12px] cursor-pointer" style={{ color: "rgba(238,238,245,0.65)" }}>
                                <input
                                  type="checkbox"
                                  checked={draftPrivate}
                                  onChange={(e) => setDraftPrivate(e.target.checked)}
                                />
                                <Icon name="lock" size={12} /> Private (join by approval)
                              </label>
                            )}
                            <button onClick={saveSettings} disabled={busy}
                              className="cursor-pointer text-[11.5px] px-3.5 py-1.5 rounded-lg ml-auto off-solid disabled:cursor-default" style={btnBlue}>
                              Save changes
                            </button>
                          </div>
                        </div>

                        {/* tags */}
                        <div style={panel}>
                          {panelLabel("Post tags")}
                          <div className="flex items-center gap-2 flex-wrap">
                            {(tagsByCommunity[selectedCommunity.id] ?? []).map((t) => (
                              <span key={t.id} className="inline-flex items-center gap-1">
                                <TagChip name={t.name} color={t.color} />
                                <button
                                  onClick={() => deleteTag(t)}
                                  className="cursor-pointer bg-transparent border-none p-0 text-[10px]"
                                  style={{ color: "rgba(238,238,245,0.5)" }}
                                  aria-label={`Delete tag ${t.name}`}
                                >
                                  <Icon name="x" size={12} />
                                </button>
                              </span>
                            ))}
                            {(tagsByCommunity[selectedCommunity.id] ?? []).length === 0 && (
                              <span className="text-[11px]" style={{ color: "rgba(238,238,245,0.5)" }}>No tags yet.</span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-2.5 flex-wrap">
                            <input
                              style={{ ...inputStyle, width: 150 }}
                              placeholder="New tag"
                              maxLength={24}
                              value={newTagName}
                              onChange={(e) => setNewTagName(e.target.value)}
                              onKeyDown={(e) => { if (e.key === "Enter") createTag(); }}
                            />
                            <span className="flex items-center gap-1">
                              {TAG_COLORS.map((col) => (
                                <button
                                  key={col}
                                  onClick={() => setNewTagColor(col)}
                                  className="cursor-pointer border-none p-0"
                                  style={{
                                    width: 16, height: 16, borderRadius: "50%", background: col,
                                    outline: newTagColor === col ? "2px solid #eeeef5" : "none",
                                    outlineOffset: 1,
                                  }}
                                  aria-label={`Tag color ${col}`}
                                />
                              ))}
                            </span>
                            <button onClick={createTag} disabled={!newTagName.trim()}
                              className="cursor-pointer text-[11.5px] px-3 py-1.5 rounded-lg off-solid disabled:cursor-default" style={btnBlue}>
                              Add
                            </button>
                          </div>
                        </div>
                      </div>
                      );
                    })()}
                </>)}

                {/* locked-out notice for private boards */}
                {lockedOut ? (
                  <div className="p-8 text-center" style={card}>
                    <p className="m-0 mb-1 text-[15px]" style={{ color: "#eeeef5" }}><Icon name="lock" size={14} /> This community is private</p>
                    <p className="m-0 mb-3 text-[12px]" style={{ color: "rgba(238,238,245,0.5)" }}>
                      Posts are visible to members only. Request to join and a moderator will review it.
                    </p>
                    <button
                      onClick={() => selectedCommunity && toggleJoin(selectedCommunity)}
                      className="cursor-pointer text-[12px] px-4 py-2 rounded-full"
                      style={selectedCommunity?.requested
                        ? { background: "transparent", border: "0.5px solid rgba(226,185,107,0.35)", color: "#e2b96b", fontFamily: "inherit", cursor: "pointer", borderRadius: 999 }
                        : { ...btnBlue, borderRadius: 999 }}
                    >
                      {selectedCommunity?.requested ? "Cancel request" : "Request to join"}
                    </button>
                  </div>
                ) : (
                <>
                <div className="flex items-center gap-2 mb-3 flex-wrap">
                  {(["best", "new", "top"] as const).map((s) => (
                    <button
                      key={s}
                      onClick={() => setSort(s)}
                      className="cursor-pointer text-[12px] px-3.5 py-1.5 rounded-full"
                      style={{
                        background: sort === s ? "#ffb700" : "#000",
                        border: sort === s ? "1px solid #ffb700" : "var(--edge-strong)",
                        color: sort === s ? "#1a0e00" : "rgba(238,238,245,0.65)",
                        fontWeight: sort === s ? 700 : 500,
                        fontFamily: "inherit",
                      }}
                      title={s === "best" ? "Wilson-score confidence: high ratios win, small samples don't" : undefined}
                    >
                      {s === "best" ? "Best" : s === "new" ? "New" : "Top"}
                    </button>
                  ))}
                </div>

                {/* Creating a post is its own screen (community/PostComposer.tsx). */}
                {composing && (
                  <PostComposer
                    pickCommunity={selected === "all"
                      ? {
                          communities: communities.filter((c) => c.kind === "profile" ? c.my_role === "owner" : (!c.is_private || c.joined)),
                          value: composeCommunity,
                          onChange: (id) => { setComposeCommunity(id); setNewTagId(""); },
                        }
                      : null}
                    title={newTitle}
                    onTitle={setNewTitle}
                    body={newBody}
                    onBody={setNewBody}
                    tags={composerTags}
                    tagId={newTagId}
                    onTagId={(id) => setNewTagId(newTagId === id ? "" : id)}
                    imagePreview={newImagePreview}
                    gifUrl={newGifUrl}
                    onPickImage={pickImage}
                    onGif={setNewGifUrl}
                    video={newVideo}
                    busy={busy}
                    error={error}
                    canSubmit={!busy && !!newTitle.trim() && !(selected === "all" && !composeCommunity)}
                    giphyEnabled={giphyEnabled}
                    mentions={!!userId}
                    maxLength={BODY_MAX}
                    onSubmit={submitPost}
                    onClose={() => { setComposing(false); setNewTagId(""); setNewTopic(EMPTY_TOPIC); pickImage(null); resetNewVideo(); }}
                    canAttachTopic={meVerified}
                    topic={newTopic}
                    onTopic={setNewTopic}
                  />
                )}

                {loadingPosts && posts.length === 0 && <PostListSkeleton />}

                {!loadingPosts && visiblePosts.length === 0 && (
                  <div className="p-8 text-center" style={card}>
                    <p className="m-0 mb-1 text-[13px]" style={{ color: "#eeeef5" }}>
                      {selectedCommunity ? `No posts in ${selectedCommunity.name} yet` : "No posts yet"}
                    </p>
                    <p className="m-0 text-[11px]" style={{ color: "rgba(238,238,245,0.5)" }}>
                      Start the first thread — a question, a take, a topic worth arguing about.
                    </p>
                  </div>
                )}

                {/* One panel, the posts joined by a line, as on the feed and
                    profiles (post-list.css). */}
                {visiblePosts.length > 0 && <div className="post-list mb-3">{visiblePosts.map((p) => (
                  <PostCard
                    key={p.id}
                    post={p}
                    onOpen={openPostDetail}
                    onVote={vote}
                    showCommunity={selected === "all"}
                    onOpenCommunity={(id) => { closePostDetail(); setSelected(id); }}
                    author={authorSpan(p.author_id, p.author_username, p.author_display_name)}
                    communityArt={(() => {
                      const c = communities.find((x) => x.id === p.community_id);
                      return { name: p.community_name, color: c?.color, avatarUrl: c?.avatar_url ?? null };
                    })()}
                    actions={postActions(p, false)}
                    embed={repostEmbed(p)}
                    onLongPress={(post) => {
                      if (navigator.vibrate) navigator.vibrate(8);
                      setSheet({ kind: "post", post });
                    }}
                  />
                ))}</div>}

                {/* pagination — appears whenever a full page came back */}
                {hasMore && posts.length > 0 && (
                  <button
                    onClick={loadMorePosts}
                    disabled={loadingMore}
                    className="block w-full cursor-pointer text-[12px] py-2.5 rounded-xl"
                    style={{ ...btnGhost, opacity: loadingMore ? 0.6 : 1 }}
                  >
                    {loadingMore ? "Loading…" : "Load more posts"}
                  </button>
                )}
                </>
                )}
              </div>
            )}
          </main>
        </div>
      </div>

      {/* repost picker */}
      {/* Application dialog — a private board is join-by-approval, so the
          request carries a short optional pitch for the mods. */}
      {applyFor && (
        <div
          className="fixed inset-0 flex items-center justify-center"
          style={{ background: "rgba(0,0,0,0.55)", zIndex: 80 }}
          onClick={() => setApplyFor(null)}
        >
          <div
            className="p-5 w-full mx-4"
            style={{ ...card, maxWidth: 420, background: "#000" }}
            onClick={(e) => e.stopPropagation()}
          >
            <p className="m-0 mb-1 flex items-center gap-2 text-[15px] font-semibold" style={{ color: "#f5f5f0", fontFamily: "'Space Grotesk', sans-serif" }}>
              <Icon name="lock" size={14} /> Apply to join {applyFor.name}
            </p>
            <p className="m-0 mb-3 text-[11.5px]" style={{ color: "rgba(238,238,245,0.5)" }}>
              {applyFor.application_prompt
                ? "A moderator reviews every application — answer their questions below."
                : "A moderator reviews every application. A line about why you want in helps."}
            </p>
            {applyFor.application_prompt && (
              <p className="m-0 mb-2 text-[12.5px]" style={{
                color: "#e2b96b", lineHeight: 1.5, whiteSpace: "pre-wrap",
                padding: "8px 10px", background: "#000",
                border: "var(--edge)", borderRadius: 10,
              }}>
                {applyFor.application_prompt}
              </p>
            )}
            <textarea
              value={applyMessage}
              onChange={(e) => setApplyMessage(e.target.value)}
              maxLength={500}
              placeholder={applyFor.application_prompt ? "Your answer…" : "Why do you want to join? (optional)"}
              style={{ ...inputStyle, minHeight: 72, resize: "vertical", marginBottom: 12 }}
            />
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  if (applyBusy) return;
                  setApplyBusy(true);
                  const { error: err } = await supabase.rpc("request_to_join", {
                    p_community: applyFor.id,
                    p_message: applyMessage.trim() || null,
                  });
                  setApplyBusy(false);
                  if (err) { setError(err.message.replace(/^[a-z_]+:\s*/, "")); return; }
                  setApplyFor(null);
                  loadCommunities();
                }}
                disabled={applyBusy || (!!applyFor.application_prompt && !applyMessage.trim())}
                className="cursor-pointer text-[12.5px] font-semibold px-4 py-2 off-solid"
                style={btnBlue}
              >
                {applyBusy ? "Sending…" : "Send application"}
              </button>
              <button
                onClick={() => setApplyFor(null)}
                className="cursor-pointer text-[12.5px] px-4 py-2"
                style={btnGhost}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Editing a post: the composer, filled with what was written. */}
      {editing && (() => {
        const p = openPost?.id === editing.id ? openPost : posts.find((x) => x.id === editing.id);
        if (!p) return null;
        const repost = !!p.is_repost;
        const unchanged = editing.title.trim() === p.title
          && editing.body.trim() === stripVideoLink(p.body).trim()
          && !editVideo.picked && !editVideo.reading && (editVideo.kept?.id ?? null) === (videoInBody(p.body)?.id ?? null)
          && (editing.tagId || null) === (p.tag_id ?? null)
          && !editing.file && (editing.imageUrl ?? null) === (p.image_url ?? null);
        return (
          <PostComposer
            mode="edit"
            lockedTitle={repost}
            attachments={!repost}
            pickCommunity={null}
            title={editing.title}
            onTitle={(t) => setEditing((x) => (x ? { ...x, title: t } : x))}
            body={editing.body}
            onBody={(md) => setEditing((x) => (x ? { ...x, body: md } : x))}
            tags={repost ? [] : tagsByCommunity[p.community_id] ?? []}
            tagId={editing.tagId}
            onTagId={(id) => setEditing((x) => (x ? { ...x, tagId: x.tagId === id ? "" : id } : x))}
            imagePreview={editing.preview}
            gifUrl={editing.imageUrl}
            onPickImage={pickEditImage}
            onGif={(u) => setEditing((x) => (x ? { ...x, imageUrl: u } : x))}
            video={editVideo}
            busy={busy}
            error={error}
            canSubmit={!busy && !unchanged && (repost || !!editing.title.trim())}
            giphyEnabled={giphyEnabled}
            mentions={!!userId}
            maxLength={BODY_MAX}
            onSubmit={() => { void saveEdit(); }}
            onClose={closeEdit}
          />
        );
      })()}

      {shareFor && (
        <ShareSheet path={shareFor.path} title={shareFor.title} userId={userId} onClose={() => setShareFor(null)} />
      )}
      {repostFor && userId && (
        <RepostSheet
          post={repostFor}
          userId={userId}
          onClose={() => setRepostFor(null)}
          onDone={() => loadPosts()}
        />
      )}
    </div>
    </>
  );
}
