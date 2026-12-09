"use client";

/* Share: send a page of the site to people on AgoraSphere, or copy its
   link. Every Share on the site opens this: a post (feed, profiles,
   communities), a comment, a recording, a clip.

   The people come first, suggested before the rest: whoever you've been
   writing to most recently (direct messages and groups, newest first),
   then the rest of your friends A–Z, all searchable. Pick one or several,
   add a note if you like, Send. Each gets an ordinary message carrying
   the page's link (lib/postShare), which their thread draws as a card
   (messages/SharedCard). A direct message needs the two of you
   to follow each other, as everywhere in Messages, so only friends are
   listed. Copy link stays for everywhere else. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createClient } from "@/lib/supabase-browser";
import { Icon } from "@/components/icons";
import UserAvatar from "@/components/UserAvatar";
import VerifiedMark from "@/components/VerifiedMark";
import GroupTile from "@/components/messages/GroupTile";
import type { GroupMember, GroupRow } from "@/components/messages/groups";
import type { Thread } from "@/components/messages/DmThread";
import useEscapeClose from "@/lib/useEscapeClose";
import { displayName } from "@/lib/names";
import { shareMessage } from "@/lib/postShare";
import { sessionUser } from "@/lib/session";
import "./post-list.css";
import "./share-sheet.css";

type Target =
  | { kind: "person"; key: string; id: string; username: string; display_name: string | null; avatar_url: string | null; at: number }
  | { kind: "group"; key: string; id: string; name: string; members: GroupMember[]; count: number; at: number };

/* How many of the most recent conversations count as suggestions. */
const SUGGESTED = 6;

export default function ShareSheet({ path, title, userId: knownUser, onClose }: {
  /** The page shared, a path on this site: pathFor.post(…), replayPath(…), /clips/<id>. */
  path: string;
  /** What it is, for the sheet's own line: the post's title, the recording's. */
  title: string;
  /** The viewer, when the page knows; left out, the sheet asks the session.
      Signed out, it offers the link only. */
  userId?: string | null;
  onClose: () => void;
}) {
  const [supabase] = useState(() => createClient());
  const [asked, setAsked] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (knownUser !== undefined) return;
    let live = true;
    void sessionUser(supabase).then(({ data }) => { if (live) setAsked(data.user?.id ?? null); });
    return () => { live = false; };
  }, [knownUser, supabase]);
  const userId = knownUser !== undefined ? knownUser : asked;
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  useEscapeClose(true, onClose);

  /* Friends, ranked by the conversations you last had with them, and
     your groups alongside. Mounted only while open: this runs once. */
  useEffect(() => {
    if (userId === undefined) return; // still asking the session
    if (!userId) { queueMicrotask(() => setTargets([])); return; }
    let live = true;
    Promise.all([
      supabase.rpc("get_group_chat_candidates"),
      supabase.rpc("get_dm_threads"),
      supabase.rpc("get_group_threads"),
    ]).then(([friends, dms, groups]) => {
      if (!live) return;
      const lastAt = new Map<string, number>();
      for (const t of (dms.data ?? []) as Thread[]) lastAt.set(t.peer_id, Date.parse(t.last_at) || 0);
      const people: Target[] = ((friends.data ?? []) as GroupMember[]).map((f) => ({
        kind: "person", key: `u:${f.id}`, id: f.id, username: f.username, display_name: f.display_name,
        avatar_url: f.avatar_url, at: lastAt.get(f.id) ?? 0,
      }));
      const rooms: Target[] = ((groups.data ?? []) as GroupRow[]).map((g) => ({
        kind: "group", key: `g:${g.chat_id}`, id: g.chat_id, name: g.name, members: g.members ?? [],
        count: g.member_count, at: Date.parse(g.last_at) || 0,
      }));
      setTargets([...people, ...rooms]);
    });
    if (window.matchMedia("(pointer: fine)").matches) searchRef.current?.focus();
    return () => { live = false; };
  }, [supabase, userId]);

  const label = (t: Target) => (t.kind === "group" ? t.name : displayName(t));

  /* Suggested: the most recent conversations; then everyone else A–Z.
     A search flattens both into one list of matches. */
  const { suggested, rest } = useMemo(() => {
    const all = targets ?? [];
    const needle = q.trim().toLowerCase();
    if (needle) {
      const hits = all.filter((t) => (t.kind === "group"
        ? t.name.toLowerCase().includes(needle)
        : t.username.toLowerCase().includes(needle) || (t.display_name ?? "").toLowerCase().includes(needle)));
      return { suggested: [] as Target[], rest: hits.sort((a, b) => b.at - a.at || label(a).localeCompare(label(b))) };
    }
    const recent = all.filter((t) => t.at > 0).sort((a, b) => b.at - a.at).slice(0, SUGGESTED);
    const shown = new Set(recent.map((t) => t.key));
    const others = all
      .filter((t) => !shown.has(t.key) && t.kind === "person")
      .sort((a, b) => label(a).localeCompare(label(b)));
    return { suggested: recent, rest: others };
  }, [targets, q]);

  const toggle = (key: string) => {
    setError(null);
    setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p, key]));
  };

  const send = useCallback(async () => {
    if (!userId || !picked.length || sending) return;
    setSending(true);
    setError(null);
    const content = shareMessage(window.location.origin, path, note);
    const chosen = (targets ?? []).filter((t) => picked.includes(t.key));
    const results = await Promise.all(chosen.map(async (t) => {
      const { error: err } = t.kind === "group"
        ? await supabase.from("group_messages").insert({ chat_id: t.id, sender_id: userId, content })
        : await supabase.from("direct_messages").insert({ sender_id: userId, recipient_id: t.id, content });
      return err ? t : null;
    }));
    setSending(false);
    const failed = results.filter((t): t is Target => !!t);
    if (failed.length) {
      setPicked(failed.map((t) => t.key));
      setError(`Couldn't send to ${failed.map(label).join(", ")}. Try again.`);
      return;
    }
    setSent(true);
    window.setTimeout(onClose, 900);
  }, [userId, picked, sending, path, note, targets, supabase, onClose]);

  const copyLink = useCallback(async () => {
    const url = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      window.prompt("Copy this link", url);
    }
  }, [path]);

  const row = (t: Target) => {
    const on = picked.includes(t.key);
    return (
      <button
        key={t.key}
        type="button"
        role="checkbox"
        aria-checked={on}
        className={`share-row${on ? " is-on" : ""}`}
        onClick={() => toggle(t.key)}
      >
        {t.kind === "group"
          ? <GroupTile members={t.members} size={38} ring="#000" />
          : <UserAvatar size={38} username={t.username} avatarUrl={t.avatar_url} seed={t.id} />}
        <span className="share-row-text">
          <span className="share-row-name">
            {label(t)}
            {t.kind === "person" && <VerifiedMark id={t.id} username={t.username} />}
          </span>
          <span className="share-row-sub">{t.kind === "group" ? `${t.count} members` : `@${t.username}`}</span>
        </span>
        <span className="share-tick" aria-hidden="true">{on && <Icon name="check" size={13} strokeWidth={3} />}</span>
      </button>
    );
  };

  const nobody = targets !== null && !suggested.length && !rest.length;

  return createPortal(
    <div className="share-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="share-sheet" role="dialog" aria-modal="true" aria-label="Share">
        <div className="share-head">
          <span className="share-title">Share</span>
          <span className="share-post-title">{title}</span>
          <button type="button" className="share-close" onClick={onClose} aria-label="Close">
            <Icon name="x" size={18} />
          </button>
        </div>

        {userId !== null ? (
          <>
            <label className="share-search">
              <Icon name="search" size={15} />
              <input
                ref={searchRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search friends and groups"
                aria-label="Search friends and groups"
              />
            </label>
            <div className="share-list">
              {targets === null && (
                <div className="share-loading" role="status" aria-label="Loading friends">
                  {[0, 1, 2, 3].map((i) => (
                    <span key={i} className="share-row" aria-hidden="true">
                      <span className="post-sk" style={{ width: 38, height: 38, borderRadius: 999 }} />
                      <span className="share-row-text">
                        <span className="post-sk post-sk-line" style={{ width: 120 }} />
                        <span className="post-sk post-sk-line" style={{ width: 80, marginBottom: 0 }} />
                      </span>
                    </span>
                  ))}
                </div>
              )}
              {suggested.length > 0 && <p className="share-label">Suggested</p>}
              {suggested.map(row)}
              {rest.length > 0 && <p className="share-label">{q.trim() ? "Results" : "Friends"}</p>}
              {rest.map(row)}
              {nobody && (
                <p className="share-empty">
                  {q.trim()
                    ? "No friends or groups match that."
                    : "You can send posts to friends: people you follow who follow you back."}
                </p>
              )}
            </div>
            {error && <p className="share-error" role="alert">{error}</p>}
            <div className="share-foot">
              <input
                className="share-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void send(); } }}
                placeholder="Add a message (optional)"
                aria-label="Add a message"
                maxLength={500}
              />
              <button
                type="button"
                className="share-send"
                onClick={() => { void send(); }}
                disabled={!picked.length || sending || sent}
              >
                {sent ? <><Icon name="check" size={14} /> Sent</> : sending ? "Sending…" : picked.length > 1 ? `Send to ${picked.length}` : "Send"}
              </button>
            </div>
          </>
        ) : (
          <p className="share-empty share-signin">
            <a href="/login">Sign in</a> to send posts to your friends.
          </p>
        )}

        <button type="button" className="share-copy" onClick={() => { void copyLink(); }}>
          <Icon name={copied ? "check" : "link"} size={15} />
          {copied ? "Link copied" : "Copy link"}
        </button>
      </div>
    </div>,
    document.body,
  );
}
