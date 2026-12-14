"use client";

/* The consent moment: "«host» has invited you to join the discussion."
   Renders as a card sliding up from the bottom center. Accepting flips the
   invite to accepted and promotes this participant to speaker; declining
   just records the answer. The card never blocks the page. When the
   invite can no longer be taken (withdrawn, or the room has ended) the
   card says so, with one button to close it. */

interface Props {
  inviterName: string;
  busy: boolean;
  /* Why accepting was refused, in words for the person. */
  refused?: string | null;
  onJoin: () => void;
  onDecline: () => void;
  onClose?: () => void;
}

export default function InvitePrompt({ inviterName, busy, refused, onJoin, onDecline, onClose }: Props) {
  if (refused) {
    return (
      <div className="ag-invite ag-invite--note" role="status">
        <div className="ag-invite-text">{refused}</div>
        <div className="ag-invite-actions">
          <button className="ag-invite-decline" onClick={onClose ?? onDecline}>
            OK
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="ag-invite">
      <div className="ag-invite-text">
        <strong>{inviterName}</strong> has invited you to join the discussion.
      </div>
      <div className="ag-invite-actions">
        <button className="ag-invite-join" disabled={busy} onClick={onJoin}>
          Join the stage
        </button>
        <button className="ag-invite-decline" disabled={busy} onClick={onDecline}>
          Decline
        </button>
      </div>
    </div>
  );
}
