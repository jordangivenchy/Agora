"use client";

/* A past discussion's description, under its title as a video's is.

   It is the room's "About this room" (framing.about, set_room_frame): what
   the host wrote while it was live carries over, and the host can write or
   rewrite it once it has ended (Jordan, 2026-12-08: "after you end a live
   you should have the option to make a description"). Ending the live
   asks it first, with the title and the trim (RecordingPostScreen).

   Everyone reads it; only the room's host sees Add / Edit. */

import { useState } from "react";
import RichEditor from "@/components/community/RichEditor";
import RichText from "@/components/community/RichText";
import { Icon } from "@/components/icons";
import { createClient } from "@/lib/supabase-browser";
import { BODY_MIN, cleanTextError } from "@/lib/cleanText";
import type { RoomFraming } from "@/types/database";
import { FRAME_MAX_LINES, frameLength, frameLines } from "./frameModel";

const MAX = 1200;

/** Long enough to fold behind "Show more". */
function isLong(md: string): boolean {
  return frameLines(md) > 3 || frameLength(md) > 280;
}

export default function ReplayDescription({
  roomId,
  about,
  canEdit,
  onSaved,
}: {
  roomId: string;
  about: string;
  canEdit: boolean;
  onSaved: (about: string) => void;
}) {
  const [supabase] = useState(() => createClient());
  const [editingPick, setEditingPick] = useState(false);
  const editing = canEdit && editingPick;
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const value = draft ?? about;
  const length = frameLength(value.trim());
  const tooLong = length > MAX;
  const tooTall = frameLines(value) > FRAME_MAX_LINES;
  const unchanged = value.trim() === about.trim();

  const close = () => {
    setEditingPick(false);
    setDraft(null);
    setError(null);
  };

  const save = async () => {
    if (busy || tooLong || tooTall) return;
    if (unchanged) {
      close();
      return;
    }
    const text = value.trim();
    /* Clearing it is allowed; anything written gets the usual checks. */
    const issue = text ? cleanTextError(text, BODY_MIN) : null;
    if (issue) {
      setError(issue);
      return;
    }
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabase.rpc("set_room_frame", { p_room: roomId, p_about: text });
    setBusy(false);
    if (err) {
      setError(err.message.replace(/^.*?:\s*/, "") || "Couldn't save the description — try again.");
      return;
    }
    onSaved((data as RoomFraming | null)?.about ?? text);
    close();
  };

  if (editing) {
    return (
      <div className="dr-desc is-editing">
        <RichEditor
          toolbar={false}
          autoFocus
          value={value}
          onChange={setDraft}
          placeholder="What was this discussion about? What came up, and what's worth watching for?"
          onSubmit={() => { void save(); }}
        />
        <div className="dr-desc-foot">
          <span className={`dr-desc-count${tooLong ? " is-over" : ""}`}>
            {length}/{MAX}{tooTall && !tooLong ? ` · ${FRAME_MAX_LINES} lines at most` : ""}
          </span>
          {error && <span className="dr-desc-error" role="alert">{error}</span>}
          <span className="dr-desc-buttons">
            <button type="button" className="dr-btn" onClick={close} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              className="dr-btn primary"
              onClick={() => { void save(); }}
              disabled={busy || tooLong || tooTall}
            >
              {busy ? "Saving…" : "Save"}
            </button>
          </span>
        </div>
      </div>
    );
  }

  if (!about.trim()) {
    if (!canEdit) return null;
    return (
      <button type="button" className="dr-btn dr-desc-add" onClick={() => setEditingPick(true)}>
        <Icon name="plus" size={13} /> Add a description
      </button>
    );
  }

  const long = isLong(about);
  return (
    <div className="dr-desc">
      <div className={`dr-desc-text${long && !open ? " is-folded" : ""}`}>
        <RichText text={about} />
      </div>
      {(long || canEdit) && (
        <div className="dr-desc-links">
          {long && (
            <button type="button" className="dr-desc-link" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
              {open ? "Show less" : "Show more"}
            </button>
          )}
          {canEdit && (
            <button type="button" className="dr-desc-link" onClick={() => setEditingPick(true)}>
              Edit description
            </button>
          )}
        </div>
      )}
    </div>
  );
}
