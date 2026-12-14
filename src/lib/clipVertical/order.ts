/* Who sits in which tile of the upright clip, as the floor moves.

   Jordan's rule: order tiles by who spoke most recently, so whoever is
   talking is near the top and the bottom row (which the caption and the
   app's own text partly cover) holds whoever has been quiet longest;
   and move them gently. Sorting outright would shuffle the top row on
   every exchange between two people. So a tile only moves when it has
   to: someone already in the top row stays where they are, and someone
   from further down takes the place of the top row's quietest person,
   who drops to the head of the rows below. The rows below stay in order
   of who spoke last.

   Past nine people the same move brings a talker in from the "+N" tile:
   the ripple pushes the grid's quietest person out into it. With three,
   the "top row" is the one big tile. */

/** The seating after `id` takes the floor. `order` is everyone on stage,
    first tile first; `top` how many tiles nobody is moved out of while
    they hold one; `lastSpoke` when each person last had the floor
    (missing: never). */
export function promote(order: readonly string[], id: string, top: number, lastSpoke: ReadonlyMap<string, number>): string[] {
  const at = order.indexOf(id);
  const size = Math.max(1, Math.min(top, order.length));
  if (at < 0 || at < size) return order.slice();
  /* The top row's quietest: the one who spoke longest ago, the later
     tile on a tie. */
  let out = 0;
  for (let i = 1; i < size; i++) {
    const a = lastSpoke.get(order[i]) ?? -Infinity;
    const b = lastSpoke.get(order[out]) ?? -Infinity;
    if (a <= b) out = i;
  }
  const leaving = order[out];
  const next = order.slice();
  next[out] = id;
  next.splice(at, 1);
  next.splice(size, 0, leaving);
  return next;
}

/** The seating at `t`, having played every change of floor up to it.
    `changes`: who took the floor and when, in order (lib/floor). */
export function seatingAt(
  people: readonly string[],
  changes: readonly { at: number; id: string }[],
  t: number,
  top: number
): { order: string[]; lastSpoke: Map<string, number> } {
  let order = people.slice();
  const lastSpoke = new Map<string, number>();
  for (const c of changes) {
    if (c.at > t) break;
    order = promote(order, c.id, top, lastSpoke);
    lastSpoke.set(c.id, c.at);
  }
  return { order, lastSpoke };
}
