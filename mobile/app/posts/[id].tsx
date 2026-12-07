/* A thread, as the site shows it on a phone: the post whole, then the
   comments — the avatar row, the text beneath, the actions to the right
   (reply, share, the ⋯ sheet; press and hold opens it too), replies
   hanging off a rail — and the dock to take the floor. A link to one
   comment (#comment-id) opens the way to it and lights it.

   Loading, as Reddit does it (Jordan, 2026-12-06): the post is there the
   moment the thread opens — the list it was tapped in hands it over,
   picture and all (src/threadCache) — and a small loader holds the place
   of the comments until they come. A thread read before opens whole and
   refreshes behind. Comments come 60 top-level ones at a time, each with
   its replies; more load as the list nears its end. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { ActivityIndicator, FlatList, Image, Text, View } from "react-native";
import { Pressable } from "../../src/pressable";
import { Img } from "../../src/img";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { supabase } from "../../src/supabase";
import { useSession } from "../../src/session";
import { useMe } from "../../src/me";
import { COMMENT_PAGE, buildTree, createComment, fetchAvatars, fetchComments, fetchPost, timeAgo, voteComment, votePost, type CommentRow, type CommentSort, type PostRow } from "../../src/communities";
import { rememberThread, seenPost, seenThread } from "../../src/threadCache";
import { Badge, META, PostCard, RoleBadge, SortChips } from "../../src/postCard";
import { ReplayEmbed } from "../../src/embeds";
import { RichText, plainPreview } from "../../src/richText";
import { ComposerSheet } from "../../src/composer";
import { openCommentMenu } from "../../src/postMenu";
import { copyPostLink } from "../../src/postActions";
import { Avatar } from "../../src/avatar";
import { openImage } from "../../src/lightbox";
import { VerifiedMark } from "../../src/verifiedMark";
import { colors, fonts } from "../../src/theme";
import { Note } from "../../src/ui";
import { same, useScreenOpened } from "../../src/refresh";

const SORTS: { key: CommentSort; label: string }[] = [{ key: "top", label: "Top" }, { key: "new", label: "New" }];
type Art = { name: string; color: string | null; avatar_url: string | null };

export default function ThreadScreen() {
  const { id, comment: focusId } = useLocalSearchParams<{ id: string; comment?: string }>();
  const { session } = useSession();
  const uid = session?.user.id ?? null;
  const me = useMe();
  const insets = useSafeAreaInsets();
  /* What's known before asking: the thread as last read, or the post as
     the list showed it. */
  const [known] = useState(() => ({ thread: seenThread(id), post: seenPost(id) }));
  const [post, setPost] = useState<PostRow | null>(known.thread?.post ?? known.post?.post ?? null);
  const [art, setArt] = useState<Art | null>(known.thread?.art ?? known.post?.art ?? null);
  const [comments, setComments] = useState<CommentRow[]>(known.thread?.comments ?? []);
  const [avatars, setAvatars] = useState<Map<string, string | null>>(known.thread?.avatars ?? new Map());
  /* The comments have come (or there are none): the loader under the post goes. */
  const [commentsIn, setCommentsIn] = useState(!!known.thread);
  /* The last page of top-level comments was full: there may be more. */
  const [more, setMore] = useState(known.thread?.more ?? false);
  const [sort, setSort] = useState<CommentSort>("top");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [reply, setReply] = useState<{ open: boolean; parent: CommentRow | null }>({ open: false, parent: null });
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const listRef = useRef<FlatList<{ c: CommentRow; depth: number }>>(null);
  /* The rows as they are now, for the jump to a linked comment: that
     effect runs on the comments changing, not on the rows. */
  const rowsRef = useRef<{ c: CommentRow; depth: number }[]>([]);
  const focused = useRef<string | null>(null);

  const opened = useScreenOpened();
  /* Top-level comments loaded so far: a refresh fetches as many pages
     again, so reading on and then commenting doesn't drop the later ones. */
  const rootsLoaded = useRef(known.thread?.comments.filter((c) => !c.parent_id).length ?? 0);
  /* The comments, their faces and the community's art land in one
     render, once the thread has slid in: each used to re-render the
     whole thread as it came. The post may already be on screen. */
  const load = useCallback(async () => {
    try {
      const pages = Math.max(1, Math.ceil(rootsLoaded.current / COMMENT_PAGE));
      const [p, ...pageRows] = await Promise.all([
        fetchPost(supabase, id),
        ...Array.from({ length: pages }, (_, k) => fetchComments(supabase, id, k * COMMENT_PAGE)),
      ]);
      const seenIds = new Set<string>();
      const cs = pageRows.flat().filter((c) => (seenIds.has(c.id) ? false : (seenIds.add(c.id), true)));
      const lastRoots = pageRows[pageRows.length - 1].filter((c) => !c.parent_id).length;
      const [faces, artRow] = await Promise.all([
        fetchAvatars(supabase, cs.map((c) => c.author_id)),
        p ? supabase.from("communities").select("name, color, avatar_url").eq("id", p.community_id).maybeSingle().then(({ data }) => data as Art | null) : Promise.resolve(null),
      ]);
      await opened();
      rootsLoaded.current = cs.filter((c) => !c.parent_id).length;
      setPost(same(p));
      setComments(same(cs));
      setAvatars((cur) => (JSON.stringify([...cur]) === JSON.stringify([...faces]) ? cur : faces));
      if (artRow) setArt(same(artRow));
      setMore(lastRoots >= COMMENT_PAGE);
      setError(null);
      rememberThread(id, { post: p, art: artRow ?? null, comments: cs, avatars: faces, more: lastRoots >= COMMENT_PAGE });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load this thread.");
    } finally {
      setCommentsIn(true);
    }
  }, [id, opened]);
  useEffect(() => { void load(); }, [load]);

  /* Near the end of the list: the next 60 top-level comments, with their replies. */
  const fetchingMore = useRef(false);
  const loadMore = useCallback(async () => {
    if (!more || fetchingMore.current) return;
    fetchingMore.current = true;
    try {
      const next = await fetchComments(supabase, id, rootsLoaded.current);
      const faces = await fetchAvatars(supabase, next.map((c) => c.author_id));
      const nextRoots = next.filter((c) => !c.parent_id).length;
      rootsLoaded.current += nextRoots;
      setComments((cs) => {
        const have = new Set(cs.map((c) => c.id));
        return [...cs, ...next.filter((c) => !have.has(c.id))];
      });
      setAvatars(faces);
      setMore(nextRoots >= COMMENT_PAGE);
    } catch {
      /* Next time the end comes into view. */
    } finally {
      fetchingMore.current = false;
    }
  }, [more, id]);

  const tree = useMemo(() => buildTree(comments, sort), [comments, sort]);

  /* The tree, flattened into the rows actually on screen — a collapsed
     comment's replies simply aren't there. The list mounts a screenful
     at a time; nesting them meant every comment in the thread was drawn
     before the thread appeared, and a long one cost that on the way in
     and again on every vote. Depth rides along so the rails can be
     redrawn per row. */
  const rows = useMemo(() => {
    const out: { c: CommentRow; depth: number }[] = [];
    const walk = (c: CommentRow, depth: number) => {
      out.push({ c, depth });
      if (collapsed.has(c.id)) return;
      for (const kid of tree.children.get(c.id) ?? []) walk(kid, depth + 1);
    };
    for (const root of tree.roots) walk(root, 0);
    return out;
  }, [tree, collapsed]);

  /* A link to one comment: open the replies above it, bring it into
     view, light it for a moment (the site's is-flash). */
  useEffect(() => {
    if (!focusId || focused.current === focusId) return;
    const target = comments.find((c) => c.id === focusId);
    if (!target) return;
    focused.current = focusId;
    const byId = new Map(comments.map((c) => [c.id, c] as const));
    setCollapsed((prev) => {
      const next = new Set(prev);
      for (let c: CommentRow | undefined = target; c; c = c.parent_id ? byId.get(c.parent_id) : undefined) next.delete(c.id);
      return next;
    });
    setTimeout(() => {
      const at = rowsRef.current.findIndex((r) => r.c.id === focusId);
      if (at >= 0) listRef.current?.scrollToIndex({ index: at, viewPosition: 0.25, animated: true });
      setFlash(focusId);
      setTimeout(() => setFlash((f) => (f === focusId ? null : f)), 1800);
    }, 300);
  }, [focusId, comments]);

  const votePostHere = (v: number) => {
    if (!post) return;
    if (!uid) return router.push("/sign-in");
    const before = post;
    setPost({ ...post, score: post.score + (v - post.my_vote), my_vote: v });
    votePost(supabase, post.id, v).catch(() => setPost(before));
  };
  const voteHere = (c: CommentRow, v: number) => {
    if (!uid) return router.push("/sign-in");
    setComments((cs) => cs.map((x) => (x.id === c.id ? { ...x, score: x.score + (v - x.my_vote), my_vote: v } : x)));
    voteComment(supabase, c.id, v).catch(() => setComments((cs) => cs.map((x) => (x.id === c.id ? { ...x, score: c.score, my_vote: c.my_vote } : x))));
  };
  const toggle = (cid: string) => setCollapsed((prev) => { const n = new Set(prev); if (n.has(cid)) n.delete(cid); else n.add(cid); return n; });
  const openReply = (parent: CommentRow | null) => (uid ? setReply({ open: true, parent }) : router.push("/sign-in"));
  const commentMenu = (c: CommentRow, isCollapsed: boolean) =>
    openCommentMenu(c, post, {
      onReply: () => openReply(c),
      collapsed: isCollapsed,
      onToggleCollapse: () => toggle(c.id),
      onChanged: (patch) => setComments((cs) => cs.map((x) => (x.id === c.id ? { ...x, ...patch } : x))),
      onRemoved: () => void load(),
    });
  const shareComment = (c: CommentRow) => {
    void copyPostLink(c.post_id, c.id, true).then((ok) => {
      if (!ok) return;
      setCopied(c.id);
      setTimeout(() => setCopied((x) => (x === c.id ? null : x)), 1600);
    });
  };

  /* A reply used to sit inside its parent's view, which drew the rail
     down the side of the whole subtree. Flat rows draw their own: one
     line per level of nesting, and the row's padding sits inside them,
     so the lines still run unbroken from one row to the next. */
  const railed = (depth: number, inner: ReactElement): ReactElement => {
    let node = inner;
    for (let level = Math.min(depth, 2); level > 0; level--) {
      node = (
        <View key={`rail-${level}`} style={{ marginLeft: 12, paddingLeft: 14, borderLeftWidth: 1.5, borderColor: "#2b2b34" }}>
          {node}
        </View>
      );
    }
    return node;
  };

  const renderNode = (c: CommentRow, depth: number): ReactElement => {
    const isCollapsed = collapsed.has(c.id);
    const hidden = tree.subtreeSize(c.id);
    const isAuthor = !!post && !!c.author_id && c.author_id === post.author_id;
    return (
      <View style={{ paddingTop: 10 }}>
        <Pressable
          onPress={() => toggle(c.id)}
          onLongPress={() => commentMenu(c, isCollapsed)}
          delayLongPress={350}
          style={{ borderRadius: 10, marginHorizontal: -6, paddingHorizontal: 6, backgroundColor: flash === c.id ? "#1a1708" : "transparent" }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 7, minHeight: 24, opacity: isCollapsed ? 0.72 : 1 }}>
            <Pressable onPress={() => router.push({ pathname: "/u/[username]", params: { username: c.author_username } })} hitSlop={4} style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
              <Avatar url={avatars.get(c.author_id ?? "") ?? null} name={c.author_username} size={24} />
              <Text style={{ color: "#c3c3ce", fontFamily: fonts.semi, fontSize: 12 }}>@{c.author_username}</Text>
              <VerifiedMark id={c.author_id} username={c.author_username} size={12} style={{ marginLeft: -3 }} />
            </Pressable>
            {isAuthor && <Text style={{ color: colors.yellow, fontFamily: fonts.bold, fontSize: 10.5 }}>author</Text>}
            <Text style={{ color: "#7f7f89", fontFamily: fonts.body, fontSize: 11.5 }}>· {timeAgo(c.created_at)}</Text>
            <RoleBadge role={c.author_role} />
            {c.pinned_at && <Badge label="PINNED" color={colors.blueText} icon="pin-outline" />}
            {isCollapsed && hidden > 0 && <Text style={{ color: "#7f7f89", fontFamily: fonts.semi, fontSize: 11.5 }}>· {hidden} repl{hidden === 1 ? "y" : "ies"}</Text>}
          </View>
          {!isCollapsed && (
            <>
              <View style={{ marginTop: 3 }}>
                <RichText text={c.body} style={{ color: "#e6e6ee", fontFamily: fonts.body, fontSize: 13, lineHeight: 20 }} />
              </View>
              {c.image_url && <Pressable onPress={() => openImage(c.image_url!)}><Img uri={c.image_url} style={{ marginTop: 6, borderRadius: 8, width: "100%", height: 200 }} recyclingKey={c.id} /></Pressable>}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 16, marginTop: 2 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 1 }}>
                  <Pressable onPress={() => voteHere(c, c.my_vote === 1 ? 0 : 1)} hitSlop={6} style={{ paddingVertical: 6 }}>
                    <Ionicons name="chevron-up" size={16} color={c.my_vote === 1 ? colors.gold : "#85858f"} />
                  </Pressable>
                  <Text style={{ color: "#c3c3ce", fontFamily: fonts.semi, fontSize: 11.5, minWidth: 16, textAlign: "center" }}>{c.score}</Text>
                  <Pressable onPress={() => voteHere(c, c.my_vote === -1 ? 0 : -1)} hitSlop={6} style={{ paddingVertical: 6 }}>
                    <Ionicons name="chevron-down" size={16} color={c.my_vote === -1 ? "#64B5F6" : "#85858f"} />
                  </Pressable>
                </View>
                <View style={{ flex: 1 }} />
                <Pressable onPress={() => openReply(c)} hitSlop={6} style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 6 }}>
                  <Ionicons name="arrow-undo-outline" size={13} color="#85858f" />
                  <Text style={{ color: "#85858f", fontFamily: fonts.semi, fontSize: 11.5 }}>Reply</Text>
                </Pressable>
                <Pressable onPress={() => shareComment(c)} hitSlop={6} style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 6 }}>
                  <Ionicons name={copied === c.id ? "checkmark" : "share-outline"} size={13} color={copied === c.id ? "#00b894" : "#85858f"} />
                  <Text style={{ color: copied === c.id ? "#00b894" : "#85858f", fontFamily: fonts.semi, fontSize: 11.5 }}>{copied === c.id ? "Link copied" : "Share"}</Text>
                </Pressable>
                <Pressable onPress={() => commentMenu(c, isCollapsed)} hitSlop={6} accessibilityLabel="More" style={{ paddingVertical: 6, paddingHorizontal: 2 }}>
                  <Ionicons name="ellipsis-horizontal" size={16} color="#85858f" />
                </Pressable>
              </View>
            </>
          )}
        </Pressable>
      </View>
    );
  };

  rowsRef.current = rows;

  const n = comments.length;
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Stack.Screen options={{ title: post?.community_name ?? "Thread" }} />
      <FlatList
        ref={listRef}
        data={rows}
        extraData={`${flash ?? ""}|${copied ?? ""}|${collapsed.size}`}
        keyExtractor={(row) => row.c.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 100 + insets.bottom }}
        keyboardShouldPersistTaps="handled"
        /* A screenful to begin with, and a few screens kept around it. */
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={7}
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={1.5}
        ListFooterComponent={more ? <ActivityIndicator color={colors.yellow} style={{ paddingVertical: 20 }} accessibilityLabel="Loading more comments" /> : null}
        onScrollToIndexFailed={({ index }) => {
          /* Off the rendered window: nudge towards it and try once more. */
          listRef.current?.scrollToOffset({ offset: index * 120, animated: false });
          setTimeout(() => listRef.current?.scrollToIndex({ index, viewPosition: 0.25, animated: true }), 120);
        }}
        ListHeaderComponent={
          <View>
            {/* Opened from a link, with nothing to show yet: the loader alone. */}
            {!post && !commentsIn && !error && (
              <ActivityIndicator color={colors.yellow} style={{ paddingTop: 72 }} accessibilityLabel="Loading this thread" />
            )}
            {post && (
              <PostCard
                post={post}
                full
                showCommunity
                communityArt={{ name: post.community_name, color: art?.color, avatarUrl: art?.avatar_url ?? null }}
                onVote={votePostHere}
                onOpenCommunity={() => router.push({ pathname: "/c/[id]", params: { id: post.community_id } })}
                onChanged={(patch) => setPost((cur) => (cur ? { ...cur, ...patch } : cur))}
                onRemoved={() => router.back()}
              />
            )}
            {/* A room's discussion thread opens on its recording, as the site's (embeds.tsx). */}
            {post && <ReplayEmbed postId={post.id} />}
            {error && <Note tone="error">{error}</Note>}
            {/* The post is up; its comments are on the way. */}
            {post && !commentsIn && (
              <ActivityIndicator color={colors.yellow} style={{ paddingVertical: 28 }} accessibilityLabel="Loading comments" />
            )}
            {n > 0 && (
              <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 2 }}>
                <Text style={{ color: META, fontFamily: fonts.semi, fontSize: 12 }}>{n} comment{n === 1 ? "" : "s"}</Text>
                <View style={{ flex: 1 }} />
                <SortChips quiet value={sort} options={SORTS} onChange={setSort} />
              </View>
            )}
            {commentsIn && !error && n === 0 && (
              <Text style={{ color: "rgba(238,238,245,0.5)", fontFamily: fonts.body, fontSize: 12, textAlign: "center", paddingVertical: 24 }}>No comments yet — start the discussion.</Text>
            )}
          </View>
        }
        renderItem={({ item }) => railed(item.depth, renderNode(item.c, item.depth))}
      />
      <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 10 + insets.bottom, backgroundColor: "#0a0a0d", borderTopWidth: 1, borderColor: "#1b1b21" }}>
        <Pressable onPress={() => openReply(null)} style={({ pressed }) => ({ height: 44, borderRadius: 22, backgroundColor: pressed ? "#1f1f26" : "#17171c", borderWidth: 1, borderColor: "#26262e", flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 9, paddingRight: 16 })}>
          <Avatar url={me?.avatar_url} name={me?.display_name || me?.username || "?"} size={26} />
          <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 14 }}>{uid ? "Take the floor" : "Sign in to comment"}</Text>
        </Pressable>
      </View>
      <ComposerSheet
        open={reply.open}
        kind="comment"
        context={reply.parent ? plainPreview(reply.parent.body) : post ? plainPreview(post.title) : null}
        contextName={reply.parent ? `@${reply.parent.author_username}` : null}
        onClose={() => setReply({ open: false, parent: null })}
        userId={uid}
        onSubmit={async ({ body, imageUrl }) => {
          if (!uid) return "Sign in to comment.";
          try {
            const parentId = reply.parent?.id ?? null;
            const made = await createComment(supabase, { postId: id, parentId, authorId: uid, body, imageUrl });
            /* Yours shows at once; the refresh behind brings the server's copy. */
            const mine: CommentRow = {
              id: made.id, post_id: id, parent_id: parentId, author_id: uid,
              author_username: me?.username ?? "you", author_display_name: me?.display_name ?? null,
              body, created_at: made.created_at, score: 0, my_vote: 0, author_role: null,
              image_url: imageUrl ?? null, pinned_at: null,
            };
            setComments((cs) => [...cs, mine]);
            setAvatars((m) => new Map(m).set(uid, me?.avatar_url ?? null));
            setPost((cur) => (cur ? { ...cur, comment_count: cur.comment_count + 1 } : cur));
            if (parentId) setCollapsed((c) => { const next = new Set(c); next.delete(parentId); return next; });
            void load();
            return null;
          } catch (e) {
            return e instanceof Error ? e.message : "Couldn't comment.";
          }
        }}
      />
    </View>
  );
}
