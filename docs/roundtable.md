# Roundtable: a second room format (prototype)

A handful of people sit round a table and the picture cuts to whoever is
talking. The people listening are in a lit gallery that runs all the way
round them, one figure for each real listener.

It is a prototype. It is off (`ROUNDTABLE = false` in `src/lib/features.ts`),
the amphitheater is the default with it on, and nothing in the database or
the phone app changes while it is off.

## Seeing it

On a development server, with no account and no call:

- `/dev/table?n=5&audience=40` a made-up panel of five talks for 44 seconds
  and the scene directs itself, as it would from a call. Under the picture:
  who talked when (a bar each), the cuts (the lines) and the shot now.
- `&at=15` holds the picture at that second.
- `&n=2` to `&n=8`, `&audience=0` to `5000`.
- `&form=1` puts the "Start a room" form over it, to look at the format
  choice. The choice is only there with the switch on. Do not press Create:
  a development server writes to the real database.

## What keeps it honest

Nobody chooses the shot. `src/components/agora/tableCam.ts` is the whole
of the direction, and it is fed by the same decision that draws the ring
round a talker (`voiceLevel.ts`'s gate, through `useVoiceOutlines`):

| Rule | Value |
| --- | --- |
| A shot stays up at least | 2.5 s |
| Talking this long takes the picture (a "yeah" is shorter) | 0.7 s |
| Two people talking at once, each past that | the wide shot |
| Nobody talking for | 2 s, then the wide shot |
| A pause shorter than this is the same sentence | 0.6 s |

The scripted talk on `/dev/table`, run in a real page, cut at 2.2 s (close),
10.0 (next speaker), 14.2 (wide: two at once), 16.7 (close on the one left),
22.5 (wide: silence), 25.7, 34.1, 36.6 and 43.0. It did not cut for the
"yeah" at 5.0, the "mm" at 31.0 or the breath at 28.6, and no shot was
shorter than 2.5 s.

The gallery seats the room's real count, front and middle first, so forty
people are a stand behind the table with someone behind every seat at it.

## How it is put together

- `tableCam.ts` the rules. `TableDirector` live, `shotsFor(turns)` for a
  finished discussion, `TalkingNow` so someone who leaves mid-sentence is
  not "talking" for ever.
- `tableLayout.ts` where the table's seats are (two to eight, the host in
  the middle), the gallery's seats in the order they fill, and where the
  camera stands for the wide shot and for a close one.
- `TableScene3D.tsx` draws it, in the amphitheater's named-builder style:
  `buildTableFloor`, `buildTable`, `buildTableSeats`, `buildGallery`. Same
  figures, sky and light as `AgoraScene3D`.
- `roomScene.ts` which rooms draw the table: switch on, format
  "roundtable", not a 1v1 from the queue, one to eight people on stage.
- `Amphitheater.tsx` mounts the table in place of the bowl when the room
  page hands it one. `CreateRoomModal.tsx` offers the choice.

## Two things in the brief that turned out otherwise

1. **`format` is taken.** `debate_rooms.format` already exists: it is the
   kind of discussion (open, oxford, 1v1, panel), printed as a chip on room
   cards on the website and in the app. All 203 rooms are "open". A
   roundtable is a format, so it is saved there as a fifth value,
   `roundtable`, and every other value is drawn as the amphitheater. That
   needs no migration. A second column called `format` could not be added
   (the test of that migration failed on the existing column, and was
   dropped).
2. **`RoomCam`, `roomCamPlan.ts` and `useRoomCam.ts` do not direct a
   camera.** They place the small audience window beside a recording and
   play chat and emoji in step with the video. There was no camera
   direction to reuse, so the direction is one small file. What is reused:
   the voice gate, `lib/floor`'s turns, and the amphitheater's figures.
   `roomCamPlan`'s `audienceOf` / `presentAt` are what a recorded
   roundtable would fill its gallery from.

## What was checked, and what was not

Checked: the rules (tests, and the live run above); every seat in the wide
shot at 16:9, 16:10, 4:3, square and 9:16; a close shot for every seat at
every table size; the gallery's fill order; the form's choice; that only a
room's owner can write its format and that everyone can read it (played
against the database in a transaction that was thrown away: 10 steps, 0
not as wanted).

Not checked: **a real room.** With the switch on, a roundtable room has
not been opened, so how the table sits under the room's own video windows,
chat and controls has not been seen. Frame rate on a weak laptop has not
been measured (the scene has nine lamps in it).

## To decide before shipping it

1. **What is on screen with the table.** Today the room lays the speakers'
   video windows over the scene. Over a table that is two pictures of the
   same people. Suggested: the table is the audience view, and the windows
   are the speaker view, as with the bowl.
2. **May a viewer hold the wide shot?** The rule is that no editor picks.
   A viewer choosing their own view is a different thing, and some people
   will want a still picture.
3. **The numbers.** 2.5 / 0.7 / 2 / 0.6 seconds are a first guess. They
   need a real conversation, with laughter and people who say "right,
   right, right".
4. **Two at once: wide, or a two-shot?** Wide is what was asked for and
   is never wrong. A two-shot would be closer, and is more to build.
5. **A ninth person.** Nothing stops a ninth person coming on stage
   (rooms are made with 10 seats a side). The room is then drawn as the
   amphitheater. Either refuse the ninth in the database, or accept the
   switch.
6. **How people come up.** A line to a mic makes no sense at a table. A
   roundtable should be a panel room (`stage_mode = 'panel'`, the migration
   still waiting), with raised hands staying in the gallery.
7. **Saving the choice.** The form writes the format after `create_room`,
   as a second step, the way it saves a thumbnail. If that step fails the
   room is an amphitheater and only the console says so. Before shipping,
   `create_room` should take the format (with a default, so the app is
   untouched), the allowed values should be a check on the column, and it
   should be settled whether a format can change once a room is live.
   Today an owner can write it at any time.
8. **Chat and emoji over the crowd.** In the amphitheater a chat line
   hangs over the figure that wrote it and an emoji rises from its sender.
   The table scene does not say where anyone sits yet, so a roundtable has
   neither. Needs the gallery to keep a seat per person.
9. **More than 366 listening.** The gallery has 366 seats. Past that the
   figures stop. The amphitheater's "+N watching" label should come over.
   Arrivals also pop in, without the amphitheater's fade.
10. **Recordings.** The recorder films the flat page, so a roundtable's
    recording looks like any other, and the room cam beside it draws the
    bowl. `shotsFor` can cut a recorded roundtable from its transcript if
    that is wanted.
11. **Phones.** Phones and the app draw no 3D room. A roundtable there is
    the same flat stage as any room. Is that enough for a first version?
12. **iPhone Safari.** It has no local voice meter and falls back to the
    call server's list of speakers, about half a second late. Cuts follow
    late by the same amount.
13. **Two people.** The form allows a roundtable of two. The existing rule
    ("a 1v1 stays audio-only") is kept for 1v1s matched from the queue. Is
    a two-person roundtable with an audience a different thing, or the
    same?

## What the phone app needs

Nothing while the switch is off. To match it when it is on:

- `mobile/src/roomCard.tsx` and `mobile/src/home.ts`: add
  `roundtable: "Roundtable"` to `FORMAT_LABEL`. Without it a roundtable's
  card prints the raw `roundtable`, and the hero says "Open".
- The app's "Start a room" form: the same choice, written the same way
  (`debate_rooms.format = 'roundtable'` on the room just made).
- Nothing else. The app draws no 3D room, so there is no table to draw.
