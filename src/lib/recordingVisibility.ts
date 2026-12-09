/* Who gets a recording (recording_visibility, 20261208b_post_recording).
   Until its host posts it ('pending', then 'posted' or 'private') a
   recording is the host's alone. The database's own readers know that
   (get_debate_replay, get_home_feed, search_all, get_profile_page), but
   the table still hands the address to anyone who reads it directly, so
   every list read straight from debate_rooms applies the same rule here:
   the phone app's lists do (mobile/src), as the site's do inline. */

type Recorded = { recording_url?: string | null; recording_visibility?: string | null; host_id?: string | null };

/** Posted, or from before recordings had to be (no value). */
export function isPosted(visibility: string | null | undefined): boolean {
  return (visibility ?? "posted") === "posted";
}

/** Whether this viewer may watch it: anyone once it's posted, its host before. */
export function canWatch(room: Recorded, viewerId: string | null | undefined): boolean {
  return isPosted(room.recording_visibility) || (!!viewerId && !!room.host_id && room.host_id === viewerId);
}

/** The row as this viewer gets it: without the recording when it isn't theirs to watch yet. */
export function forViewer<T extends Recorded>(room: T, viewerId: string | null | undefined): T {
  return room.recording_url && !canWatch(room, viewerId) ? { ...room, recording_url: null } : room;
}
