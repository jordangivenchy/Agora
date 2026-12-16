"use client";

/* The repost window, shared by the home feed, profiles and the
   Communities page. Two ways to share a post:

     Repost — it goes out as is.
     Quote  — your take on top, the post embedded under it.

   Either lands on your profile by default (your u/ board, made on first
   sight by ensure_profile_community) or in a community you've joined.
   A repost of a repost shares the original (repost_post resolves it), so
   the preview and the excluded destination follow the original. */

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "@/components/icons";
import UserAvatar from "@/components/UserAvatar";
import { createClient } from "@/lib/supabase-browser";
import useEscapeClose from "@/lib/useEscapeClose";
import RichText from "./RichText";
import { stripClipLink } from "@/lib/clipVertical/link";
import { videoInBody } from "@/lib/videos/link";
import { CommunityTile, type PostRow } from "./PostCard";
import { POST_BODY_MAX } from "./PostComposer";
import "./post-actions.css";

type Mode = "repost" | "quote";
type Dest = { id: string; name: string; color: string | null; avatar_url: string | null; is_private: boolean };
type Loaded = {
  profileId: string | null;
  me: { username: string; avatar_url: string | null } | null;
  communities: Dest[];
  /** The post lives in a private community, so it can't be shared out. */
  privateSource: boolean;
};

const MODES: { id: Mode; icon: IconName; label: string; hint: string }[] = [
  { id: "repost", icon: "repeat", label: "Repost", hint: "Shares the post as it is." },
  { id: "quote", icon: "text-quote", label: "Quote", hint: "Adds your take on top of it." },
];

export function repostError(message: string): string {
  return message.includes("private_source") ? "Posts in private communities can't be shared out."
    : message.includes("same_community") ? "That post already lives there. Pick somewhere else."
    : message.includes("rate_limited") ? "You're posting too quickly. Try again in a few minutes."
    : message.includes("account_suspended") ? "Your account can't post right now."
    : message.includes("not_visible") || message.includes("post_not_found") ? "That post isn't available anymore."
    : message;
}

export default function RepostSheet({
  post: p, userId, onClose, onDone,
}: {
  post: PostRow;
  userId: string;
  onClose: () => void;
  /** After it posts; the sheet has already closed itself via onClose. */
  onDone?: (r: { id: string; communityId: string; toProfile: boolean }) => void;
}) {
  const [supabase] = useState(() => createClient());
  const [mode, setMode] = useState<Mode>("repost");
  const [take, setTake] = useState("");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const takeRef = useRef<HTMLTextAreaElement>(null);
  useEscapeClose(true, onClose);

  /* What's shared: the original when this is a repost of one. */
  const orig = p.is_repost
    ? { title: p.orig_title ?? "", body: p.orig_body, image: p.orig_image_url ?? videoInBody(p.orig_body)?.poster ?? null, community: p.orig_community_name, author: p.orig_author_username }
    : { title: p.title, body: p.body, image: p.image_url ?? videoInBody(p.body)?.poster ?? null, community: p.community_name, author: p.author_username };

  const { id: postId, is_repost: isRepost, community_id: postCommunity, orig_community_name: origCommunity } = p;
  useEffect(() => {
    let live = true;
    Promise.all([
      supabase.rpc("ensure_profile_community"),
      supabase.from("community_members").select("role, communities(id, name, kind, color, avatar_url, is_private)").eq("user_id", userId),
      supabase.from("users").select("username, avatar_url").eq("id", userId).maybeSingle(),
    ]).then(([profileRes, memberRes, meRes]) => {
      if (!live) return;
      type Row = { role: string | null; communities: (Dest & { kind: string }) | (Dest & { kind: string })[] | null };
      const rows = ((memberRes.data ?? []) as unknown as Row[])
        .flatMap((r) => (Array.isArray(r.communities) ? r.communities : r.communities ? [r.communities] : []));
      const me = (meRes.data as Loaded["me"]) ?? null;
      /* Where the shared post lives, which can't take it again. */
      const home = (c: { id: string; name: string }) =>
        isRepost ? c.name === origCommunity : c.id === postCommunity;
      let profileId = (profileRes.data as string | null) ?? null;
      if (profileId && me && home({ id: profileId, name: `@${me.username}` })) profileId = null;
      const communities = rows
        .filter((c) => c.kind !== "profile" && !home(c))
        .sort((a, b) => a.name.localeCompare(b.name));
      const source = rows.find((c) => c.id === postCommunity);
      setLoaded({ profileId, me, communities, privateSource: !isRepost && !!source?.is_private });
      setTarget(profileId ?? communities[0]?.id ?? "");
    });
    return () => { live = false; };
  }, [supabase, userId, isRepost, postCommunity, origCommunity]);

  const pickMode = (m: Mode) => {
    setMode(m);
    setError(null);
    if (m === "quote") requestAnimationFrame(() => takeRef.current?.focus());
  };

  const submit = async () => {
    if (!target || busy) return;
    const body = mode === "quote" ? take.trim() : "";
    if (mode === "quote" && !body) { setError("Write your take, or switch to Repost."); return; }
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabase.rpc("repost_post", { p_post: postId, p_community: target, p_body: body || null });
    setBusy(false);
    if (err) { setError(repostError(err.message)); return; }
    const id = data as string;
    const toProfile = target === loaded?.profileId;
    /* The profile's Posts tab listens for this and refreshes. */
    window.dispatchEvent(new CustomEvent("agora:post-created", { detail: { id, communityId: target } }));
    onClose();
    onDone?.({ id, communityId: target, toProfile });
  };

  const blocked = !!loaded?.privateSource;
  const nowhere = !!loaded && !loaded.profileId && loaded.communities.length === 0;
  const label = mode === "quote" ? "Post quote" : "Repost";

  return createPortal(
    <div
      className="fixed inset-0 flex items-center justify-center"
      style={{ background: "rgba(0,0,0,0.6)", zIndex: 1200, padding: 16 }}
      onClick={(e) => { e.stopPropagation(); onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Repost"
        className="flex flex-col"
        style={{
          width: "100%", maxWidth: 440, maxHeight: "calc(100vh - 32px)", overflowY: "auto",
          background: "#000", border: "var(--edge-strong)", borderRadius: 16, padding: 18, gap: 14,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <p className="m-0 text-[15px] font-semibold" style={{ color: "#eeeef5", fontFamily: "'Space Grotesk', sans-serif" }}>
            Share this post
          </p>
          <button
            onClick={onClose}
            aria-label="Close"
            className="cursor-pointer bg-transparent border-none inline-flex items-center justify-center post-menu-item rounded-lg"
            style={{ width: 30, height: 30, color: "rgba(238,238,245,0.6)", padding: 0 }}
          >
            <Icon name="x" size={16} />
          </button>
        </div>

        {blocked ? (
          <p className="m-0 text-[12.5px]" style={{ color: "rgba(238,238,245,0.6)" }}>
            This post is in a private community, so it can&apos;t be shared out of it.
          </p>
        ) : (
          <div>
            <div role="radiogroup" aria-label="How to share" className="grid grid-cols-2" style={{ border: "var(--edge)", borderRadius: 11, padding: 3, gap: 3 }}>
              {MODES.map((m) => {
                const on = mode === m.id;
                return (
                  <button
                    key={m.id}
                    role="radio"
                    aria-checked={on}
                    onClick={() => pickMode(m.id)}
                    className={`cursor-pointer inline-flex items-center justify-center gap-1.5 text-[12.5px] font-semibold rounded-lg ${on ? "" : "post-menu-item"}`}
                    style={{
                      border: "none", fontFamily: "inherit", height: 32,
                      background: on ? "#ffb700" : "transparent", color: on ? "#1a0e00" : "rgba(238,238,245,0.75)",
                    }}
                  >
                    <Icon name={m.icon} size={14} /> {m.label}
                  </button>
                );
              })}
            </div>
            <p className="m-0 text-[11.5px]" style={{ color: "rgba(238,238,245,0.5)", marginTop: 7 }}>
              {MODES.find((m) => m.id === mode)?.hint}
            </p>
          </div>
        )}

        {!blocked && mode === "quote" && (
          <textarea
            ref={takeRef}
            value={take}
            onChange={(e) => { setTake(e.target.value); if (error) setError(null); }}
            placeholder="Add your take…"
            maxLength={POST_BODY_MAX}
            rows={3}
            className="text-[13.5px]"
            style={{
              background: "#000", border: "var(--edge)", borderRadius: 10, color: "#eeeef5",
              padding: "10px 12px", outline: "none", fontFamily: "inherit", resize: "vertical",
              width: "100%", boxSizing: "border-box", lineHeight: 1.5, minHeight: 76,
            }}
          />
        )}

        {/* What's being shared. */}
        <div className="flex gap-3" style={{ border: "var(--edge)", borderRadius: 12, padding: "10px 12px" }}>
          <div className="min-w-0 flex-1">
            <p className="m-0 text-[11px] truncate" style={{ color: "rgba(238,238,245,0.5)" }}>
              {orig.community && !orig.community.startsWith("@") && <><span style={{ color: "#e2b96b" }}>{orig.community}</span> · </>}
              {orig.author ? `@${orig.author}` : "deleted user"}
            </p>
            <p className="m-0 text-[13px] font-semibold" style={{ color: "rgba(238,238,245,0.92)", marginTop: 3 }}>
              <RichText text={orig.title} inline />
            </p>
            {stripClipLink(orig.body) && (
              <div className="text-[12px]" style={{
                color: "rgba(238,238,245,0.55)", marginTop: 3, lineHeight: 1.45,
                display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
              }}>
                <RichText text={stripClipLink(orig.body)} />
              </div>
            )}
          </div>
          {orig.image && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={orig.image} alt="" style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 8, flexShrink: 0, border: "var(--edge)" }} />
          )}
        </div>

        {!blocked && (
          <div>
            <p className="m-0 text-[11.5px] font-semibold" style={{ color: "rgba(238,238,245,0.55)", marginBottom: 6 }}>Post to</p>
            {!loaded ? (
              <p className="m-0 text-[12px]" style={{ color: "rgba(238,238,245,0.45)", padding: "8px 2px" }}>Loading…</p>
            ) : nowhere ? (
              <p className="m-0 text-[12px]" style={{ color: "rgba(238,238,245,0.55)" }}>
                There&apos;s nowhere else to share it yet. Join a community to repost there.
              </p>
            ) : (
              <div role="radiogroup" aria-label="Post to" className="flex flex-col" style={{ gap: 2, maxHeight: 236, overflowY: "auto", margin: "0 -4px", padding: "0 4px" }}>
                {loaded.profileId && (
                  <DestRow
                    on={target === loaded.profileId}
                    onPick={() => setTarget(loaded.profileId ?? "")}
                    mark={<UserAvatar username={loaded.me?.username} avatarUrl={loaded.me?.avatar_url} seed={userId} size={30} />}
                    name="Your profile"
                    sub={loaded.me ? `@${loaded.me.username}` : "Your posts tab"}
                  />
                )}
                {loaded.communities.map((c) => (
                  <DestRow
                    key={c.id}
                    on={target === c.id}
                    onPick={() => setTarget(c.id)}
                    mark={<CommunityTile name={c.name} color={c.color} avatarUrl={c.avatar_url} size={30} />}
                    name={c.name}
                    sub={c.is_private ? "Private community" : "Community"}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {error && <p className="m-0 text-[12px]" style={{ color: "#ff8a80" }}>{error}</p>}

        <div className="flex justify-end gap-2">
          <button
            onClick={onClose}
            className="cursor-pointer text-[12.5px] rounded-lg"
            style={{ background: "transparent", border: "var(--edge-strong)", color: "rgba(238,238,245,0.7)", fontFamily: "inherit", height: 34, padding: "0 16px" }}
          >
            Cancel
          </button>
          {!blocked && (
            <button
              onClick={() => { void submit(); }}
              disabled={busy || !target || (mode === "quote" && !take.trim())}
              className="cursor-pointer text-[12.5px] font-semibold rounded-lg inline-flex items-center gap-1.5 disabled:cursor-default"
              style={{
                background: "#2f7fe0", border: "none", color: "#fff", fontFamily: "inherit", height: 34, padding: "0 18px",
                opacity: busy || !target || (mode === "quote" && !take.trim()) ? 0.45 : 1,
              }}
            >
              <Icon name={mode === "quote" ? "text-quote" : "repeat"} size={14} />
              {busy ? "Posting…" : label}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function DestRow({ on, onPick, mark, name, sub }: { on: boolean; onPick: () => void; mark: React.ReactNode; name: string; sub: string }) {
  return (
    <button
      role="radio"
      aria-checked={on}
      onClick={onPick}
      className={`cursor-pointer w-full text-left flex items-center gap-2.5 rounded-[10px] ${on ? "" : "post-menu-item"}`}
      style={{
        background: "transparent", fontFamily: "inherit", padding: "7px 9px",
        border: on ? "1px solid #ffb700" : "1px solid transparent",
      }}
    >
      {mark}
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold truncate" style={{ color: "#eeeef5" }}>{name}</span>
        <span className="block text-[11px] truncate" style={{ color: "rgba(238,238,245,0.5)" }}>{sub}</span>
      </span>
      <span
        aria-hidden
        className="shrink-0 inline-flex items-center justify-center"
        style={{
          width: 18, height: 18, borderRadius: 999,
          background: on ? "#ffb700" : "transparent", color: "#1a0e00",
          border: on ? "none" : "1.5px solid rgba(238,238,245,0.3)",
        }}
      >
        {on && <Icon name="check" size={12} />}
      </span>
    </button>
  );
}
