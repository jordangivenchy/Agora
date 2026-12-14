-- One way of speaking per room, and co-hosts who can run it.
--
-- A room had two ways onto the stage at once, sharing one raised hand:
-- the line to the mic (advance_speaker_queue, one person at a time) and
-- the host bringing people up as a panel (invites, "Make speaker"). The
-- host's panel showed the buttons for both, and a raised hand walked into
-- the aisle even when the host only ever used invites.
--
-- stage_mode says which one a room uses:
--   'queue'  a raised hand joins the line; the host brings the front of
--            the line to the mic.
--   'panel'  a raised hand is a request; the host brings anyone onto the
--            stage.
-- Rooms start as 'queue'. The page shows only that mode's controls.
--
-- Also here: a co-host could not lock speaker requests. The button was
-- there, but only a room's owner may write the room's row, so the write
-- changed nothing and said nothing. Both switches are now functions that
-- ask is_stage_host, like the rest of the host's controls.
--
-- Needs 20261213_stage_role_guard.sql (is_stage_host is older; nothing
-- else is shared), in either order.

alter table public.debate_rooms
  add column if not exists stage_mode text not null default 'queue';

alter table public.debate_rooms
  drop constraint if exists debate_rooms_stage_mode_check;
alter table public.debate_rooms
  add constraint debate_rooms_stage_mode_check check (stage_mode in ('queue', 'panel'));

comment on column public.debate_rooms.stage_mode is
  'How people come to speak: queue = the line to the mic, one at a time; panel = the host brings people onto the stage.';

create or replace function public.host_set_stage_mode(p_room uuid, p_mode text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if p_mode is null or p_mode not in ('queue', 'panel') then
    raise exception 'invalid_stage_mode' using errcode = '22023';
  end if;
  select r.status into v_status from public.debate_rooms r where r.id = p_room;
  if v_status is null then raise exception 'room_not_found' using errcode = 'P0002'; end if;
  if not public.is_stage_host(p_room) then raise exception 'not_host' using errcode = '42501'; end if;
  if v_status not in ('created', 'live') then raise exception 'room_not_active' using errcode = 'P0001'; end if;

  -- A panel has no mic to pass: whoever held it stays on the stage as a
  -- speaker, and the line stops moving by itself.
  update public.debate_rooms
     set stage_mode = p_mode,
         mic_user_id = case when p_mode = 'panel' then null else mic_user_id end,
         queue_auto_advance = case when p_mode = 'panel' then false else queue_auto_advance end
   where id = p_room;
end;
$$;

create or replace function public.host_lock_speaker_requests(p_room uuid, p_locked boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select r.status into v_status from public.debate_rooms r where r.id = p_room;
  if v_status is null then raise exception 'room_not_found' using errcode = 'P0002'; end if;
  if not public.is_stage_host(p_room) then raise exception 'not_host' using errcode = '42501'; end if;
  if v_status not in ('created', 'live') then raise exception 'room_not_active' using errcode = 'P0001'; end if;
  update public.debate_rooms
     set speaker_requests_locked = coalesce(p_locked, false)
   where id = p_room;
end;
$$;

revoke all on function public.host_set_stage_mode(uuid, text) from public, anon;
revoke all on function public.host_lock_speaker_requests(uuid, boolean) from public, anon;
grant execute on function public.host_set_stage_mode(uuid, text) to authenticated;
grant execute on function public.host_lock_speaker_requests(uuid, boolean) to authenticated;
