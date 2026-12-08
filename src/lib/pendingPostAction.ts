/* Edit on a post outside the Communities page (the home feed's and
   profiles' post menu) opens the post's page with the editor up. The
   request is handed over here in memory rather than in the address: on
   a move between pages the Communities page reads the address before
   Next has put the new one in the bar. One request at a time; it's used
   up when taken. */

/* Only editing goes through the post page; reposting opens in place. */
export type PostAction = "edit";

let pending: { postId: string; action: PostAction } | null = null;

/** Ask for this action on the post when its page opens. */
export function requestPostAction(postId: string, action: PostAction): void {
  pending = { postId, action };
}

/** The action asked for on this post, once; null if none. */
export function takePendingPostAction(postId: string): PostAction | null {
  if (pending?.postId !== postId) return null;
  const { action } = pending;
  pending = null;
  return action;
}
