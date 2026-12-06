"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/icons";
import { createClient } from "@/lib/supabase-browser";
import useEscapeClose from "@/lib/useEscapeClose";
import { visibleActions, type MenuActionId } from "@/lib/userMenuPermissions";
import {
  UserMenuCtx,
  type OpenMenuOptions,
  type UserMenuApi,
} from "./userMenuContext";
import ReportModal, { type ReportTarget } from "./ReportModal";
import ProfileView from "./ProfileView";
import { userPath } from "@/lib/urls";
import { useRouter } from "next/navigation";
import { displayName } from "@/lib/names";
import { navigateTo } from "@/lib/progress";
import VerifiedMark from "@/components/VerifiedMark";

export { useUserMenu } from "./userMenuContext";
export type { MenuRoomContext, MenuChatContext, OpenMenuOptions } from "./userMenuContext";

/* ── Row metadata ───────────────────────────────────────────── */

const ROW_META: Record<MenuActionId, { icon: IconName; label: string; danger?: boolean; soon?: boolean }> = {
  view_profile:     { icon: "user", label: "View profile" },
  message:          { icon: "message-circle", label: "Message" },
  favorite:         { icon: "star", label: "Add to favorites" }, // label swapped dynamically
  invite_room:      { icon: "send", label: "Invite to this room" },
  follow:           { icon: "bell", label: "Follow" }, // label swapped dynamically
  mute_audio:       { icon: "volume-x", label: "Mute their audio" },
  hide_camera:      { icon: "camera-off", label: "Hide their camera" },
  block:            { icon: "ban", label: "Block user", danger: true },
  report:           { icon: "flag", label: "Report user", danger: true },
  copy_link:        { icon: "link", label: "Copy profile link" },
  host_stage_pro:   { icon: "mic", label: "Bring on stage — PRO" },
  host_stage_con:   { icon: "mic", label: "Bring on stage — CON" },
  host_to_audience: { icon: "users", label: "Move to audience" },
  host_mute_mic:    { icon: "mic-off", label: "Mute microphone" },
  host_disable_cam: { icon: "video-off", label: "Disable camera" },
  host_end_turn:    { icon: "skip-forward", label: "End speaking turn" },
  host_give_turn:   { icon: "mic", label: "Give speaking turn" },
  host_timeout:     { icon: "timer", label: "Timeout (5 min)", danger: true },
  host_kick:        { icon: "door-open", label: "Remove from room", danger: true },
  host_ban:         { icon: "ban", label: "Ban from discussion", danger: true },
  mod_panel:        { icon: "clipboard-list", label: "Reports & history" },
  mod_warn:         { icon: "alert-triangle", label: "Warn user" },
  mod_suspend:      { icon: "circle-x", label: "Suspend account", danger: true },
  mod_ban_account:  { icon: "hammer", label: "Ban account", danger: true },
};

interface MenuState {
  x: number;
  y: number;
  target: { userId: string; username: string };
  opts: OpenMenuOptions;
}

interface Relationship {
  following: boolean;
  followedBy: boolean;
  blocked: boolean;
  favorite: boolean;
}

/* ── Provider ───────────────────────────────────────────────── */

export default function UserMenuProvider({ children }: { children: React.ReactNode }) {
  const supabase = createClient();
  const router = useRouter();

  const [menu, setMenu] = useState<MenuState | null>(null);
  const [me, setMe] = useState<{ id: string; isModerator: boolean } | null>(null);
  const [rel, setRel] = useState<Relationship | null>(null);
  const [targetDisplayName, setTargetDisplayName] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  /* In-room profile drawer: the debate keeps playing underneath. */
  const [drawerUsername, setDrawerUsername] = useState<string | null>(null);
  useEscapeClose(!!drawerUsername, () => setDrawerUsername(null));
  const [modPanelTarget, setModPanelTarget] = useState<{ userId: string; username: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2500);
  }, []);

  // Track who I am (+ moderator flag) once.
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, session) => {
      if (!session?.user) {
        setMe(null);
        return;
      }
      const userId = session.user.id;
      // Deferred: supabase-js awaits auth-change subscribers, so awaiting
      // another supabase call directly in this callback deadlocks every
      // auth operation that fires an event (signIn, updateUser, …).
      setTimeout(async () => {
        const { data } = await supabase
          .from("users")
          .select("is_moderator")
          .eq("id", userId)
          .single();
        setMe({ id: userId, isModerator: !!data?.is_moderator });
      }, 0);
    });
    return () => subscription.unsubscribe();
  }, [supabase]);

  /** Single-instance open: replaces any currently open menu. */
  const openUserMenu = useCallback<UserMenuApi["openUserMenu"]>(
    (at, target, opts = {}) => {
      setRel(null);
      setTargetDisplayName(null);
      setMenu({ x: at.x, y: at.y, target, opts });

      // Relationship data loads async; rows depending on it enable when ready.
      (async () => {
        const [{ data: prof }, { data: blocks }, { data: favs }] = await Promise.all([
          supabase.rpc("get_user_profile", { p_user: target.userId }),
          supabase.from("user_blocks").select("blocked_id").eq("blocked_id", target.userId),
          supabase.from("user_favorites").select("favorite_id").eq("favorite_id", target.userId),
        ]);
        const row = Array.isArray(prof) ? prof[0] : prof;
        setTargetDisplayName((row?.display_name as string | null) ?? null);
        setRel({
          following: !!row?.is_following,
          followedBy: !!row?.is_followed_by,
          blocked: !!blocks && blocks.length > 0,
          favorite: !!favs && favs.length > 0,
        });
      })();
    },
    [supabase]
  );

  const close = useCallback(() => setMenu(null), []);

  useEscapeClose(!!menu, close);

  // Close on outside click.
  useEffect(() => {
    if (!menu) return;
    function onDoc(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) close();
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [menu, close]);

  // Clamp inside the viewport.
  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const el = menuRef.current;
    const r = el.getBoundingClientRect();
    const x = Math.min(menu.x, window.innerWidth - r.width - 8);
    const y = Math.min(menu.y, window.innerHeight - r.height - 8);
    el.style.left = `${Math.max(8, x)}px`;
    el.style.top = `${Math.max(8, y)}px`;
  }, [menu]);

  /* ── Action handlers ────────────────────────────────────── */

  async function run(id: MenuActionId) {
    if (!menu) return;
    const { target, opts } = menu;
    const room = opts.room;

    const rpcToast = async (fn: string, params: Record<string, unknown>, ok: string) => {
      const { error } = await supabase.rpc(fn, params);
      if (error) showToast("Failed: " + (error.message || fn));
      else showToast(ok);
    };

    switch (id) {
      case "view_profile": {
        const inRoom = /^\/(agora|rooms)\//.test(window.location.pathname);
        if (inRoom) setDrawerUsername(target.username);
        else navigateTo(router, userPath(target.username)); // in place: the app stays loaded
        break;
      }

      case "message":
        window.dispatchEvent(
          new CustomEvent("agora:dm", { detail: { userId: target.userId, username: target.username } })
        );
        break;

      case "favorite": {
        if (!me) return;
        if (rel?.favorite) {
          await supabase.from("user_favorites").delete().eq("user_id", me.id).eq("favorite_id", target.userId);
          showToast(`Removed @${target.username} from favorites`);
        } else {
          const { error } = await supabase
            .from("user_favorites")
            .insert({ user_id: me.id, favorite_id: target.userId });
          if (error)
            showToast(
              error.message.includes("row-level security")
                ? "Favorites are for friends — you both need to follow each other."
                : "Failed: " + error.message
            );
          else showToast(`⭐ @${target.username} added to favorites`);
        }
        break;
      }

      case "invite_room": {
        const m = window.location.pathname.match(/^\/(?:agora|rooms)\/([0-9a-f-]{36})/i);
        if (!m) return;
        const { error } = await supabase.rpc("invite_friend_to_room", {
          p_user: target.userId,
          p_room: m[1],
        });
        if (error) {
          showToast(
            error.message.includes("not_friends")
              ? "You can only invite friends (you both follow each other)."
              : "Couldn't send the invite."
          );
        } else {
          showToast(`Invite sent to @${target.username}`);
        }
        break;
      }

      case "follow": {
        if (!rel) return;
        const fn = rel.following ? "unfollow_user" : "follow_user";
        const { error } = await supabase.rpc(fn, { p_target: target.userId });
        if (error) showToast("Failed: " + error.message);
        else {
          showToast(rel.following ? `Unfollowed @${target.username}` : `Following @${target.username}`);
          window.dispatchEvent(new CustomEvent("profile-updated"));
        }
        break;
      }

      case "mute_audio":
        room?.onToggleLocalMute?.();
        break;

      case "hide_camera":
        room?.onToggleHideCamera?.();
        break;

      case "block": {
        if (!rel) return;
        if (rel.blocked) {
          await rpcToast("unblock_user", { p_target: target.userId }, `Unblocked @${target.username}`);
        } else {
          if (!window.confirm(`Block @${target.username}? You'll unfollow each other and stop seeing their chat messages.`)) return;
          await rpcToast("block_user", { p_target: target.userId }, `Blocked @${target.username}`);
        }
        window.dispatchEvent(new CustomEvent("blocks-updated"));
        window.dispatchEvent(new CustomEvent("profile-updated"));
        break;
      }

      case "report":
        setReportTarget({
          userId: target.userId,
          username: target.username,
          context: opts.chat ? "chat" : room ? "room" : "profile",
          roomId: opts.chat?.roomId ?? room?.roomId ?? null,
          messageId: opts.chat?.messageId ?? null,
          messagePreview: opts.chat?.messagePreview ?? null,
        });
        break;

      case "copy_link":
        try {
          /* Some callers (e.g. a live video tile) pass a LiveKit display
             name rather than a handle. A real handle is [A-Za-z0-9_]; if
             it isn't one, fall back to the id link, which the homepage
             resolves to the profile page. */
          const isHandle = /^[A-Za-z0-9_]{1,30}$/.test(target.username);
          const link = isHandle
            ? `${window.location.origin}${userPath(target.username)}`
            : `${window.location.origin}/?profile=${target.userId}`;
          await navigator.clipboard.writeText(link);
          showToast("Profile link copied");
        } catch {
          showToast("Could not copy link");
        }
        break;

      /* ── Host ── */
      case "host_stage_pro":
      case "host_stage_con": {
        if (!room) return;
        const stance = id === "host_stage_pro" ? "PRO" : "CON";
        await rpcToast(
          "host_set_participant_role",
          { p_room: room.roomId, p_user: target.userId, p_role: "debater", p_stance: stance },
          `@${target.username} is now speaking ${stance}`
        );
        break;
      }

      case "host_to_audience":
        if (!room) return;
        await rpcToast(
          "host_set_participant_role",
          { p_room: room.roomId, p_user: target.userId, p_role: "spectator", p_stance: null },
          `@${target.username} moved to the audience`
        );
        break;

      case "host_mute_mic":
      case "host_disable_cam": {
        if (!room) return;
        const kind = id === "host_mute_mic" ? "audio" : "video";
        const res = await fetch("/api/host-mute", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ roomId: room.roomId, targetUserId: target.userId, kind }),
        });
        showToast(res.ok
          ? kind === "audio" ? `Muted @${target.username}'s mic` : `Disabled @${target.username}'s camera`
          : "Failed — are you still the host?");
        break;
      }

      case "host_end_turn":
        if (room?.onForceTurn && room.targetStance)
          room.onForceTurn(room.targetStance === "PRO" ? "CON" : "PRO");
        break;

      case "host_give_turn":
        if (room?.onForceTurn && room.targetStance) room.onForceTurn(room.targetStance);
        break;

      case "host_timeout":
        if (!room) return;
        if (!window.confirm(`Timeout @${target.username} for 5 minutes? They'll be removed and can't rejoin until it expires.`)) return;
        await rpcToast(
          "host_ban_user",
          { p_room: room.roomId, p_user: target.userId, p_minutes: 5 },
          `@${target.username} timed out for 5 minutes`
        );
        break;

      case "host_kick":
        if (!room) return;
        if (!window.confirm(`Remove @${target.username} from this room? They can rejoin unless you ban them.`)) return;
        await rpcToast(
          "host_kick_user",
          { p_room: room.roomId, p_user: target.userId },
          `@${target.username} removed`
        );
        break;

      case "host_ban":
        if (!room) return;
        if (!window.confirm(`Ban @${target.username} from this discussion? They will not be able to rejoin.`)) return;
        await rpcToast(
          "host_ban_user",
          { p_room: room.roomId, p_user: target.userId, p_minutes: null },
          `@${target.username} banned from this discussion`
        );
        break;

      /* ── Moderator ── */
      case "mod_panel":
        setModPanelTarget(target);
        break;

      case "mod_warn": {
        const reason = window.prompt(`Warning reason for @${target.username}:`);
        if (reason === null) return;
        await rpcToast("mod_warn_user", { p_user: target.userId, p_reason: reason }, "Warning recorded");
        break;
      }

      case "mod_suspend":
        if (!window.confirm(`Suspend @${target.username}'s account for 7 days?`)) return;
        await rpcToast("mod_suspend_user", { p_user: target.userId, p_days: 7 }, "Account suspended for 7 days");
        break;

      case "mod_ban_account":
        if (!window.confirm(`PERMANENTLY ban @${target.username}'s account?`)) return;
        await rpcToast("mod_suspend_user", { p_user: target.userId, p_days: null }, "Account banned");
        break;
    }
    close();
  }

  /* ── Render ─────────────────────────────────────────────── */

  const sections = menu
    ? visibleActions({
        signedIn: !!me,
        isSelf: me?.id === menu.target.userId,
        inRoom: !!menu.opts.room || /^\/(?:agora|rooms)\/[0-9a-f-]{36}/i.test(window.location.pathname),
        targetIsDebater: !!menu.opts.room?.targetIsDebater,
        targetIsSpectator: !!menu.opts.room?.targetIsSpectator,
        isHost: !!menu.opts.room?.isHost,
        timerActive: !!menu.opts.room?.timerActive,
        targetHasTurn: !!menu.opts.room?.targetHasTurn,
        isModerator: !!me?.isModerator,
        hideViewProfile: menu.opts.hideViewProfile,
      })
    : null;

  function rowLabel(id: MenuActionId): string {
    if (!menu) return ROW_META[id].label;
    if (id === "favorite") {
      if (!rel) return "Favorites…";
      if (rel.favorite) return "Remove from favorites";
      if (!(rel.following && rel.followedBy)) return "Add to favorites (friends only)";
      return "Add to favorites";
    }
    if (id === "follow") {
      if (!rel) return "Follow…";
      if (rel.following) return "Unfollow";
      if (rel.followedBy) return "Follow back (add friend)";
      return "Follow";
    }
    if (id === "block" && rel?.blocked) return "Unblock user";
    if (id === "mute_audio" && menu.opts.room?.audioMutedLocally) return "Unmute their audio";
    if (id === "hide_camera" && menu.opts.room?.cameraHiddenLocally) return "Show their camera";
    return ROW_META[id].label;
  }

  function rowDisabled(id: MenuActionId): boolean {
    if (ROW_META[id].soon) return true;
    if ((id === "follow" || id === "block" || id === "favorite") && !rel) return true;
    if (id === "favorite" && rel && !rel.favorite && !(rel.following && rel.followedBy)) return true;
    return false;
  }

  const renderRows = (ids: MenuActionId[]) =>
    ids.map((id) => (
      <button
        key={id}
        className={`user-menu-row${ROW_META[id].danger ? " danger" : ""}`}
        disabled={rowDisabled(id)}
        onClick={() => run(id)}
      >
        <span className="user-menu-emoji"><Icon name={ROW_META[id].icon} size={14} /></span>
        {rowLabel(id)}
        {ROW_META[id].soon && <span className="user-menu-soon">soon</span>}
      </button>
    ));

  const api: UserMenuApi = { openUserMenu };

  return (
    <UserMenuCtx.Provider value={api}>
      {children}

      {menu && sections && (
        <div
          ref={menuRef}
          className="user-menu"
          style={{ left: menu.x, top: menu.y }}
          role="menu"
        >
          <div className="user-menu-header">
            {displayName({ display_name: targetDisplayName, username: menu.target.username })}
            <VerifiedMark id={menu.target.userId} username={menu.target.username} />
            {targetDisplayName?.trim() && (
              <span style={{ display: "block", fontWeight: 400, fontSize: "0.85em" }}>
                @{menu.target.username}
              </span>
            )}
          </div>
          {renderRows(sections.standard)}
          {sections.host.length > 0 && (
            <>
              <div className="user-menu-divider" />
              <div className="user-menu-section-label">Host controls</div>
              {renderRows(sections.host)}
            </>
          )}
          {sections.moderator.length > 0 && (
            <>
              <div className="user-menu-divider" />
              <div className="user-menu-section-label">Moderation</div>
              {renderRows(sections.moderator)}
            </>
          )}
        </div>
      )}

      <ReportModal target={reportTarget} onClose={() => setReportTarget(null)} />

      {drawerUsername && (
        <div
          className="fixed inset-0 z-[950]"
          style={{ background: "rgba(0,0,0,0.45)" }}
          onClick={() => setDrawerUsername(null)}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="absolute right-0 top-0 h-full overflow-y-auto"
            style={{
              width: "min(620px, 94vw)",
              background: "rgba(9,9,14,0.97)",
              borderLeft: "1px solid rgba(255,255,255,0.10)",
              boxShadow: "-24px 0 64px rgba(0,0,0,0.55)",
              backdropFilter: "blur(10px)",
              animation: "ag-drawer-in 0.25s cubic-bezier(0.2, 0.9, 0.3, 1)",
            }}
          >
            <div className="flex items-center justify-between px-5 pt-4">
              <span style={{ color: "#8b8b94", fontSize: 12.5, fontFamily: "'DM Sans', sans-serif" }}>
                Profile — the discussion keeps playing
              </span>
              <button
                onClick={() => setDrawerUsername(null)}
                className="cursor-pointer"
                aria-label="Close profile"
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 9,
                  border: "none",
                  background: "rgba(255,255,255,0.08)",
                  color: "rgba(255,255,255,0.7)",
                }}
              >
                <Icon name="x" size={14} />
              </button>
            </div>
            <ProfileView username={drawerUsername} embedded />
          </aside>
          <style>{`@keyframes ag-drawer-in { from { transform: translateX(40px); opacity: 0; } to { transform: none; opacity: 1; } }`}</style>
        </div>
      )}

      {modPanelTarget && (
        <ModerationPanel
          target={modPanelTarget}
          onClose={() => setModPanelTarget(null)}
        />
      )}

      {toast && <div className="user-menu-toast">{toast}</div>}
    </UserMenuCtx.Provider>
  );
}

/* ── Moderation panel (reports, notes, history) ─────────────── */

interface ModData {
  suspended_until: string | null;
  reports: {
    id: string; reason: string; context: string; description: string | null;
    message_content: string | null; status: string; created_at: string;
  }[];
  notes: { note: string; created_at: string; author: string | null }[];
}

function ModerationPanel({
  target,
  onClose,
}: {
  target: { userId: string; username: string };
  onClose: () => void;
}) {
  const supabase = createClient();
  const [data, setData] = useState<ModData | null>(null);
  /* Whether the suspension still runs, read when the record arrives. */
  const [suspended, setSuspended] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(
    () =>
      supabase.rpc("mod_get_user_moderation", {
        p_user: target.userId,
      }).then(({ data: d, error: e }) => {
        if (e) { setError(e.message); return; }
        const record = d as ModData;
        setData(record);
        setSuspended(!!record.suspended_until && new Date(record.suspended_until).getTime() > Date.now());
      }),
    [supabase, target.userId]
  );

  useEffect(() => {
    load();
  }, [load]);

  async function addNote() {
    if (!note.trim()) return;
    setSaving(true);
    const { error: e } = await supabase.rpc("mod_add_note", {
      p_user: target.userId,
      p_note: note.trim(),
    });
    setSaving(false);
    if (e) setError(e.message);
    else {
      setNote("");
      load();
    }
  }

  async function unsuspend() {
    await supabase.rpc("mod_unsuspend_user", { p_user: target.userId });
    load();
  }

  return (
    <div
      className="fixed inset-0 z-[1250] flex items-center justify-center p-5"
      style={{ background: "rgba(0,0,0,0.8)", backdropFilter: "blur(4px)", animation: "modalIn 0.2s ease" }}
      onClick={onClose}
    >
      <div
        className="w-full overflow-y-auto"
        style={{
          maxWidth: 520,
          maxHeight: "85vh",
          background: "rgba(18,18,21,0.97)",
          border: "1px solid var(--border)",
          borderRadius: 20,
          padding: "22px 22px 20px",
          boxShadow: "0 24px 80px rgba(0,0,0,0.6)",
          animation: "modalPanelIn 0.25s cubic-bezier(0.25,0.46,0.45,0.94)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 style={{ fontFamily: "'DM Sans', sans-serif", fontSize: 17, fontWeight: 700, letterSpacing: "-0.02em", color: "var(--text-primary)" }}>
            Moderation — @{target.username}
          </h2>
          <button
            onClick={onClose}
            className="flex items-center justify-center cursor-pointer"
            style={{ width: 28, height: 28, borderRadius: 8, color: "var(--text-muted)", background: "rgba(255,255,255,0.04)", border: "1px solid var(--border)" }}
          >
            <Icon name="x" size={13} />
          </button>
        </div>

        {error && (
          <div style={{ background: "#111114", border: "1px solid #26262e", borderRadius: 10, color: "#ff8a80", fontSize: 12.5, padding: "9px 12px", marginBottom: 14 }}>
            {error}
          </div>
        )}

        {!data && !error && (
          <div className="py-8 text-center" style={{ color: "var(--text-muted)", fontSize: 13 }}>Loading…</div>
        )}

        {data && (
          <>
            {suspended && (
              <div className="flex items-center justify-between gap-3" style={{ background: "#111114", border: "1px solid #26262e", borderRadius: 10, padding: "9px 12px", marginBottom: 14 }}>
                <span style={{ color: "#fca5a5", fontSize: 12.5 }}>
                  Suspended until{" "}
                  {new Date(data.suspended_until!).getFullYear() > 9000
                    ? "forever (banned)"
                    : new Date(data.suspended_until!).toLocaleString()}
                </span>
                <button
                  onClick={unsuspend}
                  className="cursor-pointer shrink-0"
                  style={{ padding: "5px 12px", borderRadius: 100, background: "rgba(255,255,255,0.06)", border: "1px solid var(--border)", color: "var(--text-primary)", fontSize: 11.5, fontWeight: 600 }}
                >
                  Lift suspension
                </button>
              </div>
            )}

            <SectionTitle>Reports ({data.reports.length})</SectionTitle>
            {data.reports.length === 0 ? (
              <EmptyLine>No reports against this user.</EmptyLine>
            ) : (
              <div className="flex flex-col gap-2 mb-4">
                {data.reports.slice(0, 10).map((r) => (
                  <div key={r.id} style={{ background: "rgba(255,255,255,0.03)", border: "1px solid var(--border)", borderRadius: 10, padding: "9px 12px" }}>
                    <div className="flex items-center gap-2" style={{ fontSize: 12, marginBottom: 2 }}>
                      <span style={{ color: "#fca5a5", fontWeight: 600 }}>{r.reason.replace(/_/g, " ")}</span>
                      <span style={{ color: "var(--text-dim)" }}>· {r.context} · {r.status}</span>
                      <span style={{ color: "var(--text-dim)", marginLeft: "auto" }}>{new Date(r.created_at).toLocaleDateString()}</span>
                    </div>
                    {r.message_content && (
                      <div style={{ color: "var(--text-muted)", fontSize: 12, fontStyle: "italic" }}>&ldquo;{r.message_content}&rdquo;</div>
                    )}
                    {r.description && (
                      <div style={{ color: "var(--text-muted)", fontSize: 12 }}>{r.description}</div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <SectionTitle>Moderation history & notes ({data.notes.length})</SectionTitle>
            {data.notes.length === 0 ? (
              <EmptyLine>No notes yet.</EmptyLine>
            ) : (
              <div className="flex flex-col gap-1.5 mb-4">
                {data.notes.slice(0, 15).map((n, i) => (
                  <div key={i} style={{ fontSize: 12.5, color: "var(--text-muted)", lineHeight: 1.5 }}>
                    <span style={{ color: "var(--text-dim)" }}>
                      {new Date(n.created_at).toLocaleDateString()} {n.author ? `· @${n.author}` : ""} —{" "}
                    </span>
                    {n.note}
                  </div>
                ))}
              </div>
            )}

            <div className="flex gap-2 mt-3">
              <input
                value={note}
                onChange={(e) => setNote(e.target.value.slice(0, 2000))}
                placeholder="Add a moderator note…"
                className="flex-1 outline-none"
                style={{ height: 38, padding: "0 12px", background: "rgba(255,255,255,0.04)", border: "1px solid var(--border)", borderRadius: 10, color: "var(--text-primary)", fontSize: 13 }}
                onKeyDown={(e) => { if (e.key === "Enter") addNote(); }}
              />
              <button
                onClick={addNote}
                disabled={saving || !note.trim()}
                className="cursor-pointer off-solid shrink-0"
                style={{ padding: "0 18px", borderRadius: 100, background: "var(--accent-blue)", border: "none", color: "#fff", fontSize: 13, fontWeight: 600 }}
              >
                {saving ? "…" : "Add"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: "rgba(255,255,255,0.5)", marginBottom: 8 }}>
      {children}
    </div>
  );
}

function EmptyLine({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 12.5, color: "var(--text-dim)", marginBottom: 14 }}>{children}</div>;
}
