/* What a thread can show before its own requests come back (Jordan,
   2026-12-06: "like Reddit — the post first, then a little loader for the
   replies"). A post tapped in any list is handed over here by its card,
   picture and community colours included, so the thread opens with it
   already drawn; a thread read before opens whole, and refreshes behind.
   In memory only: nothing survives the app being closed. */
import type { CommentRow, PostRow } from "./communities";

export type ThreadArt = { name: string; color: string | null; avatar_url: string | null };

export interface SeenThread {
  post: PostRow | null;
  art: ThreadArt | null;
  comments: CommentRow[];
  avatars: Map<string, string | null>;
  /** Top-level comments came back a full page: there are more to fetch. */
  more: boolean;
}

/** Threads kept, the most recently opened last. */
const KEEP = 30;

const posts = new Map<string, { post: PostRow; art: ThreadArt | null }>();
const threads = new Map<string, SeenThread>();

function keep<V>(map: Map<string, V>, key: string, value: V) {
  map.delete(key);
  map.set(key, value);
  while (map.size > KEEP) map.delete(map.keys().next().value!);
}

/** A post as a list showed it, with its community's colours if it had them. */
export function rememberPost(post: PostRow, art?: { name?: string; color?: string | null; avatarUrl?: string | null } | null) {
  keep(posts, post.id, {
    post,
    art: art ? { name: art.name ?? post.community_name, color: art.color ?? null, avatar_url: art.avatarUrl ?? null } : null,
  });
}

export function seenPost(id: string): { post: PostRow; art: ThreadArt | null } | null {
  return posts.get(id) ?? null;
}

export function rememberThread(id: string, thread: SeenThread) {
  keep(threads, id, thread);
  if (thread.post) keep(posts, id, { post: thread.post, art: thread.art });
}

export function seenThread(id: string): SeenThread | null {
  return threads.get(id) ?? null;
}
