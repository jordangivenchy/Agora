"use client";

/* Shared DM thread view — the message scroller (bubbles, reply quotes,
   read receipts), typing indicator, and composer. Rendered by the
   floating MessagesDock ("dock" variant) and the /messages page ("page"
   variant); owns all per-thread data and realtime. The surrounding
   surface owns the thread LIST and passes the open peer down.

   The browser supabase client is a shared singleton, so each surface
   passes a unique `topic` for the thread channel; the typing channel's
   pair topic is deliberately shared — both people must meet on it.

   Escape handling: the parent owns the escape layer and calls
   consumeEscape() (imperative handle) first in its cascade — it closes
   an open picker or cancels a pending reply and reports whether it ate
   the keypress. */

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { Icon, type IconName } from "@/components/icons";
import ReportModal from "@/components/ReportModal";
import useEscapeClose from "@/lib/useEscapeClose";
import DmMessageMenu from "@/components/messages/DmMessageMenu";
import { createLongPress } from "@/lib/longPress";
import { createClient } from "@/lib/supabase-browser";
import UserAvatar from "../UserAvatar";
import { displayName } from "@/lib/names";
import { uploadPostImage } from "@/lib/postImages";
import { pathFor } from "@/lib/routes";
import { imageFromDataTransfer } from "@/lib/pasteImage";
import { openImage } from "@/lib/lightbox";
import EmojiPicker from "@/components/EmojiPicker";
import GifPicker, { giphyEnabled } from "@/components/community/GifPicker";
import { CommunityTile } from "@/components/community/PostCard";
import { COMMUNITY_KINDS } from "@/components/community/CreateCommunityModal";
import Link from "next/link";
import { userPath } from "@/lib/urls";
import { progressOnClick } from "@/lib/progress";
import { goTo } from "@/lib/softNav";
import VerifiedMark from "@/components/VerifiedMark";
import SharedCard from "./SharedCard";
import { readShared } from "@/lib/postShare";

export interface Dm {
  id: string;
  sender_id: string;
  recipient_id: string;
  content: string;
  image_url: string | null;
  created_at: string;
  reply_to: string | null;
  read_at: string | null;
  /** A community invite rides the message (send_community_invite). */
  community_id?: string | null;
}

export interface Peer {
  id: string;
  username: string;
  display_name?: string | null;
  avatarUrl: string | null;
}

/* One conversation row from get_dm_threads — shared by both rails
   (dock + /messages page) so they can't drift. */
export interface Thread {
  peer_id: string;
  peer_username: string;
  peer_display_name: string | null;
  peer_avatar_url: string | null;
  last_content: string;
  last_at: string;
  last_from_me: boolean;
  unread: number;
}

export function relTime(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
}

export const DM_SELECT = "id, sender_id, recipient_id, content, image_url, created_at, reply_to, read_at, community_id";
export const MAX_DM_IMAGE_BYTES = 5 * 1024 * 1024;
/* Unsend (gone for both sides) is allowed this long after sending — the
   delete policy in 20260888 enforces the same window. After that the
   only removal is "delete for you". */
export const UNSEND_WINDOW_MS = 2 * 60 * 1000;

/* Hero accent pair — same as the sidebar active tab / news pill. */
export const YELLOW = "#ffb700";
export const YELLOW_INK = "#1a0e00";

export const dmIconBtn: React.CSSProperties = {
  width: 34,
  height: 34,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: 8,
  border: "none",
  background: "none",
  color: "rgba(255,255,255,0.6)",
  cursor: "pointer",
  padding: 0,
  flexShrink: 0,
};

export function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function isGif(url: string) {
  return /giphy\.com/i.test(url) || /\.gif(\?|$)/i.test(url);
}

export interface DmThreadHandle {
  /** Close an open picker / cancel a pending reply; true if consumed. */
  consumeEscape: () => boolean;
}

interface Reaction {
  user_id: string;
  emoji: string;
}

/* The quick-react strip. Anything longer-tail can come later via the
   full emoji picker if it's ever missed. */
const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🔥"];

/* "Today" / "Yesterday" / "Aug 30" (+year when it isn't this year). */
export function dayLabel(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return d.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

interface Props {
  me: string;
  peer: Peer;
  variant: "dock" | "page";
  /** Unique realtime-topic suffix per surface (shared singleton client). */
  topic: string;
  /** Narrow-mode back arrow (dock + page single-pane). */
  onBack?: () => void;
  /** Dock narrow-mode close button. */
  onClose?: () => void;
  /** Ping the parent to refresh its thread list (send/read/receive). */
  onThreadsChanged: () => void;
  /** Chat options: "New group with @peer" — the parent opens its group modal. */
  onNewGroup?: (peer: Peer) => void;
  /** The thread is gone for me (deleted, or the peer blocked): leave it. */
  onLeft?: () => void;
}

/* Copy for the confirm sheet, by what is about to happen. */
const CONFIRM_COPY: Record<"unsend" | "delete" | "thread" | "block", { title: string; body: string; button: string }> = {
  unsend: { title: "Unsend this message?", body: "It will be removed for both of you.", button: "Unsend" },
  delete: { title: "Delete this message?", body: "It will only be removed for you — the other person keeps it.", button: "Delete for you" },
  thread: { title: "Delete this conversation?", body: "Every message here is removed for you — the other person keeps their copy.", button: "Delete for you" },
  block: { title: "Block this person?", body: "You'll unfollow each other and they can't message you. Undo it any time from Settings.", button: "Block" },
};

const DmThread = forwardRef<DmThreadHandle, Props>(function DmThread(
  { me, peer, variant, topic, onBack, onClose, onThreadsChanged, onNewGroup, onLeft },
  ref
) {
  const [supabase] = useState(() => createClient());
  /* Boards referenced by invite messages in this thread, and whether I'm in them. */
  const [inviteMeta, setInviteMeta] = useState<Map<string, { name: string; color: string | null; avatar_url: string | null; is_private: boolean; description: string | null; kind: string; members: number; joined: boolean }>>(new Map());
  const [joining, setJoining] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Dm[]>([]);
  const [draft, setDraft] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [picker, setPicker] = useState<null | "emoji" | "gif">(null);
  const [replyTo, setReplyTo] = useState<Dm | null>(null);
  /* message id whose quick-react strip is open */
  /* The per-message menu (react / reply / copy / unsend / delete): left
     click or right click on desktop, press-and-hold on phones. The
     bubble's rect is captured at open; the scrim keeps the list still. */
  const [menuFor, setMenuFor] = useState<{ id: string; rect: DOMRect } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuOpenedAt = useRef(0);
  const openMenu = useCallback((m: Dm, el: HTMLElement) => {
    menuOpenedAt.current = Date.now();
    setMenuFor({ id: m.id, rect: el.getBoundingClientRect() });
  }, []);
  const [press] = useState(() => createLongPress<Dm>((m, el) => {
    if (navigator.vibrate) navigator.vibrate(8);
    openMenu(m, el);
  }));
  const [reactions, setReactions] = useState<Map<string, Reaction[]>>(new Map());
  const [peerTyping, setPeerTyping] = useState(false);
  /* The "agora:dm" open path builds a Peer before any thread row exists,
     so the display name may be unknown — hydrated lazily below. */
  const [peerName, setPeerName] = useState<string | null | undefined>(peer.display_name);
  /* Pending unsend / delete-for-you, awaiting the confirm sheet. */
  const [confirmAction, setConfirmAction] = useState<{ kind: "unsend" | "delete"; m: Dm } | { kind: "thread" | "block" } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const peerIdRef = useRef(peer.id);
  peerIdRef.current = peer.id;
  const typingChanRef = useRef<RealtimeChannel | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const lastTypingSentRef = useRef(0);
  const pinnedRef = useRef(true);
  const refetchRef = useRef<(() => void) | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      consumeEscape: () => {
        if (confirmAction) {
          setConfirmAction(null);
          return true;
        }
        if (menuFor) {
          setMenuFor(null);
          return true;
        }
        if (picker) {
          setPicker(null);
          return true;
        }
        if (replyTo) {
          setReplyTo(null);
          return true;
        }
        return false;
      },
    }),
    [picker, replyTo, menuFor, confirmAction]
  );

  /* ── Load on peer change ─────────────────────────────────────────── */
  useEffect(() => {
    const id = peer.id;
    setMsgs([]);
    setSendError(null);
    setPicker(null);
    setReplyTo(null);
    setMenuFor(null);
    setReactions(new Map());
    setPeerTyping(false);
    setPeerName(peer.display_name);
    const load = async () => {
      const { data } = await supabase
        .from("direct_messages")
        .select(DM_SELECT)
        .or(`sender_id.eq.${id},recipient_id.eq.${id}`)
        .order("created_at", { ascending: true })
        .limit(200);
      if (peerIdRef.current !== id) return; // switched away mid-flight
      const rows = (data ?? []) as Dm[];
      setMsgs(rows);
      supabase.rpc("mark_dm_read", { p_peer: id }).then(onThreadsChanged);
      if (rows.length) {
        const { data: rx } = await supabase
          .from("dm_reactions")
          .select("message_id, user_id, emoji")
          .in("message_id", rows.map((r) => r.id));
        if (peerIdRef.current !== id) return;
        const map = new Map<string, Reaction[]>();
        for (const r of (rx ?? []) as (Reaction & { message_id: string })[]) {
          const list = map.get(r.message_id) ?? [];
          list.push({ user_id: r.user_id, emoji: r.emoji });
          map.set(r.message_id, list);
        }
        setReactions(map);
      }
    };
    refetchRef.current = load;
    load();
    if (peer.display_name === undefined) {
      supabase
        .from("users")
        .select("display_name")
        .eq("id", id)
        .single()
        .then(({ data: u }) => {
          if (peerIdRef.current !== id) return;
          setPeerName((u as { display_name: string | null } | null)?.display_name ?? null);
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peer.id, supabase]);

  /* ── Realtime: incoming messages + read receipts ─────────────────── */
  useEffect(() => {
    const channel = supabase
      .channel(`dm-thread-${topic}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "direct_messages", filter: `recipient_id=eq.${me}` },
        (payload) => {
          const m = payload.new as Dm;
          if (m.sender_id !== peerIdRef.current) return;
          setMsgs((xs) => (xs.some((x) => x.id === m.id) ? xs : [...xs, m]));
          setPeerTyping(false); // the message they were typing just landed
          supabase.rpc("mark_dm_read", { p_peer: m.sender_id }).then(onThreadsChanged);
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "direct_messages", filter: `sender_id=eq.${me}` },
        (payload) => {
          /* The peer marked my messages read — light up "Seen". Return
             the SAME array when nothing changed: receipts from other
             threads must not re-render (or re-pin) this one. */
          const m = payload.new as Dm;
          setMsgs((xs) =>
            xs.some((x) => x.id === m.id && x.read_at !== m.read_at)
              ? xs.map((x) => (x.id === m.id ? { ...x, read_at: m.read_at } : x))
              : xs
          );
        }
      )
      .on(
        "postgres_changes",
        /* Unsend: DELETE events carry only the old primary key and are
           not RLS-scoped — the filter is our own "is it in this thread". */
        { event: "DELETE", schema: "public", table: "direct_messages" },
        (payload) => {
          const oldId = (payload.old as { id?: string } | null)?.id;
          if (!oldId) return;
          setMsgs((xs) => (xs.some((x) => x.id === oldId) ? xs.filter((x) => x.id !== oldId) : xs));
          setReactions((map) => {
            if (!map.has(oldId)) return map;
            const next = new Map(map);
            next.delete(oldId);
            return next;
          });
        }
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "dm_reactions" },
        (payload) => {
          const r = payload.new as Reaction & { message_id: string };
          setReactions((map) => {
            const list = map.get(r.message_id) ?? [];
            if (list.some((x) => x.user_id === r.user_id && x.emoji === r.emoji)) return map;
            const next = new Map(map);
            next.set(r.message_id, [...list, { user_id: r.user_id, emoji: r.emoji }]);
            return next;
          });
        }
      )
      .on(
        "postgres_changes",
        /* Composite PK = the DELETE payload carries all three columns. */
        { event: "DELETE", schema: "public", table: "dm_reactions" },
        (payload) => {
          const r = payload.old as Partial<Reaction & { message_id: string }> | null;
          if (!r?.message_id || !r.user_id || !r.emoji) return;
          setReactions((map) => {
            const list = map.get(r.message_id!);
            if (!list?.some((x) => x.user_id === r.user_id && x.emoji === r.emoji)) return map;
            const next = new Map(map);
            next.set(
              r.message_id!,
              list.filter((x) => !(x.user_id === r.user_id && x.emoji === r.emoji))
            );
            return next;
          });
        }
      )
      .subscribe((status) => {
        /* The history fetch races the channel join: a message committed
           between the fetch's snapshot and the join ack would be missed.
           Refetch once the stream is live (id-dedupe makes overlap safe;
           also heals reconnects). */
        if (status === "SUBSCRIBED") refetchRef.current?.();
      });
    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, supabase, topic]);

  /* ── Typing: ephemeral broadcast channel per conversation pair ────
     (deterministic name from the sorted ids — both sides join the same
     one). Carries no content, only "someone's keys are moving"; the
     flag decays after 3.5s of silence. */
  useEffect(() => {
    setPeerTyping(false);
    const name = `dm-typing-${[me, peer.id].sort().join("-")}`;
    const ch = supabase
      .channel(name, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        if ((payload as { from?: string } | null)?.from !== peerIdRef.current) return;
        setPeerTyping(true);
        if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current);
        typingTimerRef.current = window.setTimeout(() => setPeerTyping(false), 3500);
      })
      .subscribe();
    typingChanRef.current = ch;
    return () => {
      typingChanRef.current = null;
      lastTypingSentRef.current = 0; // fresh channel, fresh throttle
      if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current);
      supabase.removeChannel(ch);
    };
  }, [me, peer.id, supabase]);

  /* "Seen" goes under my newest message, and only once the peer has
     read it (read_at set by their mark_dm_read, streamed back live). */
  let lastMineReadId: string | null = null;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].sender_id === me) {
      lastMineReadId = msgs[i].read_at ? msgs[i].id : null;
      break;
    }
  }

  /* ── Pin-to-bottom ────────────────────────────────────────────────
     Keyed on the LAST MESSAGE ID, not array identity — read-receipt
     merges rebuild the array without adding messages and must not yank
     a reader who scrolled up. When composer chrome (reply chip, typing
     strip, image preview) grows while pinned, re-pin after layout — and
     again when "Seen" lands under my last message, which adds a line
     at the bottom without adding a message. The typing strip animates
     its height, so the list is re-pinned once more when that ends
     (onTransitionEnd below); pinning only at the start left the last
     line hidden under the strip. */
  const lastMsgId = msgs.length ? msgs[msgs.length - 1].id : null;
  useEffect(() => {
    pinnedRef.current = true;
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [lastMsgId]);
  const repin = useCallback(() => {
    if (pinnedRef.current) listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, []);
  useLayoutEffect(() => {
    repin();
  }, [replyTo, peerTyping, filePreview, lastMineReadId, repin]);

  /* Auto-grow the composer up to ~4 lines. */
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    /* border-box: scrollHeight excludes the 1px borders, so add them back
       or a one-line draft overflows by 2px and grows a scrollbar. Only
       allow scrolling once the draft exceeds the 4-line cap. */
    const MAX = 4 * 22 + 14 + 2;
    ta.style.height = "auto";
    const full = ta.scrollHeight + 2;
    ta.style.height = `${Math.min(full, MAX)}px`;
    ta.style.overflowY = full > MAX ? "auto" : "hidden";
  }, [draft, peer.id]);

  const clearFile = useCallback(() => {
    setFile(null);
    setFilePreview((cur) => {
      if (cur) URL.revokeObjectURL(cur);
      return null;
    });
  }, []);

  const sendMessage = useCallback(
    async (text: string, imageUrl: string | null, replyToId: string | null = null) => {
      setSendError(null);
      const { data, error } = await supabase
        .from("direct_messages")
        .insert({ sender_id: me, recipient_id: peer.id, content: text, image_url: imageUrl, reply_to: replyToId })
        .select(DM_SELECT)
        .single();
      if (error) {
        setSendError(
          error.code === "42501"
            ? "You can only message friends — you both need to follow each other."
            : `Couldn't send — ${error.message || "try again."}`
        );
        return false;
      }
      setMsgs((xs) => (xs.some((x) => x.id === (data as Dm).id) ? xs : [...xs, data as Dm]));
      onThreadsChanged();
      return true;
    },
    [me, peer.id, supabase, onThreadsChanged]
  );

  const send = useCallback(async () => {
    const text = draft.trim();
    if ((!text && !file) || sending) return;
    setSending(true);
    setSendError(null);
    let imageUrl: string | null = null;
    if (file) {
      try {
        imageUrl = await uploadPostImage(supabase, me, file);
      } catch (e) {
        setSending(false);
        setSendError(e instanceof Error ? e.message : "Image upload failed.");
        return;
      }
    }
    const ok = await sendMessage(text, imageUrl, replyTo?.id ?? null);
    setSending(false);
    if (ok) {
      setDraft("");
      setReplyTo(null);
      clearFile();
      taRef.current?.focus();
    }
  }, [draft, file, me, sending, supabase, sendMessage, clearFile, replyTo]);

  const pickFile = useCallback(
    (f: File | null) => {
      clearFile();
      if (!f) return;
      if (f.size > MAX_DM_IMAGE_BYTES) {
        setSendError("Image is too large — keep it under 5 MB.");
        return;
      }
      setSendError(null);
      setFile(f);
      setFilePreview(URL.createObjectURL(f));
    },
    [clearFile]
  );

  /* Toggle my reaction — optimistic; the realtime echo is deduped. */
  const toggleReaction = useCallback(
    async (messageId: string, emoji: string) => {
      setMenuFor(null);
      const had = (reactions.get(messageId) ?? []).some((r) => r.user_id === me && r.emoji === emoji);
      setReactions((map) => {
        const list = map.get(messageId) ?? [];
        const next = new Map(map);
        next.set(
          messageId,
          had
            ? list.filter((r) => !(r.user_id === me && r.emoji === emoji))
            : [...list, { user_id: me, emoji }]
        );
        return next;
      });
      const { error } = had
        ? await supabase.from("dm_reactions").delete().match({ message_id: messageId, user_id: me, emoji })
        : await supabase.from("dm_reactions").insert({ message_id: messageId, user_id: me, emoji });
      if (error) {
        /* Revert the optimistic flip so a refused write leaves no phantom. */
        setReactions((map) => {
          const list = map.get(messageId) ?? [];
          const next = new Map(map);
          next.set(
            messageId,
            had
              ? [...list, { user_id: me, emoji }]
              : list.filter((r) => !(r.user_id === me && r.emoji === emoji))
          );
          return next;
        });
      }
    },
    [me, reactions, supabase]
  );

  /* Removal. Two kinds, both behind a confirm:
     - Unsend: gone for both sides, only within UNSEND_WINDOW_MS of sending
       (the delete policy enforces the same window server-side).
     - Delete for you: one-way — hides the message from this account only
       (dm_delete_for_me records you in hidden_for). Any message, any age. */
  /* A slow clock so the Unsend control disappears when its window closes. */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);
  const canUnsend = useCallback(
    (m: Dm) => m.sender_id === me && now - new Date(m.created_at).getTime() < UNSEND_WINDOW_MS,
    [me, now]
  );

  const unsend = useCallback(
    async (m: Dm) => {
      setMsgs((xs) => xs.filter((x) => x.id !== m.id));
      setReplyTo((r) => (r?.id === m.id ? null : r));
      const { data } = await supabase.from("direct_messages").delete().eq("id", m.id).select("id");
      if (!data || data.length === 0) {
        /* The window closed between the tap and the request: put it back. */
        setMsgs((xs) => (xs.some((x) => x.id === m.id) ? xs : [...xs, m].sort((a, b) => a.created_at.localeCompare(b.created_at))));
        return;
      }
      onThreadsChanged();
    },
    [supabase, onThreadsChanged]
  );

  const deleteForMe = useCallback(
    async (m: Dm) => {
      setMsgs((xs) => xs.filter((x) => x.id !== m.id));
      setReplyTo((r) => (r?.id === m.id ? null : r));
      await supabase.rpc("dm_delete_for_me", { p_id: m.id });
      onThreadsChanged();
    },
    [supabase, onThreadsChanged]
  );

  /* ── Chat options (the ⋯ at the header's far right) ─────────────
     The peer's standing with me loads when the menu first opens; the
     follow row and "New group with" (friends only) read it. */
  const [options, setOptions] = useState(false);
  const [rel, setRel] = useState<{ is_following: boolean; is_followed_by: boolean; is_friend: boolean } | null>(null);
  const [relBusy, setRelBusy] = useState(false);
  const [reporting, setReporting] = useState(false);
  const optionsRef = useRef<HTMLDivElement>(null);
  useEscapeClose(options, () => setOptions(false));
  useEffect(() => {
    if (!options) return;
    const onDown = (e: MouseEvent) => {
      if (!optionsRef.current?.contains(e.target as Node)) setOptions(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [options]);
  const loadRel = useCallback(async () => {
    const { data } = await supabase.rpc("get_user_profile", { p_user: peer.id });
    const row = (Array.isArray(data) ? data[0] : data) as { is_following?: boolean; is_followed_by?: boolean; is_friend?: boolean } | null;
    setRel({ is_following: !!row?.is_following, is_followed_by: !!row?.is_followed_by, is_friend: !!row?.is_friend });
  }, [supabase, peer.id]);
  const openOptions = useCallback(() => {
    setOptions((v) => !v);
    if (!rel) void loadRel();
  }, [rel, loadRel]);
  const toggleFollow = useCallback(async () => {
    if (relBusy) return;
    setRelBusy(true);
    const fn = rel?.is_following ? "unfollow_user" : "follow_user";
    const { error } = await supabase.rpc(fn, { p_target: peer.id });
    setRelBusy(false);
    if (!error) void loadRel();
  }, [relBusy, rel, supabase, peer.id, loadRel]);
  const deleteThread = useCallback(async () => {
    const { error } = await supabase.rpc("dm_delete_thread_for_me", { p_peer: peer.id });
    if (error) { setSendError("Couldn't delete the conversation — try again."); return; }
    setMsgs([]);
    onThreadsChanged();
    onLeft?.();
  }, [supabase, peer.id, onThreadsChanged, onLeft]);
  const blockPeer = useCallback(async () => {
    const { error } = await supabase.rpc("block_user", { p_target: peer.id });
    if (error) { setSendError("Couldn't block them — try again."); return; }
    window.dispatchEvent(new CustomEvent("blocks-updated"));
    onThreadsChanged();
    onLeft?.();
  }, [supabase, peer.id, onThreadsChanged, onLeft]);

  const runConfirm = useCallback(() => {
    if (!confirmAction) return;
    const action = confirmAction;
    setConfirmAction(null);
    if (action.kind === "unsend") void unsend(action.m);
    else if (action.kind === "delete") void deleteForMe(action.m);
    else if (action.kind === "thread") void deleteThread();
    else void blockPeer();
  }, [confirmAction, unsend, deleteForMe, deleteThread, blockPeer]);

  const optionRow = (icon: IconName, label: string, run: () => void, danger = false, disabled = false) => (
    <button
      key={label}
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={() => { setOptions(false); run(); }}
      className="cursor-pointer"
      style={{ display: "flex", alignItems: "center", gap: 9, width: "100%", textAlign: "left", padding: "8px 10px", borderRadius: 8, border: "none", background: "transparent", color: danger ? "#ff8a80" : "#e8e8ee", fontSize: 13, fontFamily: "inherit", opacity: disabled ? 0.5 : 1, whiteSpace: "nowrap" }}
      onMouseEnter={(e) => { e.currentTarget.style.background = "#1a1a1f"; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
    >
      <Icon name={icon} size={14} /> {label}
    </button>
  );

  const insertAtCaret = useCallback((s: string) => {
    const ta = taRef.current;
    setDraft((cur) => {
      if (!ta) return cur + s;
      const start = ta.selectionStart ?? cur.length;
      const end = ta.selectionEnd ?? start;
      const next = cur.slice(0, start) + s + cur.slice(end);
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(start + s.length, start + s.length);
      });
      return next;
    });
  }, []);

  const canSend = !sending && (draft.trim().length > 0 || !!file);

  const page = variant === "page";
  const hydratedPeer = { ...peer, display_name: peerName === undefined ? peer.display_name : peerName };

  const menuMsg = menuFor ? msgs.find((x) => x.id === menuFor.id) ?? null : null;

  useEffect(() => {
    const ids = [...new Set(msgs.map((m) => m.community_id).filter((x): x is string => !!x))].filter((id) => !inviteMeta.has(id));
    if (ids.length === 0) return;
    let alive = true;
    Promise.all([
      supabase.from("communities").select("id, name, color, avatar_url, is_private, description, kind").in("id", ids),
      supabase.from("community_members").select("community_id").eq("user_id", me).in("community_id", ids),
      Promise.all(ids.map((id) => supabase.from("community_members").select("community_id", { count: "exact", head: true }).eq("community_id", id).then(({ count }) => [id, count ?? 0] as const))),
    ]).then(([{ data: boards }, { data: mine }, counts]) => {
      if (!alive) return;
      const joined = new Set(((mine ?? []) as { community_id: string }[]).map((r) => r.community_id));
      const members = new Map(counts);
      setInviteMeta((prev) => {
        const next = new Map(prev);
        for (const b of (boards ?? []) as { id: string; name: string; color: string | null; avatar_url: string | null; is_private: boolean; description: string | null; kind: string }[]) {
          next.set(b.id, { name: b.name, color: b.color, avatar_url: b.avatar_url, is_private: b.is_private, description: b.description, kind: b.kind, members: members.get(b.id) ?? 0, joined: joined.has(b.id) });
        }
        return next;
      });
    });
    return () => { alive = false; };
    // inviteMeta is read to skip known ids; re-running on it would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msgs, me, supabase]);

  const acceptInvite = async (communityId: string) => {
    if (joining) return;
    setJoining(communityId);
    const { error } = await supabase.rpc("accept_community_invite", { p_community: communityId });
    setJoining(null);
    if (!error) setInviteMeta((prev) => { const next = new Map(prev); const b = next.get(communityId); if (b) next.set(communityId, { ...b, joined: true }); return next; });
  };

  return (
    <div ref={rootRef} style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", position: "relative" }}>
      {/* Per-message menu. */}
      {menuFor && menuMsg && rootRef.current && (
        <DmMessageMenu
          anchor={menuFor.rect}
          root={rootRef.current.getBoundingClientRect()}
          mine={menuMsg.sender_id === me}
          reactions={QUICK_REACTIONS}
          myReactions={new Set((reactions.get(menuMsg.id) ?? []).filter((r) => r.user_id === me).map((r) => r.emoji))}
          canUnsend={canUnsend(menuMsg)}
          hasText={menuMsg.content.trim().length > 0}
          onReact={(e) => { setMenuFor(null); toggleReaction(menuMsg.id, e); }}
          onReply={() => { setMenuFor(null); setReplyTo(menuMsg); taRef.current?.focus(); }}
          onCopy={() => { setMenuFor(null); void navigator.clipboard?.writeText(menuMsg.content); }}
          onUnsend={() => { setMenuFor(null); setConfirmAction({ kind: "unsend", m: menuMsg }); }}
          onDelete={() => { setMenuFor(null); setConfirmAction({ kind: "delete", m: menuMsg }); }}
          onClose={() => setMenuFor(null)}
          /* The release of the press that opened it lands on the scrim. */
          shouldIgnoreClick={() => press.consumeClick() || Date.now() - menuOpenedAt.current < 350}
        />
      )}

      {/* Confirm sheet for unsend / delete-for-you. */}
      {confirmAction && (
        <div
          className="dm-confirm-scrim"
          onClick={() => setConfirmAction(null)}
          role="presentation"
          style={{
            position: "absolute", inset: 0, zIndex: 30,
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: 20, background: "rgba(0,0,0,0.5)",
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="dm-confirm-title"
            onClick={(e) => e.stopPropagation()}
            className="dm-confirm"
            style={{
              width: "min(340px, 100%)",
              padding: "18px 18px 14px",
              borderRadius: 16,
              background: "#0f1016",
              border: "var(--edge)",
              boxShadow: "0 24px 64px rgba(0,0,0,0.6)",
            }}
          >
            <p id="dm-confirm-title" style={{ margin: 0, color: "#f5f5f0", fontFamily: "'Space Grotesk', sans-serif", fontWeight: 700, fontSize: 15 }}>
              {confirmAction.kind === "block" ? `Block @${peer.username}?` : CONFIRM_COPY[confirmAction.kind].title}
            </p>
            <p style={{ margin: "6px 0 0", color: "#9a9aa4", fontSize: 13, lineHeight: 1.5 }}>
              {CONFIRM_COPY[confirmAction.kind].body}
            </p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                style={{
                  padding: "8px 14px", borderRadius: 999, cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 600,
                  background: "#000", border: "var(--edge-strong)", color: "#d5d5dc",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={runConfirm}
                autoFocus
                style={{
                  padding: "8px 16px", borderRadius: 999, cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 700,
                  background: "#e05a5a", border: "1px solid #e05a5a", color: "#fff",
                }}
              >
                {CONFIRM_COPY[confirmAction.kind].button}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Thread header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: page ? "12px 16px" : onBack ? "10px 14px" : "8px 12px",
          borderBottom: "var(--edge)",
          minHeight: page ? 56 : 46,
          flexShrink: 0,
        }}
      >
        {onBack && (
          <button onClick={onBack} style={dmIconBtn} aria-label="Back to conversations">
            <Icon name="arrow-left" size={15} />
          </button>
        )}
        <Link onClick={progressOnClick}
          href={userPath(peer.username)}
          style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0, textDecoration: "none" }}
          title="View profile"
        >
          <UserAvatar size={page ? 40 : 32} username={peer.username} avatarUrl={peer.avatarUrl} seed={peer.id} />
          <span style={{ minWidth: 0 }}>
            <span
              style={{
                display: "block",
                color: "#f5f5f0",
                fontWeight: 600,
                fontSize: page ? 16 : 14,
                lineHeight: 1.2,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {displayName(hydratedPeer)}
              <VerifiedMark id={peer.id} username={peer.username} />
            </span>
            <span style={{ display: "block", color: "#8b8b94", fontSize: page ? 12.5 : 12, lineHeight: 1.2 }}>
              @{peer.username}
            </span>
          </span>
        </Link>
        {/* Far right: chat options, then the dock's close. */}
        <div ref={optionsRef} style={{ marginLeft: "auto", position: "relative", display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
          <button
            type="button"
            onClick={openOptions}
            style={{ ...dmIconBtn, color: options ? "#f5f5f0" : dmIconBtn.color }}
            aria-label="Chat options"
            aria-expanded={options}
            title="Chat options"
          >
            <Icon name="more-horizontal" size={17} />
          </button>
          {onClose && (
            <button onClick={onClose} style={dmIconBtn} aria-label="Close messages">
              <Icon name="x" size={14} />
            </button>
          )}
          {options && (
            <div
              role="menu"
              aria-label="Chat options"
              style={{ position: "absolute", top: "calc(100% + 6px)", right: onClose ? 36 : 0, zIndex: 40, minWidth: 224, padding: 6, borderRadius: 12, background: "#000", border: "var(--edge-strong)", boxShadow: "0 18px 48px rgba(0,0,0,0.6)", display: "flex", flexDirection: "column", gap: 2 }}
            >
              {optionRow("user", "View profile", () => goTo(`/users/${peer.username}`))}
              {optionRow(
                rel?.is_following ? "user-check" : "user-plus",
                rel?.is_following ? "Following" : rel?.is_followed_by ? "Add friend back" : "Add friend",
                () => void toggleFollow(),
                false,
                relBusy
              )}
              {rel?.is_friend && onNewGroup && optionRow("users-round", `New group with @${peer.username}`, () => onNewGroup(peer))}
              <div aria-hidden style={{ height: 1, background: "rgba(255,255,255,0.1)", margin: "4px 2px" }} />
              {optionRow("trash", "Delete conversation", () => setConfirmAction({ kind: "thread" }), true)}
              {optionRow("ban", `Block @${peer.username}`, () => setConfirmAction({ kind: "block" }), true)}
              {optionRow("flag", `Report @${peer.username}`, () => setReporting(true), true)}
            </div>
          )}
        </div>
      </div>
      {reporting && (
        <ReportModal target={{ userId: peer.id, username: peer.username, context: "profile" }} onClose={() => setReporting(false)} />
      )}

      {/* Messages */}
      <div
        ref={listRef}
        className="dm-list"
        onScroll={(e) => {
          const el = e.currentTarget;
          pinnedRef.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
        }}
        style={{
          flex: 1,
          overflowY: "auto",
          padding: page ? "14px 18px" : "10px 12px",
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        {msgs.length === 0 && (
          <p style={{ color: "#8b8b94", fontSize: 13, textAlign: "center", marginTop: 24 }}>
            Say hi to @{peer.username} 👋
          </p>
        )}
        {msgs.map((m, i) => {
          const mine = m.sender_id === me;
          const hasText = m.content.trim().length > 0;
          /* Sent from a Share window: drawn as what was shared. */
          const shared = m.image_url ? null : readShared(m.content);
          const quoted = m.reply_to ? msgs.find((x) => x.id === m.reply_to) ?? null : null;
          const newDay = i === 0 || dayLabel(msgs[i - 1].created_at) !== dayLabel(m.created_at);
          const rxGroups: [string, { count: number; mine: boolean }][] = (() => {
            const g = new Map<string, { count: number; mine: boolean }>();
            for (const r of reactions.get(m.id) ?? []) {
              const e = g.get(r.emoji) ?? { count: 0, mine: false };
              e.count++;
              if (r.user_id === me) e.mine = true;
              g.set(r.emoji, e);
            }
            return [...g.entries()];
          })();
          return (
            <div key={m.id} style={{ display: "contents" }}>
              {newDay && (
                <div
                  style={{
                    alignSelf: "center",
                    margin: "10px 0 2px",
                    fontSize: 11,
                    fontWeight: 700,
                    letterSpacing: 0.6,
                    textTransform: "uppercase",
                    color: "#7f7f89",
                  }}
                >
                  {dayLabel(m.created_at)}
                </div>
              )}
              {/* Their name over the first bubble of each of their runs, iMessage-style. */}
              {/* An invite is its own moment: it always carries the name, even mid-run. */}
              {!mine && (i === 0 || msgs[i - 1].sender_id !== m.sender_id || !!m.community_id || !!msgs[i - 1].community_id) && (
                <div style={{ alignSelf: "flex-start", marginLeft: 34, marginTop: 10, marginBottom: -2, lineHeight: 1.2, fontSize: 11.5, color: "rgba(238,238,245,0.5)" }}>
                  {displayName(hydratedPeer)}
                  <VerifiedMark id={peer.id} username={peer.username} />
                </div>
              )}
              <div
                id={`dm-msg-${m.id}`}
                className="dm-msg-row"
                style={{
                  display: "flex",
                  alignItems: "flex-end",
                  gap: 6,
                  flexDirection: mine ? "row-reverse" : "row",
                  alignSelf: mine ? "flex-end" : "flex-start",
                  maxWidth: page ? "72%" : "85%",
                }}
              >
                {/* Who sent it: their picture sits by the last bubble of each of
                    their runs (a spacer keeps the others aligned), yours ride
                    right in yellow — the iMessage read. */}
                {!mine && (
                  <span style={{ width: 22, height: 22, flexShrink: 0, alignSelf: "flex-end", marginBottom: 2 }}>
                    {(i === msgs.length - 1 || msgs[i + 1].sender_id !== m.sender_id || !!m.community_id || !!msgs[i + 1].community_id) && (
                      <UserAvatar size={22} username={hydratedPeer.username} avatarUrl={hydratedPeer.avatarUrl} seed={hydratedPeer.id} />
                    )}
                  </span>
                )}
                <div
                  className={`dm-bubble${menuFor?.id === m.id ? " is-menu" : ""}`}
                  style={{
                    padding: m.image_url || shared ? 4 : "7px 11px",
                    borderRadius: mine ? "12px 12px 3px 12px" : "12px 12px 12px 3px",
                    background: mine ? YELLOW : "#1e2129",
                    color: mine ? YELLOW_INK : "#f2f2f5",
                    fontSize: page ? 15 : 14.5,
                    lineHeight: 1.4,
                    wordBreak: "break-word",
                    whiteSpace: "pre-wrap",
                    minWidth: 0,
                  }}
                  title={fmtTime(m.created_at)}
                  /* Desktop: left or right click opens the menu; phones:
                     press-and-hold (the click it synthesises afterwards is
                     swallowed). Links and images inside keep their own
                     click. */
                  onPointerDown={(e) => press.onPointerDown(e, m)}
                  onPointerMove={press.onPointerMove}
                  onPointerUp={press.onPointerUp}
                  onPointerCancel={press.onPointerCancel}
                  onClick={(e) => {
                    if (press.consumeClick()) { e.preventDefault(); return; }
                    if ((e.target as HTMLElement).closest("a")) return;
                    if (press.lastPointerType() === "mouse") openMenu(m, e.currentTarget);
                  }}
                  onContextMenu={(e) => { e.preventDefault(); if (press.lastPointerType() === "mouse") openMenu(m, e.currentTarget); }}
                >
                  {m.reply_to && (
                    <div
                      onClick={() => {
                        document
                          .getElementById(`dm-msg-${m.reply_to}`)
                          ?.scrollIntoView({ behavior: "smooth", block: "center" });
                      }}
                      style={{
                        margin: m.image_url ? "3px 7px 4px" : "0 0 5px",
                        padding: "3px 8px",
                        borderLeft: `2px solid ${mine ? "rgba(0,0,0,0.4)" : YELLOW}`,
                        borderRadius: 6,
                        background: mine ? "rgba(0,0,0,0.14)" : "rgba(255,255,255,0.06)",
                        cursor: quoted ? "pointer" : "default",
                        fontSize: 12,
                        lineHeight: 1.3,
                        overflow: "hidden",
                      }}
                    >
                      <span style={{ display: "block", fontWeight: 700, opacity: 0.8 }}>
                        {quoted ? (quoted.sender_id === me ? "You" : displayName(hydratedPeer)) : "Earlier message"}
                      </span>
                      {quoted && (
                        <span
                          style={{
                            display: "block",
                            opacity: 0.75,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {quoted.content.trim() ||
                            (quoted.image_url ? (isGif(quoted.image_url) ? "GIF" : "Photo") : "")}
                        </span>
                      )}
                    </div>
                  )}
                  {m.image_url && (
                    <button type="button" onClick={() => { if (m.image_url) openImage(m.image_url); }} aria-label="Open image" style={{ display: "block", padding: 0, border: "none", background: "none", cursor: "zoom-in" }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={m.image_url}
                        alt={isGif(m.image_url) ? "GIF" : "Photo"}
                        style={{
                          display: "block",
                          maxWidth: page ? 420 : 280,
                          maxHeight: page ? 440 : 320,
                          borderRadius: 9,
                          objectFit: "cover",
                        }}
                      />
                    </button>
                  )}
                  {m.community_id ? (() => {
                    const b = inviteMeta.get(m.community_id);
                    const name = b?.name ?? m.content.replace(/^Invited you to join /, "");
                    const kindLabel = b ? (COMMUNITY_KINDS.find((k) => k.key === b.kind)?.label ?? "Community") : null;
                    const meta = b ? [kindLabel, b.is_private ? "Private" : "Public"].join(" · ") : null;
                    const memberLine = b ? `${b.members} member${b.members === 1 ? "" : "s"}` : null;
                    return (
                      <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "6px 4px 4px", minWidth: 280, maxWidth: 340 }}>
                        <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0, flex: 1 }}>
                          <span style={{ fontSize: 11, opacity: 0.7 }}>{mine ? "You invited them to join" : "Invited you to join"}</span>
                          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <CommunityTile name={name} color={b?.color} avatarUrl={b?.avatar_url} size={40} />
                            <span style={{ minWidth: 0, flex: 1 }}>
                              <span style={{ display: "block", fontSize: 14, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{name}</span>
                              {meta && <span style={{ display: "block", fontSize: 11, opacity: 0.65, marginTop: 2 }}>{meta}</span>}
                            </span>
                          </div>
                          {b?.description && (
                            <span style={{ fontSize: 12, lineHeight: 1.45, opacity: 0.8, display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{b.description}</span>
                          )}
                          {memberLine && (
                            <span style={{ fontSize: 11.5, opacity: 0.7, display: "inline-flex", alignItems: "center", gap: 5 }}><Icon name="users" size={12} /> {memberLine}</span>
                          )}
                        </div>
                        {/* The actions, centred on the right: Join for the
                            invitee until they're in, and the community's own
                            page for everyone — the inviter too. */}
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 6, flexShrink: 0 }}>
                          {!mine && b && !b.joined && (
                            <button type="button" onClick={() => acceptInvite(m.community_id!)} disabled={joining === m.community_id} className="cursor-pointer" style={{ fontSize: 12.5, fontWeight: 700, padding: "9px 18px", borderRadius: 999, background: "#ffb700", border: "none", color: "#1a0e00", fontFamily: "inherit", whiteSpace: "nowrap" }}>
                              {joining === m.community_id ? "Joining…" : "Join"}
                            </button>
                          )}
                          <a href={pathFor.community(m.community_id)} className="no-underline" style={{ fontSize: 12, fontWeight: 700, padding: "8px 14px", borderRadius: 999, background: "#000", border: "var(--edge-strong)", color: "#c9c9d2", whiteSpace: "nowrap", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5 }}>
                            <Icon name="arrow-up-right" size={12} /> View page
                          </a>
                          {!mine && b?.joined && (
                            <span style={{ fontSize: 11, opacity: 0.7, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 4 }}>
                              <Icon name="check" size={11} /> Joined
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })() : shared ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                      {shared.note && <div style={{ padding: "3px 7px 0" }}>{shared.note}</div>}
                      <SharedCard thing={shared.thing} wide={page} />
                    </div>
                  ) : hasText && <div style={{ padding: m.image_url ? "5px 7px 3px" : 0 }}>{m.content}</div>}
                </div>
              </div>
              {rxGroups.length > 0 && (
                <div
                  style={{
                    display: "flex",
                    gap: 4,
                    flexWrap: "wrap",
                    alignSelf: mine ? "flex-end" : "flex-start",
                    maxWidth: "85%",
                    marginTop: -2,
                  }}
                >
                  {rxGroups.map(([emoji, g]) => (
                    <button
                      key={emoji}
                      onClick={() => toggleReaction(m.id, emoji)}
                      aria-label={`${g.mine ? "Remove your" : "Add"} ${emoji} reaction`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 3,
                        padding: "1px 7px",
                        borderRadius: 999,
                        fontSize: 12,
                        lineHeight: "18px",
                        cursor: "pointer",
                        fontFamily: "inherit",
                        border: g.mine ? `1px solid ${YELLOW}` : "var(--edge-strong)",
                        /* Mine is told by its yellow edge, not by a wash. */
                        background: "#000",
                        color: "#e6e6ec",
                      }}
                    >
                      <span style={{ fontSize: 14 }}>{emoji}</span>
                      {g.count > 1 && g.count}
                    </button>
                  ))}
                </div>
              )}
              {m.id === lastMineReadId && (
                <span style={{ alignSelf: "flex-end", color: "#8b8b94", fontSize: 11.5, marginTop: -3 }}>Seen</span>
              )}
            </div>
          );
        })}
      </div>

      {/* Typing indicator — lives outside the scroller so it doesn't
          retrigger the auto-scroll effect. */}
      <div
        onTransitionEnd={repin}
        style={{
          position: "relative",
          zIndex: 1,
          height: peerTyping ? 22 : 0,
          overflow: "hidden",
          transition: "height 0.15s ease",
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: page ? "0 18px" : "0 14px",
          flexShrink: 0,
        }}
        aria-live="polite"
      >
        {peerTyping && (
          <>
            <span style={{ display: "inline-flex", gap: 3 }}>
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="dm-typing-dot"
                  style={{ width: 4, height: 4, borderRadius: "50%", background: YELLOW, display: "inline-block" }}
                />
              ))}
            </span>
            <span style={{ color: "#8b8b94", fontSize: 12 }}>@{peer.username} is typing…</span>
          </>
        )}
      </div>

      {sendError && <p style={{ margin: 0, padding: "6px 12px", color: "#ff9d92", fontSize: 11.5 }}>{sendError}</p>}

      {/* Composer */}
      <div className="dm-composer" style={{ position: "relative", padding: page ? "10px 14px" : "8px 10px", flexShrink: 0 }}>
        {replyTo && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              marginBottom: 6,
              padding: "4px 8px",
              borderLeft: `2px solid ${YELLOW}`,
              borderRadius: 6,
              background: "#000",
            }}
          >
            <div style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 1.3 }}>
              <span style={{ display: "block", color: "#c9c9d4", fontWeight: 700 }}>
                Replying to {replyTo.sender_id === me ? "yourself" : displayName(hydratedPeer)}
              </span>
              <span
                style={{
                  display: "block",
                  color: "#8b8b94",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {replyTo.content.trim() || (replyTo.image_url ? (isGif(replyTo.image_url) ? "GIF" : "Photo") : "")}
              </span>
            </div>
            <button
              onClick={() => setReplyTo(null)}
              aria-label="Cancel reply"
              style={{
                width: 20,
                height: 20,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                border: "none",
                background: "none",
                color: "rgba(255,255,255,0.5)",
                cursor: "pointer",
                padding: 0,
                flexShrink: 0,
              }}
            >
              <Icon name="x" size={11} />
            </button>
          </div>
        )}
        {filePreview && (
          <div style={{ position: "relative", display: "inline-block", marginBottom: 6 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={filePreview} alt="" style={{ height: 56, borderRadius: 8, display: "block" }} />
            <button
              onClick={clearFile}
              aria-label="Remove image"
              style={{
                position: "absolute",
                top: -6,
                right: -6,
                width: 18,
                height: 18,
                borderRadius: 999,
                border: "1px solid rgba(255,255,255,0.2)",
                background: "#1a1c24",
                color: "white",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 0,
              }}
            >
              <Icon name="x" size={10} />
            </button>
          </div>
        )}
        <div style={{ display: "flex", alignItems: "flex-end", gap: 4 }}>
          <textarea
            ref={taRef}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              /* Throttled "keys are moving" ping for the peer's typing
                 indicator; carries only my id, never content. */
              const now = Date.now();
              if (
                e.target.value &&
                now - lastTypingSentRef.current > 2000 &&
                typingChanRef.current?.state === "joined"
              ) {
                lastTypingSentRef.current = now;
                typingChanRef.current.send({ type: "broadcast", event: "typing", payload: { from: me } });
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            /* A copied screenshot or a dragged picture attaches the way
               the image button does; text pastes stay text. */
            onPaste={(e) => {
              const f = imageFromDataTransfer(e.clipboardData);
              if (f) { e.preventDefault(); pickFile(f); }
            }}
            onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
            onDrop={(e) => {
              const f = imageFromDataTransfer(e.dataTransfer);
              if (f) { e.preventDefault(); pickFile(f); }
            }}
            /* iOS scrolls the document to reveal the composer behind the
               keyboard and can leave it there; put the page back. */
            onBlur={() => {
              if (window.matchMedia("(max-width: 639px)").matches) {
                requestAnimationFrame(() => window.scrollTo(0, 0));
              }
            }}
            placeholder="Message…"
            rows={1}
            autoFocus={typeof window === "undefined" || !window.matchMedia("(max-width: 639px)").matches}
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 36,
              maxHeight: 104,
              overflowY: "hidden",
              resize: "none",
              borderRadius: 10,
              border: "var(--edge)",
              background: "#000",
              color: "white",
              fontSize: 14.5,
              lineHeight: "22px",
              padding: "7px 12px",
              outline: "none",
              fontFamily: "inherit",
              boxSizing: "border-box",
            }}
          />
          <span className="dm-picker-anchor dm-emoji-btn" style={{ position: "relative", display: "inline-flex" }}>
            <button
              onClick={() => setPicker(picker === "emoji" ? null : "emoji")}
              style={{ ...dmIconBtn, color: picker === "emoji" ? YELLOW : dmIconBtn.color }}
              aria-label="Add emoji"
              title="Emoji"
            >
              <Icon name="smile" size={17} />
            </button>
            {picker === "emoji" && (
              <EmojiPicker align="right" vertical="above" onPick={insertAtCaret} onClose={() => setPicker(null)} />
            )}
          </span>
          <label style={{ ...dmIconBtn, cursor: "pointer" }} aria-label="Attach image" title="Image">
            <Icon name="image" size={17} />
            <input
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={(e) => {
                pickFile(e.target.files?.[0] ?? null);
                e.target.value = "";
              }}
            />
          </label>
          {giphyEnabled && (
            <span className="dm-picker-anchor" style={{ position: "relative", display: "inline-flex" }}>
              <button
                onClick={() => setPicker(picker === "gif" ? null : "gif")}
                style={{
                  ...dmIconBtn,
                  width: "auto",
                  padding: "0 6px",
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: "0.04em",
                  color: picker === "gif" ? YELLOW : dmIconBtn.color,
                }}
                aria-label="Add a GIF"
                title="GIF"
              >
                GIF
              </button>
              {picker === "gif" && (
                <GifPicker
                  placement="above"
                  align="right"
                  onPick={async (u) => {
                    setPicker(null);
                    const ok = await sendMessage("", u, replyTo?.id ?? null);
                    if (ok) setReplyTo(null);
                  }}
                  onClose={() => setPicker(null)}
                />
              )}
            </span>
          )}
          <button
            onClick={send}
            disabled={!canSend}
            aria-label="Send"
            style={{
              ...dmIconBtn,
              /* Nothing to send yet: a solid quiet disc, not a faded yellow one. */
              background: canSend ? YELLOW : "#000",
              border: canSend ? "none" : "var(--edge)",
              color: canSend ? YELLOW_INK : "#6f6f7c",
              cursor: canSend ? "pointer" : "default",
            }}
          >
            <Icon name="send" size={15} />
          </button>
        </div>
      </div>
    </div>
  );
});

export default DmThread;
