"use client";

/* After the live, for its host: what happens to the recording (Jordan,
   2026-12-08: "a screen that says something like room ended upload? …
   title and description … they should also be able to trim the
   recording"). Post it, keep it to themselves, or decide later. Until
   it's posted only the host can watch it (recording_visibility,
   20261208b_post_recording); either way it's deleted 30 days after the
   room ended.

   Opens in two places: over the room when the host closes the stage
   (`from="ended"`: the question first, then what was decided), and from
   the past discussion's page (`from="page"`: straight to the title,
   description and trim, to post it later or change what's posted).

   The trim cuts nothing: it's where the posted recording starts and ends
   (recording_trim_start / _end), the files stay whole, as clips do.

   A recording filmed with room for the audience's cam (roomCamPlan.ts)
   also asks whether to show it (Jordan, 2026-12-10: "the option to have
   it … or not", before posting): the preview draws the cam as the
   recording's page will, and the switch takes it off for everyone
   (recording_cam, 20261210_recording_cam). */

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ReplayPlayer from "./ReplayPlayer";
import { RoomCamOverVideo } from "./RoomCam";
import { camLayoutFor, useRoomCam } from "./useRoomCam";
import { parseTimeline, recordingOffset, type TimelineSpan } from "./hlsTimeline";
import RichEditor from "@/components/community/RichEditor";
import { SwitchRow } from "@/components/SettingsParts";
import { Icon } from "@/components/icons";
import { createClient } from "@/lib/supabase-browser";
import { BODY_MIN, NAME_MIN, cleanTextError } from "@/lib/cleanText";
import { RETENTION_DAYS } from "@/lib/recordingExpiry";
import { MIN_KEEP, clampHandles, keptLength, playlistState, readTrim, toTrim } from "@/lib/recordingTrim";
import { seekSpot } from "@/lib/seekSpot";
import type { RoomFraming } from "@/types/database";
import { FRAME_MAX_LINES, frameLength, frameLines } from "./frameModel";
import "./recording-post.css";

const ABOUT_MAX = 1200;
const TITLE_MAX = 300;
/* How often, and for how long, to look again at a playlist the recorder
   hasn't let go of yet (it finishes a few seconds after the stream). */
const POLL_MS = 4000;
const POLL_TRIES = 45;
/* The preview is a third of a recording's width: the cam is drawn in it
   smaller than a recording's own page would bother with. */
const PREVIEW_CAM_MIN = 90;
const NO_SPANS: TimelineSpan[] = [];

export type Visibility = "pending" | "posted" | "private";

export type PostableRoom = {
  id: string;
  motion: string;
  recording_url?: string | null;
  thumbnail_url?: string | null;
  ended_at?: string | null;
  recording_expires_at?: string | null;
  recording_visibility?: string | null;
  recording_trim_start?: number | null;
  recording_trim_end?: number | null;
  /** For the audience's cam: when it was filmed, whose room it is, and
      whether the host has taken the cam off (absent reads as on). */
  recording_started_at?: string | null;
  recording_ended_at?: string | null;
  recording_cam?: boolean | null;
  host_id?: string | null;
  host?: { id: string } | null;
};

export type PostResult = {
  motion: string;
  about: string;
  visibility: Visibility;
  trim_start: number | null;
  trim_end: number | null;
  /** The audience's cam shows on the recording. */
  cam: boolean;
};

/** Over everything, the navbar too: the page under it is a stacking
    context of its own (.site-chrome-content), which would keep the scrim
    beneath the bar. Only ever opened in the browser. */
function Overlay({ children }: { children: React.ReactNode }) {
  if (typeof document === "undefined") return null;
  return createPortal(<div className="rps-scrim">{children}</div>, document.body);
}

/** 75 → "1:15", 3725 → "1:02:05". */
function fmt(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** "December 15": when the recording is deleted. */
function deleteDay(room: PostableRoom): string | null {
  const at = room.recording_expires_at
    ? Date.parse(room.recording_expires_at)
    : room.ended_at
      ? Date.parse(room.ended_at) + RETENTION_DAYS * 86_400_000
      : NaN;
  if (!Number.isFinite(at)) return null;
  return new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric" });
}

/** Whether the recording is finished and how long it is, from its
    playlist: looked at again until the recorder lets go of it. Read
    through our own origin (the bucket sends no CORS headers), past the
    browser's cache. */
function useRecording(
  roomId: string,
  url: string | null
): { state: "checking" | "saving" | "ready" | "stuck"; duration: number; spans: TimelineSpan[] } {
  const [seen, setSeen] = useState<{ url: string | null; state: "checking" | "saving" | "ready" | "stuck"; duration: number; spans: TimelineSpan[] }>({
    url,
    state: "checking",
    duration: 0,
    spans: NO_SPANS,
  });
  useEffect(() => {
    if (!url) return;
    let alive = true;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const look = async () => {
      tries += 1;
      try {
        const res = await fetch(`/api/recordings/${roomId}/timeline`, { cache: "no-store" });
        const text = res.ok ? await res.text() : null;
        const p = text ? playlistState(text) : null;
        if (!alive) return;
        if (text && p?.final && p.duration > 0) {
          /* The finished playlist also says when each part was filmed,
             which is what places the audience's cam in time. */
          setSeen({ url, state: "ready", duration: p.duration, spans: parseTimeline(text) });
          return;
        }
      } catch {
        if (!alive) return;
      }
      if (tries >= POLL_TRIES) {
        setSeen({ url, state: "stuck", duration: 0, spans: NO_SPANS });
        return;
      }
      setSeen((cur) => (cur.url === url && cur.state === "saving" ? cur : { url, state: "saving", duration: 0, spans: NO_SPANS }));
      timer = setTimeout(look, POLL_MS);
    };
    void look();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [roomId, url]);
  return seen.url === url ? seen : { state: "checking", duration: 0, spans: NO_SPANS };
}

/** Where the posted recording starts and ends: two handles on a bar the
    length of the recording, the part kept between them. Dragging one
    shows that moment in the player. */
function TrimBar({
  duration,
  handles,
  now,
  onChange,
  onSeek,
}: {
  duration: number;
  handles: { start: number; end: number };
  now: number;
  onChange: (next: { start: number; end: number }, moved: "start" | "end") => void;
  onSeek: (t: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pct = (t: number) => `${Math.max(0, Math.min(100, (t / duration) * 100))}%`;
  const timeAt = (clientX: number) => {
    const r = trackRef.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * duration;
  };
  const move = (which: "start" | "end", t: number) =>
    onChange(clampHandles(which === "start" ? t : handles.start, which === "end" ? t : handles.end, duration, which), which);

  const handle = (which: "start" | "end") => {
    const at = handles[which];
    return (
      <button
        type="button"
        role="slider"
        className={`rps-trim-handle is-${which}`}
        style={{ left: pct(at) }}
        aria-label={which === "start" ? "Where it starts" : "Where it ends"}
        aria-valuemin={0}
        aria-valuemax={Math.floor(duration)}
        aria-valuenow={Math.floor(at)}
        aria-valuetext={fmt(at)}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          /* Arrow keys nudge it after a drag; the ring is for keyboards. */
          e.currentTarget.focus({ focusVisible: false } as FocusOptions);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) move(which, timeAt(e.clientX));
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 10 : 1;
          if (e.key === "ArrowLeft" || e.key === "ArrowDown") move(which, at - step);
          else if (e.key === "ArrowRight" || e.key === "ArrowUp") move(which, at + step);
          else if (e.key === "Home") move(which, 0);
          else if (e.key === "End") move(which, duration);
          else return;
          e.preventDefault();
        }}
      />
    );
  };

  return (
    <div
      className="rps-trim-track"
      ref={trackRef}
      onPointerDown={(e) => {
        if (e.button === 0) onSeek(timeAt(e.clientX));
      }}
    >
      <div className="rps-trim-out" style={{ left: 0, width: pct(handles.start) }} />
      <div className="rps-trim-keep" style={{ left: pct(handles.start), width: `calc(${pct(handles.end)} - ${pct(handles.start)})` }} />
      <div className="rps-trim-out" style={{ left: pct(handles.end), right: 0 }} />
      <div className="rps-trim-now" style={{ left: pct(now) }} aria-hidden />
      {handle("start")}
      {handle("end")}
    </div>
  );
}

export default function RecordingPostScreen({
  room,
  about,
  from,
  startAt,
  onClose,
  onSaved,
  onView,
  onDeleted,
}: {
  room: PostableRoom;
  /** The description as it stands (framing.about). */
  about: string;
  from: "ended" | "page";
  /** "delete": open straight on "Delete this recording?" (the Delete
      button on the recording's page); Cancel there closes the screen. */
  startAt?: "delete";
  /** Leaving without (another) answer: "Decide later", Cancel, ×, and
      Back to home once it's decided over the room. */
  onClose: () => void;
  /** After it's posted, kept private, or changed. */
  onSaved?: (result: PostResult) => void;
  /** Over the room, once decided: open the past discussion. */
  onView?: () => void;
  /** The host deleted the recording (lib/recordingDelete). From its
      page this closes the screen too: there is nothing left to edit. */
  onDeleted?: () => void;
}) {
  const [supabase] = useState(() => createClient());
  const visibility: Visibility =
    room.recording_visibility === "posted" || room.recording_visibility === "private" ? room.recording_visibility : "pending";
  const [step, setStep] = useState<"ask" | "details" | "posted" | "private" | "delete" | "deleted">(
    startAt === "delete" ? "delete" : from === "ended" ? "ask" : "details"
  );
  /* Where "Delete" was pressed, for Cancel to go back to: a step of this
     screen, or the page it was opened from. */
  const [deleteFrom, setDeleteFrom] = useState<"ask" | "details" | "page">(startAt === "delete" ? "page" : "ask");
  const [title, setTitle] = useState(room.motion);
  const [draft, setDraft] = useState(about);
  const [busy, setBusy] = useState<Visibility | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedTrim, setSavedTrim] = useState<{ start: number | null; end: number | null } | null>(null);

  const rec = useRecording(room.id, room.recording_url ?? null);
  const ready = rec.state === "ready";
  const duration = rec.duration;
  /* The handles: where the saved trim puts them, or the whole recording,
     until they're moved. */
  const [moved, setMoved] = useState<{ start: number; end: number } | null>(null);
  const saved = readTrim(room.recording_trim_start, room.recording_trim_end);
  const handles = ready
    ? moved ?? clampHandles(saved?.start ?? 0, saved?.end ?? duration, duration)
    : null;
  const [now, setNow] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  /* The audience's cam, on a recording filmed with room for it: shown in
     the preview as the recording's page will draw it, and the host's
     choice of whether it shows at all. */
  const startedAt = room.recording_started_at ?? null;
  const [hasCam] = useState(() => camLayoutFor(startedAt) === "left");
  const camWas = room.recording_cam !== false;
  const [camOn, setCamOn] = useState(camWas);
  const cam = useRoomCam(supabase, room.id, {
    hostId: room.host_id ?? room.host?.id ?? null,
    startedAt,
    endedAt: room.recording_ended_at ?? room.ended_at ?? null,
    enabled: hasCam && step === "details",
  });
  const spans = rec.spans;
  const camWallAt = useCallback(
    (videoSeconds: number) => {
      const began = startedAt ? Date.parse(startedAt) : NaN;
      return Number.isFinite(began) ? began + recordingOffset(spans, began, videoSeconds) * 1000 : null;
    },
    [spans, startedAt]
  );

  const seek = useCallback((t: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = seekSpot(t, v.duration);
    setNow(t);
  }, []);

  /* The page under the screen stays where it is. */
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  /* Escape leaves, from the page (over the room there's nowhere to go back
     to: Decide later says where it goes). */
  useEffect(() => {
    if (from !== "page") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [from, busy, onClose]);

  const aboutLength = frameLength(draft.trim());
  const aboutTooLong = aboutLength > ABOUT_MAX;
  const aboutTooTall = frameLines(draft) > FRAME_MAX_LINES;
  const titleIssue = cleanTextError(title, NAME_MIN);

  const save = async (next: Visibility) => {
    if (busy) return;
    const motion = title.trim();
    const text = draft.trim();
    if (!motion) {
      setError("Give it a title.");
      return;
    }
    if (titleIssue) {
      setError(titleIssue);
      return;
    }
    const aboutIssue = text ? cleanTextError(text, BODY_MIN) : null;
    if (aboutIssue) {
      setError(aboutIssue);
      return;
    }
    if (aboutTooLong || aboutTooTall) return;
    setBusy(next);
    setError(null);
    let newAbout = about;
    if (text !== about.trim()) {
      const { data, error: err } = await supabase.rpc("set_room_frame", { p_room: room.id, p_about: text });
      if (err) {
        setBusy(null);
        setError(err.message.replace(/^.*?:\s*/, "") || "Couldn't save the description. Try again.");
        return;
      }
      newAbout = (data as RoomFraming | null)?.about ?? text;
    }
    const trim = handles ? toTrim(handles.start, handles.end, duration) : saved ?? { start: null, end: null };
    const patch: Record<string, unknown> = {
      recording_visibility: next,
      recording_trim_start: trim.start,
      recording_trim_end: trim.end,
    };
    if (motion !== room.motion) patch.motion = motion;
    /* Only when the host changed it: a recording with no cam, or left as
       it was, never names the column. */
    const camNext = hasCam ? camOn : camWas;
    if (camNext !== camWas) patch.recording_cam = camNext;
    const { data: row, error: err } = await supabase.from("debate_rooms").update(patch).eq("id", room.id).select("id").maybeSingle();
    setBusy(null);
    if (err || !row) {
      setError(err?.message.replace(/^.*?:\s*/, "") || "Couldn't save. Only the host can post the recording.");
      return;
    }
    onSaved?.({ motion, about: newAbout, visibility: next, trim_start: trim.start, trim_end: trim.end, cam: camNext });
    if (from === "ended") {
      setSavedTrim(trim);
      setStep(next === "posted" ? "posted" : "private");
    } else onClose();
  };

  /* Over the room: keep it, as it is, to themselves. */
  const keepPrivate = async () => {
    if (busy) return;
    setBusy("private");
    setError(null);
    const { data: row, error: err } = await supabase
      .from("debate_rooms")
      .update({ recording_visibility: "private" })
      .eq("id", room.id)
      .select("id")
      .maybeSingle();
    setBusy(null);
    if (err || !row) {
      setError("Couldn't save that. Try again.");
      return;
    }
    onSaved?.({ motion: room.motion, about, visibility: "private", trim_start: room.recording_trim_start ?? null, trim_end: room.recording_trim_end ?? null, cam: camWas });
    setStep("private");
  };

  const askDelete = (at: "ask" | "details") => {
    setError(null);
    setDeleteFrom(at);
    setStep("delete");
  };
  /* For good, and at once: the video, its transcript, fact checks and
     clips. A 202 is as good as done: it is on its way out and nothing
     brings it back. */
  const remove = async () => {
    if (busy) return;
    setBusy("delete");
    setError(null);
    const res = await fetch(`/api/recordings/${room.id}`, { method: "DELETE" }).catch(() => null);
    const body = res ? ((await res.json().catch(() => null)) as { error?: string } | null) : null;
    setBusy(null);
    if (!res?.ok) {
      setError(body?.error ?? "Couldn't delete the recording. Try again.");
      return;
    }
    onDeleted?.();
    if (from === "page") onClose();
    else setStep("deleted");
  };

  const day = deleteDay(room);

  if (step === "delete") {
    return (
      <Overlay>
        <div className="rps-card rps-card--ask" role="alertdialog" aria-modal="true" aria-labelledby="rps-delete-title" aria-describedby="rps-delete-note">
          <h2 id="rps-delete-title">Delete this recording?</h2>
          <p className="rps-note" id="rps-delete-note">
            The video is deleted for good, with its transcript, fact checks and clips. The discussion and its comments stay. This can&apos;t be undone.
          </p>
          {error && <p className="rps-error" role="alert">{error}</p>}
          <div className="rps-ask-actions">
            <button type="button" className="rps-btn danger" onClick={() => { void remove(); }} disabled={!!busy}>
              {busy === "delete" ? "Deleting…" : "Delete recording"}
            </button>
            <button
              type="button"
              className="rps-btn"
              autoFocus
              onClick={() => {
                setError(null);
                if (deleteFrom === "page") onClose();
                else setStep(deleteFrom);
              }}
              disabled={!!busy}
            >
              Cancel
            </button>
          </div>
        </div>
      </Overlay>
    );
  }

  if (step === "deleted") {
    return (
      <Overlay>
        <div className="rps-card rps-card--ask" role="dialog" aria-modal="true" aria-labelledby="rps-deleted-title">
          <span className="rps-done-mark" aria-hidden>
            <Icon name="check" size={20} />
          </span>
          <h2 id="rps-deleted-title">Recording deleted</h2>
          <p className="rps-note">The discussion and its comments are still there.</p>
          <div className="rps-ask-actions">
            <button type="button" className="rps-btn" autoFocus onClick={onClose}>
              Back to home
            </button>
          </div>
        </div>
      </Overlay>
    );
  }

  if (step === "ask") {
    return (
      <Overlay>
        <div className="rps-card rps-card--ask" role="dialog" aria-modal="true" aria-labelledby="rps-ask-title">
          <h2 id="rps-ask-title">Room ended</h2>
          <p className="rps-lead">Post the recording?</p>
          <div className="rps-ask-room">
            <span className="rps-ask-thumb" style={room.thumbnail_url ? { backgroundImage: `url(${room.thumbnail_url})` } : undefined}>
              {!room.thumbnail_url && <Icon name="video" size={18} />}
            </span>
            <span className="rps-ask-text">
              <strong>{room.motion}</strong>
              <span>
                {ready ? `Recorded · ${fmt(duration)}` : rec.state === "stuck" ? "Recorded" : "Saving the recording…"}
              </span>
            </span>
          </div>
          <p className="rps-note">
            Only you can see it until you post it. Either way it&apos;s deleted {RETENTION_DAYS} days after the room ended{day ? `, on ${day}` : ""}.
          </p>
          {error && <p className="rps-error" role="alert">{error}</p>}
          <div className="rps-ask-actions">
            <button type="button" className="rps-btn primary" autoFocus onClick={() => setStep("details")} disabled={!!busy}>
              Post it
            </button>
            <button type="button" className="rps-btn" onClick={() => { void keepPrivate(); }} disabled={!!busy}>
              {busy === "private" ? "Saving…" : "Keep it private"}
            </button>
          </div>
          <div className="rps-ask-links">
            <button type="button" className="rps-link" onClick={onClose} disabled={!!busy}>
              Decide later
            </button>
            <button type="button" className="rps-link danger" onClick={() => askDelete("ask")} disabled={!!busy}>
              Delete it
            </button>
          </div>
        </div>
      </Overlay>
    );
  }

  if (step === "posted" || step === "private") {
    const kept = savedTrim && duration > 0 && (savedTrim.start !== null || savedTrim.end !== null) ? keptLength(savedTrim, duration) : null;
    return (
      <Overlay>
        <div className="rps-card rps-card--ask" role="dialog" aria-modal="true" aria-labelledby="rps-done-title">
          <span className="rps-done-mark" aria-hidden>
            <Icon name={step === "posted" ? "check" : "lock"} size={20} />
          </span>
          <h2 id="rps-done-title">{step === "posted" ? "Posted" : "Kept private"}</h2>
          <p className="rps-note">
            {step === "posted"
              ? `People can watch it now${kept !== null ? `, trimmed to ${fmt(kept)}` : ""}.`
              : `Only you can watch it. You can post it from its page${day ? ` until it's deleted on ${day}` : " any time before it's deleted"}.`}
          </p>
          <div className="rps-ask-actions">
            {onView && (
              <button type="button" className="rps-btn primary" autoFocus onClick={onView}>
                View it
              </button>
            )}
            <button type="button" className="rps-btn" onClick={onClose}>
              Back to home
            </button>
          </div>
        </div>
      </Overlay>
    );
  }

  const posted = from === "page" && visibility === "posted";
  const kept = handles ? keptLength(toTrim(handles.start, handles.end, duration), duration) : null;
  const trimmed = handles ? handles.start > 0.5 || handles.end < duration - 0.5 : false;
  return (
    <Overlay>
      <div className="rps-card rps-card--details" role="dialog" aria-modal="true" aria-labelledby="rps-details-title">
        <header className="rps-head">
          <h2 id="rps-details-title">{posted ? "Edit the recording" : "Post the recording"}</h2>
          <button
            type="button"
            className="rps-x"
            aria-label="Close"
            onClick={from === "ended" ? () => setStep("ask") : onClose}
            disabled={!!busy}
          >
            <Icon name="x" size={16} />
          </button>
        </header>

        <div className="rps-body">
          <div className="rps-player">
            {ready ? (
              <ReplayPlayer
                ref={videoRef}
                src={room.recording_url ?? null}
                poster={room.thumbnail_url ?? undefined}
                onTimeUpdate={setNow}
                errorFallback={<div className="rps-player-note">This recording couldn&apos;t be loaded. Try again in a minute.</div>}
                style={{ height: "100%", borderRadius: 0 }}
                overlay={
                  hasCam && cam?.data ? (
                    <RoomCamOverVideo
                      video={videoRef}
                      layout={cam.layout}
                      roomId={room.id}
                      data={cam.data}
                      wallAt={camWallAt}
                      shown={camOn}
                      minShown={PREVIEW_CAM_MIN}
                    />
                  ) : undefined
                }
              />
            ) : (
              <div className="rps-player-note">
                {rec.state === "stuck" ? (
                  <>
                    <strong>The recording is taking a while to finish</strong>
                    <span>You can post it now and trim it later from its page.</span>
                  </>
                ) : (
                  <>
                    <span className="rps-spinner" aria-hidden />
                    <strong>Saving the recording…</strong>
                    <span>It finishes a few seconds after the stream stops.</span>
                  </>
                )}
              </div>
            )}
          </div>

          {handles && (
            <div className="rps-field">
              <div className="rps-label-row">
                <span className="rps-label">Trim</span>
                <span className="rps-hint">
                  {trimmed && kept !== null ? `${fmt(handles.start)} to ${fmt(handles.end)} · keeps ${fmt(kept)} of ${fmt(duration)}` : `All ${fmt(duration)} · drag the ends to trim`}
                </span>
              </div>
              <TrimBar
                duration={duration}
                handles={handles}
                now={now}
                onChange={(next, which) => {
                  setMoved(next);
                  seek(next[which]);
                  videoRef.current?.pause();
                }}
                onSeek={seek}
              />
              <div className="rps-trim-tools">
                <button
                  type="button"
                  className="rps-btn small"
                  onClick={() => setMoved(clampHandles(now, handles.end, duration, "start"))}
                  disabled={now >= duration - MIN_KEEP}
                >
                  Start here
                </button>
                <button
                  type="button"
                  className="rps-btn small"
                  onClick={() => setMoved(clampHandles(handles.start, now, duration, "end"))}
                  disabled={now <= MIN_KEEP}
                >
                  End here
                </button>
                {trimmed && (
                  <button type="button" className="rps-link small" onClick={() => setMoved({ start: 0, end: duration })}>
                    Reset
                  </button>
                )}
              </div>
            </div>
          )}

          {hasCam && (
            <div className="rps-switch">
              <SwitchRow
                on={camOn}
                onChange={setCamOn}
                disabled={!!busy}
                label="Show the audience"
                sub={
                  camOn
                    ? "The amphitheater beside the video, with the people who watched and what they wrote in chat."
                    : "Off: the space beside the video stays empty for everyone."
                }
              />
            </div>
          )}

          <label className="rps-field">
            <span className="rps-label-row">
              <span className="rps-label">Title</span>
              <span className={`rps-hint${title.length > TITLE_MAX ? " is-over" : ""}`}>{title.length}/{TITLE_MAX}</span>
            </span>
            <input
              className="rps-input"
              value={title}
              maxLength={TITLE_MAX}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What was the discussion about?"
            />
            {titleIssue && <span className="rps-error">{titleIssue}</span>}
          </label>

          <div className="rps-field">
            <span className="rps-label-row">
              <span className="rps-label">Description</span>
              <span className={`rps-hint${aboutTooLong ? " is-over" : ""}`}>
                {aboutLength}/{ABOUT_MAX}
                {aboutTooTall && !aboutTooLong ? ` · ${FRAME_MAX_LINES} lines at most` : ""}
              </span>
            </span>
            <div className="rps-editor">
              <RichEditor
                toolbar={false}
                value={draft}
                onChange={setDraft}
                placeholder="What came up, and what's worth watching for?"
              />
            </div>
          </div>
        </div>

        <footer className="rps-foot">
          {error && <span className="rps-error" role="alert">{error}</span>}
          {from === "page" && visibility !== "private" && (
            <button type="button" className="rps-link" onClick={() => { void save("private"); }} disabled={!!busy}>
              {busy === "private" ? "Saving…" : posted ? "Make it private" : "Keep it private"}
            </button>
          )}
          {from === "page" && (
            <button type="button" className="rps-link danger" onClick={() => askDelete("details")} disabled={!!busy}>
              Delete recording
            </button>
          )}
          <span className="rps-foot-buttons">
            <button type="button" className="rps-btn" onClick={from === "ended" ? () => setStep("ask") : onClose} disabled={!!busy}>
              {from === "ended" ? "Back" : "Cancel"}
            </button>
            <button
              type="button"
              className="rps-btn primary"
              onClick={() => { void save("posted"); }}
              disabled={!!busy || !title.trim() || !!titleIssue || aboutTooLong || aboutTooTall}
            >
              {busy === "posted" ? (posted ? "Saving…" : "Posting…") : posted ? "Save" : "Post"}
            </button>
          </span>
        </footer>
      </div>
    </Overlay>
  );
}
