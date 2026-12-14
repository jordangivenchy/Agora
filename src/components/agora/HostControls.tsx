"use client";

/* Host Controls — the curation surface only hosts and co-hosts see.
   Deliberately compact: a pill above the control bar that unfolds into a
   small panel, never a dashboard. Four tabs, and one way up per room
   (stage.ts has the model; the Room tab switches it):

     The line (queue)
       Line     — raised hands in order: Bring up next / Dismiss
       Audience — searchable list: Profile / Remove
     Panel
       Requests — raised hands: Bring up / Dismiss
       Audience — searchable list: Invite / Make speaker / Profile / Remove
     Both
       Stage    — current speakers: Mute / To audience / (host) co-host mgmt
       Room     — the mode, lock requests, mute all, end discussion

   A database without the mode column shows both sets, as it did before.
   Moving someone on or off the stage goes through the database's
   functions, which check who is asking; realtime pushes the result to
   every client, and the call's permissions are made to match at once
   (lib/stagePermissions). */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { createClient } from "@/lib/supabase-browser";
import type { User } from "@supabase/supabase-js";
import {
  type StageParticipant,
  type StageRole,
  type StageMode,
  deriveStageRole,
  handsUp,
  inviteTimeLeft,
  INVITE_OPEN_MS,
  isHostRole,
  ROLE_LABEL,
  missingFunction,
  stageMode,
  stageRefusalText,
} from "./stage";
import { syncStagePermissions } from "@/lib/stagePermissions";
import type { DebateRoom } from "@/types/database";
import { displayName } from "@/lib/names";
import { MAX_THUMB_BYTES, makeSquareThumb } from "@/lib/thumbs";

interface Props {
  room: DebateRoom & {
    speaker_requests_locked?: boolean;
    queue_auto_advance?: boolean;
    mic_user_id?: string | null;
    stage_mode?: string | null;
    thumbnail_url?: string | null;
  };
  participants: StageParticipant[];
  currentUser: User;
  myRole: StageRole;
  onChanged: () => void;
}

type Tab = "requests" | "audience" | "stage" | "room";

const MIGRATION_HINT =
  "This needs the stage-roles migration (supabase/migrations/20260814_agora_stage_roles.sql) applied to the database.";

export default function HostControls({ room, participants, currentUser, myRole, onChanged }: Props) {
  const supabase = useMemo(() => createClient(), []);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("requests");
  /* HLS broadcast for audience overflow — hidden until the S3 env exists. */
  const [hlsConfigured, setHlsConfigured] = useState(false);
  const [hlsEgressId, setHlsEgressId] = useState<string | null>(null);
  const [hlsLive, setHlsLive] = useState(!!room.hls_url);
  const [hlsBusy, setHlsBusy] = useState(false);
  const [hlsError, setHlsError] = useState<string | null>(null);

  useEffect(() => {
    // On open: whether the HLS broadcast can be offered here.
    if (!open) return;
    fetch("/api/egress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: room.id, action: "status" }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.hlsConfigured === "boolean") setHlsConfigured(d.hlsConfigured);
        setHlsLive(!!room.hls_url);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, room.id]);

  const toggleHls = async () => {
    setHlsBusy(true);
    setHlsError(null);
    try {
      const body = hlsLive
        ? hlsEgressId
          ? { roomId: room.id, action: "stop", egressId: hlsEgressId }
          : { roomId: room.id, action: "stop_all" }
        : { roomId: room.id, action: "start_hls" };
      const res = await fetch("/api/egress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await res.json();
      if (!res.ok) {
        setHlsError(d.error === "hls_not_configured" ? "HLS storage isn't configured yet." : d.error || "HLS failed");
      } else if (hlsLive) {
        setHlsLive(false);
        setHlsEgressId(null);
      } else {
        setHlsLive(true);
        setHlsEgressId(d.egressId ?? null);
      }
    } catch {
      setHlsError("HLS failed — try again.");
    } finally {
      setHlsBusy(false);
    }
  };
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isPrimaryHost = currentUser.id === room.host_id;

  /* Thumbnail changer — primary host only (storage RLS scopes writes to the
     host's own folder). Upsert overwrites the old art, so no orphans. */
  const [thumbUrl, setThumbUrl] = useState<string | null>(room.thumbnail_url ?? null);
  const [thumbBusy, setThumbBusy] = useState(false);
  const [thumbError, setThumbError] = useState<string | null>(null);
  const thumbInputRef = useRef<HTMLInputElement | null>(null);

  const changeThumbnail = async (file: File) => {
    setThumbError(null);
    if (file.size > MAX_THUMB_BYTES) {
      setThumbError("Image too large — 5MB max.");
      return;
    }
    setThumbBusy(true);
    try {
      const blob = await makeSquareThumb(file);
      const path = `${room.host_id}/${room.id}.webp`;
      const { error: upErr } = await supabase.storage
        .from("thumbnails")
        .upload(path, blob, { upsert: true, cacheControl: "3600", contentType: "image/webp" });
      if (upErr) throw new Error(upErr.message);
      const { data: urlData } = supabase.storage.from("thumbnails").getPublicUrl(path);
      const { error: dbErr } = await supabase
        .from("debate_rooms")
        .update({ thumbnail_url: urlData.publicUrl })
        .eq("id", room.id);
      if (dbErr) throw new Error(dbErr.message);
      /* Cache-bust the preview — the storage URL is stable across upserts. */
      setThumbUrl(`${urlData.publicUrl}?t=${Date.now()}`);
      onChanged();
    } catch (e) {
      setThumbError(e instanceof Error && e.message ? e.message : "Thumbnail update failed — try again.");
    } finally {
      setThumbBusy(false);
    }
  };

  const active = useMemo(
    () => participants.filter((p) => !p.left_at && p.user_id !== currentUser.id),
    [participants, currentUser.id]
  );
  const withRole = useMemo(
    () => active.map((p) => ({ p, role: deriveStageRole(p, room) })),
    [active, room]
  );
  /* Everyone with a hand up, first to raise first: the line in a queue
     room, the requests in a panel room. */
  const requests = useMemo(() => handsUp(active, room), [active, room]);
  /* Which way up this room runs; null for a database without the column
     (both sets of controls, as before). */
  const mode = stageMode(room);
  const line = mode !== "panel";
  const panel = mode !== "queue";
  const audienceList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return withRole
      .filter(({ role }) => role === "audience")
      .filter(
        ({ p }) =>
          !q ||
          (p.user?.username ?? "").toLowerCase().includes(q) ||
          displayName(p.user).toLowerCase().includes(q)
      );
  }, [withRole, search]);
  const stageList = useMemo(
    () => withRole.filter(({ role }) => onStageRole(role)),
    [withRole]
  );

  function onStageRole(role: StageRole) {
    return role !== "audience";
  }

  /* `stage`: the action changed who is on the stage, so the call's
     permissions are made to match now: the person brought up can speak
     within a moment, and one sent back stops being heard, without
     waiting on their own page to notice. */
  async function run(
    key: string,
    fn: () => PromiseLike<{ error: { message: string } | null }>,
    opts: { stage?: boolean } = {}
  ) {
    setBusy(key);
    setNotice(null);
    try {
      const { error } = await fn();
      if (error) {
        const missingSchema = /stage_role|stage_invites|speaker_requests_locked/.test(error.message);
        setNotice(missingSchema ? MIGRATION_HINT : stageRefusalText(error.message));
      } else {
        if (opts.stage) void syncStagePermissions(room.id);
        onChanged();
      }
    } finally {
      setBusy(null);
    }
  }

  /* Invites that are still waiting for an answer (two minutes, then they
     lapse): their rows read "Invited" instead of offering another. */
  const [invites, setInvites] = useState<{ invitee_id: string; created_at: string }[]>([]);
  const [invitesReadAt, setInvitesReadAt] = useState(0);
  const loadInvites = useCallback(async () => {
    const { data } = await supabase
      .from("stage_invites")
      .select("invitee_id, created_at")
      .eq("room_id", room.id)
      .eq("status", "pending")
      .gt("created_at", new Date(Date.now() - INVITE_OPEN_MS).toISOString());
    setInvites(data ?? []);
    setInvitesReadAt(Date.now());
  }, [supabase, room.id]);
  useEffect(() => {
    if (!open) return;
    queueMicrotask(() => void loadInvites());
    const channel = supabase
      .channel(`agora-host-invites-${room.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "stage_invites", filter: `room_id=eq.${room.id}` },
        () => void loadInvites()
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [open, loadInvites, supabase, room.id]);
  /* When the next one lapses, look again. */
  useEffect(() => {
    if (!open || invites.length === 0) return;
    const soonest = Math.min(...invites.map((i) => inviteTimeLeft(i.created_at, invitesReadAt)));
    const t = setTimeout(() => void loadInvites(), Math.max(1000, soonest + 500));
    return () => clearTimeout(t);
  }, [open, invites, invitesReadAt, loadInvites]);
  const invited = useMemo(() => new Set(invites.map((i) => i.invitee_id)), [invites]);

  const invite = (p: StageParticipant) =>
    run(`invite-${p.user_id}`, async () => {
      const sent = await supabase.from("stage_invites").insert({
        room_id: room.id,
        inviter_id: currentUser.id,
        invitee_id: p.user_id,
      });
      if (!sent.error) void loadInvites();
      return sent;
    });

  /* Moving someone on or off the stage is the database's
     host_set_stage_role: it checks the asker is a host of this room (the
     owner, for making or unmaking a co-host) before it writes. The direct
     write stays only for a database that doesn't have the function yet. */
  const setStageRole = async (p: StageParticipant, role: "cohost" | "speaker" | "audience") => {
    const asked = await supabase.rpc("host_set_stage_role", {
      p_room: room.id,
      p_user: p.user_id,
      p_stage_role: role,
    });
    if (!missingFunction(asked.error)) return asked;
    return supabase
      .from("debate_participants")
      .update({ stage_role: role, hand_raised_at: null })
      .eq("id", p.id);
  };

  const makeSpeaker = (p: StageParticipant) =>
    run(`speaker-${p.user_id}`, () => setStageRole(p, "speaker"), { stage: true });

  const dismiss = (p: StageParticipant) =>
    run(`dismiss-${p.user_id}`, async () =>
      supabase.from("debate_participants").update({ hand_raised_at: null }).eq("id", p.id)
    );

  const setMuted = (p: StageParticipant, muted: boolean) =>
    run(`mute-${p.user_id}`, async () =>
      supabase.from("debate_participants").update({ mic_muted: muted }).eq("id", p.id)
    );

  /* Whoever is at the mic steps down from it (which frees the mic for
     the line too); anyone else just goes back to their seat. */
  const toAudience = (p: StageParticipant) =>
    run(
      `down-${p.user_id}`,
      () =>
        p.user_id === room.mic_user_id
          ? supabase.rpc("step_down_from_mic", { p_room: room.id })
          : setStageRole(p, "audience"),
      { stage: true }
    );

  const removeFromSpace = (p: StageParticipant) =>
    run(
      `remove-${p.user_id}`,
      async () =>
        supabase
          .from("debate_participants")
          .update({ left_at: new Date().toISOString() })
          .eq("id", p.id),
      { stage: true }
    );

  const setCohost = (p: StageParticipant, make: boolean) =>
    run(`cohost-${p.user_id}`, () => setStageRole(p, make ? "cohost" : "speaker"));

  /* Through the database's function, so a co-host can do it too: the
     room's own row is only its owner's to write, and a co-host's press
     used to change nothing and say nothing. */
  const toggleLock = () =>
    run("lock", async () => {
      const locked = !room.speaker_requests_locked;
      const asked = await supabase.rpc("host_lock_speaker_requests", { p_room: room.id, p_locked: locked });
      if (!missingFunction(asked.error)) return asked;
      return supabase.from("debate_rooms").update({ speaker_requests_locked: locked }).eq("id", room.id);
    });

  /* The line, or a panel. Switching to a panel frees the mic spot (whoever
     held it stays on the stage as a speaker) and stops the line advancing
     by itself. */
  const setMode = (next: StageMode) =>
    run("mode", async () => supabase.rpc("host_set_stage_mode", { p_room: room.id, p_mode: next }));

  /* ── Speaker queue: bring the front of the line to the mic, or let it
     advance automatically whenever the mic frees (open-mic mode). ── */
  const bringUpNext = () =>
    run("advance", async () => supabase.rpc("advance_speaker_queue", { p_room: room.id }), { stage: true });

  const toggleAutoAdvance = () =>
    run("auto", async () =>
      supabase
        .from("debate_rooms")
        .update({ queue_auto_advance: !room.queue_auto_advance })
        .eq("id", room.id)
    );

  const muteAllSpeakers = () =>
    run("muteall", async () =>
      supabase
        .from("debate_participants")
        .update({ mic_muted: true })
        .eq("room_id", room.id)
        .eq("stage_role", "speaker")
        .is("left_at", null)
    );

  const endDiscussion = () => {
    if (!window.confirm("End this discussion for everyone?")) return Promise.resolve();
    return run("end", async () =>
      supabase.from("debate_rooms").update({ status: "ended" }).eq("id", room.id)
    );
  };

  return (
    <div className="ag-host">

      <button
        className={`ag-ctl ag-ctl--host ${open ? "open" : ""}`}
        onClick={() => setOpen((o) => !o)}
        title="Host controls"
        aria-expanded={open}
      >
        <span className="ag-ctl-ico"><CrownIcon /></span>
        <span className="ag-ctl-label">Host controls</span>
        {requests.length > 0 && <span className="ag-host-badge">{requests.length}</span>}
      </button>

      {open && (
        <div className="ag-host-panel">
          <div className="ag-host-tabs">
            {(
              [
                ["requests", `${mode === "queue" ? "Line" : "Requests"}${requests.length ? ` · ${requests.length}` : ""}`],
                ["audience", "Audience"],
                ["stage", "Stage"],
                ["room", "Room"],
              ] as [Tab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                className={`ag-host-tab ${tab === key ? "active" : ""}`}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>

          {notice && <div className="ag-host-notice">{notice}</div>}

          <div className="ag-host-body">
            {tab === "requests" && (
              <>
                {line && (
                  <div className="ag-host-row ag-host-queuectl">
                    <button
                      className="ag-host-act primary"
                      disabled={busy !== null || requests.length === 0}
                      onClick={bringUpNext}
                      title={
                        room.mic_user_id
                          ? "Swap the mic to the next person in line"
                          : "Bring the front of the line to the mic"
                      }
                    >
                      <Icon name="mic" size={13} /> Bring up next
                    </button>
                    {isPrimaryHost && (
                      <button
                        className={`ag-host-act ${room.queue_auto_advance ? "primary" : ""}`}
                        disabled={busy !== null}
                        onClick={toggleAutoAdvance}
                        title="When on, the mic passes to the next in line automatically whenever it frees"
                      >
                        Auto-advance: {room.queue_auto_advance ? "On" : "Off"}
                      </button>
                    )}
                  </div>
                )}
                {requests.length === 0 && (
                  <div className="ag-host-empty">{mode === "queue" ? "Nobody is in line." : "No raised hands."}</div>
                )}
                {requests.map((p, i) => (
                  <div key={p.id} className="ag-host-row">
                    {mode === "queue" ? (
                      <span className="ag-host-pos" aria-label={`Number ${i + 1} in line`}>{i + 1}</span>
                    ) : (
                      <span className="ag-host-hand"><Icon name="hand" size={13} /></span>
                    )}
                    <RowIdentity p={p} role="audience" />
                    {/* A panel: they asked, so bring them straight up (their
                        mic arrives muted). The line has "Bring up next". A
                        database without the mode keeps the older Invite. */}
                    {mode === "panel" && (
                      <button className="ag-host-act primary" disabled={busy !== null} onClick={() => makeSpeaker(p)}>
                        Bring up
                      </button>
                    )}
                    {mode === null && (
                      <button
                        className="ag-host-act primary"
                        disabled={busy !== null || invited.has(p.user_id)}
                        onClick={() => invite(p)}
                      >
                        {invited.has(p.user_id) ? "Invited" : "Invite"}
                      </button>
                    )}
                    <button className="ag-host-act" disabled={busy !== null} onClick={() => dismiss(p)}>
                      Dismiss
                    </button>
                  </div>
                ))}
              </>
            )}

            {tab === "audience" && (
              <>
                <input
                  className="ag-host-search"
                  placeholder="Search audience…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {audienceList.length === 0 && <div className="ag-host-empty">Nobody here matches.</div>}
                {audienceList.map(({ p }) => (
                  <div key={p.id} className="ag-host-row">
                    {p.hand_raised_at && <span className="ag-host-hand"><Icon name="hand" size={13} /></span>}
                    <RowIdentity p={p} role="audience" />
                    {/* Bringing someone of your choosing onto the stage is
                        what a panel is; the line has one way up. */}
                    {panel && (
                      <>
                        <button
                          className="ag-host-act primary"
                          disabled={busy !== null || invited.has(p.user_id)}
                          onClick={() => invite(p)}
                        >
                          {invited.has(p.user_id) ? "Invited" : "Invite"}
                        </button>
                        <button className="ag-host-act" disabled={busy !== null} onClick={() => makeSpeaker(p)}>
                          Make speaker
                        </button>
                      </>
                    )}
                    <a className="ag-host-act" href={`/users/${p.user?.username}`} target="_blank" rel="noreferrer">
                      Profile
                    </a>
                    <button className="ag-host-act danger" disabled={busy !== null} onClick={() => removeFromSpace(p)}>
                      Remove
                    </button>
                  </div>
                ))}
              </>
            )}

            {tab === "stage" && (
              <>
                {stageList.length === 0 && <div className="ag-host-empty">Stage is empty.</div>}
                {stageList.map(({ p, role }) => (
                  <div key={p.id} className="ag-host-row">
                    <RowIdentity p={p} role={role} />
                    <button
                      className="ag-host-act"
                      disabled={busy !== null}
                      onClick={() => setMuted(p, !p.mic_muted)}
                    >
                      {p.mic_muted ? "Unmute" : "Mute"}
                    </button>
                    {!isHostRole(role) && (
                      <button className="ag-host-act" disabled={busy !== null} onClick={() => toAudience(p)}>
                        To audience
                      </button>
                    )}
                    {isPrimaryHost && role === "speaker" && (
                      <button className="ag-host-act" disabled={busy !== null} onClick={() => setCohost(p, true)}>
                        Co-host
                      </button>
                    )}
                    {isPrimaryHost && role === "cohost" && (
                      <button className="ag-host-act" disabled={busy !== null} onClick={() => setCohost(p, false)}>
                        Demote
                      </button>
                    )}
                  </div>
                ))}
              </>
            )}

            {tab === "room" && (
              <div className="ag-host-roomctl">
                {mode && (
                  <div className="ag-host-sect ag-host-sect--top">
                    <div className="ag-host-sect-title">How people come up to speak</div>
                    <div className="ag-host-mode" role="radiogroup" aria-label="How people come up to speak">
                      {(
                        [
                          ["queue", "The line"],
                          ["panel", "Panel"],
                        ] as [StageMode, string][]
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          role="radio"
                          aria-checked={mode === key}
                          className={`ag-host-mode-opt${mode === key ? " is-on" : ""}`}
                          disabled={busy !== null}
                          onClick={() => mode !== key && setMode(key)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div className="ag-host-finehint">
                      {mode === "queue"
                        ? "A raised hand joins the line. You bring the front of the line to the mic, one speaker at a time."
                        : "A raised hand is a request. You bring anyone onto the stage, and several people can be up at once."}
                    </div>
                  </div>
                )}
                <button className="ag-cam-item" disabled={busy !== null} onClick={toggleLock}>
                  <span className="ag-cam-ico" aria-hidden><Icon name={room.speaker_requests_locked ? "unlock" : "lock"} size={15} /></span>
                  <span className="ag-cam-name">
                    {room.speaker_requests_locked ? "Unlock speaker requests" : "Lock speaker requests"}
                  </span>
                </button>
                <button className="ag-cam-item" disabled={busy !== null} onClick={muteAllSpeakers}>
                  <span className="ag-cam-ico" aria-hidden><Icon name="mic-off" size={15} /></span>
                  <span className="ag-cam-name">Mute all speakers</span>
                </button>
                {isPrimaryHost && (
                  <button className="ag-cam-item is-danger" disabled={busy !== null} onClick={endDiscussion}>
                    <span className="ag-cam-ico" aria-hidden><Icon name="phone-off" size={15} /></span>
                    <span className="ag-cam-name">End discussion</span>
                  </button>
                )}
                {isPrimaryHost && (
                  <div className="ag-host-sect">
                    <div className="ag-host-sect-title">Thumbnail</div>
                    <div className="ag-host-thumb">
                      {thumbUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={thumbUrl}
                          alt="Room thumbnail"
                          width={48}
                          height={48}
                          className="ag-host-thumb-img"
                        />
                      ) : (
                        <div className="ag-host-thumb-img is-empty" />
                      )}
                      <button
                        className="ag-host-act"
                        disabled={thumbBusy}
                        onClick={() => thumbInputRef.current?.click()}
                      >
                        {thumbBusy ? "Uploading…" : thumbUrl ? "Change" : "Add image"}
                      </button>
                      <input
                        ref={thumbInputRef}
                        type="file"
                        accept="image/*"
                        style={{ display: "none" }}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (file) void changeThumbnail(file);
                        }}
                      />
                    </div>
                    {thumbError && <div className="ag-host-err">{thumbError}</div>}
                    <div className="ag-host-finehint">
                      Square art shown on room cards. Center-cropped to 512px — 5MB max.
                    </div>
                  </div>
                )}
                {isPrimaryHost && hlsConfigured && (
                  <div className="ag-host-sect">
                    <div className="ag-host-sect-title">
                      HLS broadcast {hlsLive && <span className="ag-host-live">● LIVE</span>}
                    </div>
                    <button
                      className={`ag-host-act wide${hlsLive ? " danger" : ""}`}
                      disabled={hlsBusy}
                      onClick={toggleHls}
                    >
                      {hlsBusy ? "…" : hlsLive ? "Stop HLS broadcast" : "Start HLS broadcast"}
                    </button>
                    {hlsError && <div className="ag-host-err">{hlsError}</div>}
                    <div className="ag-host-finehint">
                      Gives the audience a low-cost stream view for big rooms — the stage stays
                      on WebRTC; listeners can switch to the stream from the top bar.
                    </div>
                  </div>
                )}
                <div className="ag-host-finehint">
                  {myRole === "host" ? "You are the host." : "You are a co-host."} Hosts are set when
                  the discussion is created — co-hosts can be promoted from the Stage tab.
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function RowIdentity({ p, role }: { p: StageParticipant; role: StageRole }) {
  const name = displayName(p.user) || "?";
  return (
    <span className="ag-host-id">
      <span className={`ag-host-avatar role-${role}`}>{name.charAt(0).toUpperCase()}</span>
      <span className="ag-host-name">
        <span>{name}</span>
        <small>{ROLE_LABEL[role]}</small>
      </span>
    </span>
  );
}

function CrownIcon() {
  return <Icon name="crown" size={13} />;
}
