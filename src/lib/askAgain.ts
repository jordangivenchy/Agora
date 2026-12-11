/* One question to a service outside ours (LiveKit's API from a route),
   asked with a time limit and asked once more if it fails.

   A serverless function's first request to a service after it has sat
   idle can fail for nothing to do with the question (a connection kept
   from before that the other side has since closed), or hang with no
   answer at all; asked again it goes through. On 2026-12-10 three public
   rooms went unrecorded: the host's page asked /api/egress to start, the
   route got as far as asking LiveKit what was already filming, and that
   was the last of it. Nothing asked a second time, so the whole call had
   no recording.

   Only for questions that are safe to repeat (reads). */

export async function within<T>(answer: Promise<T>, limitMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${limitMs} ms`)), limitMs);
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function askAgain<T>(
  ask: () => Promise<T>,
  { tries = 2, limitMs = 4000, waitMs = 250 }: { tries?: number; limitMs?: number; waitMs?: number } = {}
): Promise<T> {
  let last: unknown;
  for (let i = 0; i < Math.max(1, tries); i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, waitMs));
    try {
      return await within(ask(), limitMs);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** How long the host's page waits before asking for the recording again
    after a start that failed: sooner at first (most failures pass at
    once), then every quarter minute. Null once it has asked enough; a
    change in the room still asks again after that, as it always did. */
export const RECORD_RETRY_MS = [1500, 3000, 6000, 12000, 15000, 15000, 15000, 15000] as const;
export function recordRetryDelay(tried: number): number | null {
  return tried >= 0 && tried < RECORD_RETRY_MS.length ? RECORD_RETRY_MS[tried] : null;
}
