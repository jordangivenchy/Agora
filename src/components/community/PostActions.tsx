"use client";

/* Repost, Share and the ⋯ options menu under a post, for the post cards
   outside the Communities page: the home feed and profiles (PostCard's
   `actions` slot, feed layout). Repost opens the repost window in place
   (RepostSheet). Share opens the share window (ShareSheet): send it
   to friends and groups, or copy its link. The menu: Copy link, Copy text,
   Edit post (author), Feature on home (site moderators), Delete post
   (author). Editing happens on the post's own page, which opens with
   the editor up (lib/pendingPostAction). The Communities page keeps its
   own row, which also has pinning and community-moderator removal. */

import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "@/components/icons";
import { createClient } from "@/lib/supabase-browser";
import { pathFor } from "@/lib/routes";
import { navigateTo } from "@/lib/progress";
import useEscapeClose from "@/lib/useEscapeClose";
import { requestPostAction } from "@/lib/pendingPostAction";
import type { PostRow } from "./PostCard";
import RepostSheet from "./RepostSheet";
import ShareSheet from "./ShareSheet";
import "./post-actions.css";

type Item = { icon: IconName; label: string; run: () => void; danger?: boolean };

/* Icons only, each a 28px target (post-actions.css lights it under the
   pointer); the name is in aria-label and the tooltip. */
const quiet: React.CSSProperties = { color: "#c9c9d2", fontFamily: "inherit", fontSize: 12.5, padding: "0 6px", minWidth: 28, height: 28, borderRadius: 8 };

export default function PostActions({
  post: p, userId, siteMod = false, onDeleted, onFeatured,
}: {
  post: PostRow;
  /** The signed-in viewer; their own posts get Edit and Delete. */
  userId: string | null;
  siteMod?: boolean;
  onDeleted?: (postId: string) => void;
  onFeatured?: (postId: string, featuredAt: string | null) => void;
}) {
  const router = useRouter();
  const [supabase] = useState(() => createClient());
  const [sharing, setSharing] = useState(false);
  const [reposting, setReposting] = useState(false);
  const [reposted, setReposted] = useState(false);
  /* Fixed, so the card's edges don't clip it. */
  const [menu, setMenu] = useState<{ top: number; right: number } | null>(null);
  useEscapeClose(!!menu, () => setMenu(null));

  const mine = !!p.author_id && p.author_id === userId;

  const copyLink = async () => {
    const url = `${window.location.origin}${pathFor.post(p.id)}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      /* No clipboard access: the link to copy by hand. */
      window.prompt("Copy this link", url);
    }
  };
  const edit = () => {
    requestPostAction(p.id, "edit");
    navigateTo(router, pathFor.post(p.id));
  };
  const repost = () => {
    if (!userId) { window.location.href = "/login"; return; }
    setReposting(true);
  };
  const remove = async () => {
    if (!confirm("Delete this post? Its comments go with it.")) return;
    const { error } = await supabase.from("community_posts").delete().eq("id", p.id);
    if (error) { window.alert("Couldn't delete the post. Try again."); return; }
    onDeleted?.(p.id);
  };
  const feature = async () => {
    const { data, error } = await supabase.rpc("set_post_featured", { p_post: p.id, p_featured: !p.featured_at });
    if (error) { window.alert(error.message); return; }
    onFeatured?.(p.id, (data as string | null) ?? null);
  };

  const items: Item[] = [
    { icon: "link", label: "Copy link", run: () => { void copyLink(); } },
    { icon: "copy", label: "Copy text", run: () => { void navigator.clipboard?.writeText([p.title, p.body].filter(Boolean).join("\n\n")); } },
    ...(mine ? [{ icon: "pencil" as IconName, label: "Edit post", run: edit }] : []),
    ...(siteMod ? [{ icon: "star" as IconName, label: p.featured_at ? "Remove from home" : "Feature on home", run: () => { void feature(); } }] : []),
    ...(mine ? [{ icon: "trash" as IconName, label: "Delete post", run: () => { void remove(); }, danger: true }] : []),
  ];

  /* Clicks here (the menu too: React events bubble out of a portal to
     its React parents) never reach the card, which would open the post. */
  return (
    <span className="contents" onClick={(e) => e.stopPropagation()}>
      <button
        onClick={repost}
        aria-label="Repost"
        title="Repost"
        className="cursor-pointer bg-transparent border-none inline-flex items-center justify-center gap-1.5 post-act"
        style={{ ...quiet, color: reposted ? "#00b894" : quiet.color }}
      >
        {reposted ? <Icon name="check" size={16} /> : <Icon name="repeat" size={16} />}
        {/* Said briefly once it's done, and read out. */}
        <span aria-live="polite">{reposted ? "Reposted" : ""}</span>
      </button>
      <button
        onClick={() => setSharing(true)}
        aria-label="Share"
        title="Share"
        aria-haspopup="dialog"
        className="cursor-pointer bg-transparent border-none inline-flex items-center justify-center post-act"
        style={quiet}
      >
        <Icon name="share" size={16} />
      </button>
      <span className="ml-auto inline-flex">
        <button
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu(menu ? null : { top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
          }}
          aria-label="Post options"
          aria-haspopup="menu"
          aria-expanded={!!menu}
          title="More"
          className="cursor-pointer bg-transparent border-none inline-flex items-center justify-center post-act"
          style={{ ...quiet, width: 28, padding: 0 }}
        >
          <Icon name="more-horizontal" size={16} />
        </button>
      </span>
      {menu && createPortal(
        <>
          <div className="fixed inset-0" style={{ zIndex: 998 }} onClick={() => setMenu(null)} />
          <div
            role="menu"
            className="fixed flex flex-col"
            style={{
              top: menu.top, right: menu.right, minWidth: 190, zIndex: 999,
              background: "#000", border: "var(--edge-strong)", borderRadius: 12,
              boxShadow: "0 16px 48px rgba(0,0,0,0.5)", padding: 6, gap: 1,
            }}
          >
            {items.map((m) => (
              <button
                key={m.label}
                role="menuitem"
                onClick={() => { setMenu(null); m.run(); }}
                className="cursor-pointer text-left text-[12.5px] flex items-center gap-2 px-2.5 py-2 rounded-lg post-menu-item"
                style={{ background: "transparent", border: "none", color: m.danger ? "#ff8a80" : "#e8e8ee", fontFamily: "inherit" }}
              >
                <Icon name={m.icon} size={14} /> {m.label}
              </button>
            ))}
          </div>
        </>,
        document.body,
      )}
      {sharing && <ShareSheet path={pathFor.post(p.id)} title={p.title} userId={userId} onClose={() => setSharing(false)} />}
      {reposting && userId && (
        <RepostSheet
          post={p}
          userId={userId}
          onClose={() => setReposting(false)}
          onDone={() => { setReposted(true); setTimeout(() => setReposted(false), 2200); }}
        />
      )}
    </span>
  );
}
