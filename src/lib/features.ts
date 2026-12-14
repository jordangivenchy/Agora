/* Product switches.

   AGORA_AI: Agora, the in-room assistant (the orb, "hey agora", the
   live moderator, background analysis of how people argue) and the
   coaching built on it. Off for the beta: the room mounts nothing, and
   Settings shows its controls as coming soon. The pipeline behind it
   (/api/agora, the persona profile) stays in place, so this one switch
   brings it all back. */
export const AGORA_AI = false;

/* ROUNDTABLE: a second room format, a prototype. A small panel (two to
   eight people) sits round a table, the picture cuts to whoever is
   talking, and the audience is in a lit gallery round them. With this
   on, the "Start a room" form offers the choice (the amphitheater stays
   the default) and a room whose format is "roundtable" draws the table
   (components/agora/roomScene). Nothing in the database has to change
   first: the format is the column rooms already have. Off, no room can
   be made one and none is drawn as one. docs/roundtable.md lists what
   is undecided, and why it is off. */
export const ROUNDTABLE = false;
