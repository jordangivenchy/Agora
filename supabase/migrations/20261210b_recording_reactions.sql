-- The emoji people send during a recorded discussion, kept so the room
-- cam beside the recording can play each one from its sender's seat.
--
-- A reaction lives on the call's data channel and nowhere else. Until
-- now the only trace of one in a recording was the emoji filmed rising
-- along the bottom of the picture (Jordan, 2026-12-10: "the emojis
-- aren't coming from the chat. They're just kind of bubbling up from
-- the bottom"). The page LiveKit films now notes them and posts them to
-- /api/internal/recording-reactions, the way it posts who is speaking
-- (recording_speech_spans).

create table if not exists public.recording_reactions (
  id      bigint generated always as identity primary key,
  room_id uuid not null references public.debate_rooms(id) on delete cascade,
  -- The sender's identity in the call: an account id, or a guest's
  -- "guest-…" id.
  sender  text not null check (char_length(sender) between 1 and 64),
  emoji   text not null check (char_length(emoji) between 1 and 16),
  -- How many taps the entry stands for (one packet carries at most 8).
  n       smallint not null default 1 check (n between 1 and 8),
  -- On the recorder's clock, the one the playlist's
  -- EXT-X-PROGRAM-DATE-TIME tags are written from.
  at      timestamptz not null
);

create index if not exists recording_reactions_room_idx
  on public.recording_reactions (room_id, at, id);

-- Written by the recorder's endpoint with the service role. Read by
-- anyone who may read the room's chat, by the same rule (room_messages).
alter table public.recording_reactions enable row level security;
revoke all on public.recording_reactions from anon, authenticated;
grant select on public.recording_reactions to anon, authenticated;

drop policy if exists "recording reactions readable when room enterable" on public.recording_reactions;
create policy "recording reactions readable when room enterable"
  on public.recording_reactions for select
  using ( public.can_enter_room(room_id, auth.uid()) );

-- They go when the recording does: forget_recording (the host's delete,
-- and the thirty days running out) stamps recording_deleted_at.
create or replace function public.clear_recording_reactions()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  delete from public.recording_reactions where room_id = new.id;
  return null;
end;
$$;

revoke execute on function public.clear_recording_reactions() from public, anon, authenticated;

drop trigger if exists debate_rooms_recording_reactions_gone on public.debate_rooms;
create trigger debate_rooms_recording_reactions_gone
  after update of recording_deleted_at
  on public.debate_rooms
  for each row
  when (new.recording_deleted_at is not null and old.recording_deleted_at is null)
  execute function public.clear_recording_reactions();
