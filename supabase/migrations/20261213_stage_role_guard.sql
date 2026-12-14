-- Nobody gives themselves the stage.
--
-- Found 2026-12-13. A person's place in a room is one row of
-- debate_participants, and the row's stage_role decides who may speak
-- (/api/livekit grants the microphone to host, cohost and speaker) and
-- who has the host's powers (is_stage_host counts cohost). The policy
-- "Users can update their own participation" let a signed-in person
-- write any column of their own row, and "Authenticated users can join
-- rooms" let them insert a row with any value in it. No trigger watched
-- either. So from the browser's console:
--
--   update debate_participants set stage_role = 'cohost' where user_id = me
--
-- made anyone a co-host of any room they could enter: the microphone,
-- and the host's powers over everyone else in it. The same writes could
-- also move a row to another room (carrying its role along), set
-- role = 'debater', and put a raised hand at the front of the line with
-- a time in the past.
--
-- What this does:
--   1. A guard on what the browser and the app write to
--      debate_participants. Functions that run as the database's owner
--      (create_room, advance_speaker_queue, join_private_room, ...) and
--      the server's own key are not touched: they decide by their own
--      rules.
--   2. An invite to the stage can be answered once, by the person it was
--      sent to, and taken up once, within two minutes of being sent. (An
--      unanswered invite used to stand for as long as the room did.)
--   3. accept_stage_invite and host_set_stage_role: the two ways onto the
--      stage as one step each, checked in the database.
--   4. raise_hand refuses someone the room has banned or cannot enter.
--
-- The site and the app used to promote with two writes of their own (the
-- invite, then the row). Those keep working where they were honest: the
-- guard lets a person take the stage when an invite to them is waiting
-- or was just accepted, and lets a host move people between the audience
-- and the stage. So a page that was open before this was applied, and a
-- copy of the app from before it, still work.

-- ── 1. An invite is taken up once ────────────────────────────────────
alter table public.stage_invites add column if not exists used_at timestamptz;

comment on column public.stage_invites.used_at is
  'When the invite put its invitee on the stage. Set by the database only; an invite with a time here cannot be used again.';

-- Invites accepted before this existed have done their work, and one
-- still waiting in a room that has ended is over.
update public.stage_invites set used_at = coalesce(responded_at, created_at, now())
 where status = 'accepted' and used_at is null;
update public.stage_invites i set status = 'revoked', responded_at = now()
 where i.status = 'pending'
   and not exists (select 1 from public.debate_rooms r
                    where r.id = i.room_id and r.status in ('created', 'live'));

-- ── 2. Small questions the guards ask ────────────────────────────────
-- Run as the database's owner so a room's row can be read whatever the
-- asker may see of it; each answers only yes or no about the asker.

create or replace function public.is_room_owner(p_room uuid, p_user uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.debate_rooms r where r.id = p_room and r.host_id = p_user);
$$;

create or replace function public.speaker_requests_locked(p_room uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select r.speaker_requests_locked from public.debate_rooms r where r.id = p_room), false);
$$;

-- Whether an invite still stands: the room is open, and whoever sent it
-- is still its owner or one of its hosts.
create or replace function public.stage_invite_stands(p_room uuid, p_inviter uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.debate_rooms r
     where r.id = p_room
       and r.status in ('created', 'live')
       and (r.host_id = p_inviter
            or exists (select 1 from public.debate_participants p
                        where p.room_id = r.id and p.user_id = p_inviter
                          and p.stage_role in ('host', 'cohost') and p.left_at is null))
  );
$$;

-- Takes up an invite to the asker in this room, if one was sent in the
-- last two minutes and is waiting (or was accepted in the last minute),
-- still stands and is not yet used. True when it did. For the two-write
-- way of accepting (the invite, then the row) that the app and pages
-- already open still use.
create or replace function public.use_stage_invite(p_room uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_invite uuid;
begin
  if v_me is null then return false; end if;
  select i.id into v_invite
    from public.stage_invites i
   where i.room_id = p_room
     and i.invitee_id = v_me
     and i.used_at is null
     and ((i.status = 'pending' and i.created_at > now() - interval '2 minutes')
          or (i.status = 'accepted' and i.responded_at > now() - interval '1 minute'))
     and public.stage_invite_stands(i.room_id, i.inviter_id)
   order by i.created_at desc
   limit 1
   for update;
  if v_invite is null then return false; end if;
  update public.stage_invites
     set status = 'accepted',
         responded_at = coalesce(responded_at, now()),
         used_at = now()
   where id = v_invite;
  return true;
end;
$$;

-- ── 3. The guard on a person's place in a room ───────────────────────
-- Not security definer, on purpose: current_user is then whoever is
-- really writing. A write from the browser or the app arrives as
-- 'authenticated' (or 'anon'); a write made inside one of the database's
-- own functions, or with the server's key, arrives as something else.
create or replace function public.guard_participant_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_me uuid;
  v_own boolean;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  v_me := auth.uid();
  v_own := coalesce(new.user_id = v_me, false);

  -- A row stays the row of one person in one room.
  if tg_op = 'UPDATE' and (new.room_id is distinct from old.room_id
                           or new.user_id is distinct from old.user_id
                           or new.id is distinct from old.id) then
    raise exception 'seat_not_movable' using errcode = '42501';
  end if;

  -- The debate seats (role = 'debater') are given by the host's and the
  -- queue's functions. A browser only ever writes 'spectator'.
  if (tg_op = 'INSERT' and new.role is distinct from 'spectator')
     or (tg_op = 'UPDATE' and new.role is distinct from old.role and new.role is distinct from 'spectator') then
    raise exception 'role_not_allowed' using errcode = '42501';
  end if;

  -- The stage.
  if tg_op = 'INSERT' then
    if new.stage_role is distinct from 'audience' then
      if not v_own or new.stage_role is distinct from 'speaker' then
        raise exception 'stage_role_not_allowed' using errcode = '42501';
      end if;
      if not public.use_stage_invite(new.room_id) then
        raise exception 'stage_role_not_allowed' using errcode = '42501';
      end if;
    end if;
  elsif new.stage_role is distinct from old.stage_role then
    if v_own then
      -- Your own row: step down, always (to the audience, or a host or
      -- co-host to a lower place on the stage). Up only with an invite.
      -- The room's owner may place themselves as they like.
      if new.stage_role = 'audience' then
        null;
      elsif public.is_room_owner(new.room_id) then
        null;
      elsif old.stage_role = 'host' and new.stage_role in ('cohost', 'speaker') then
        null;
      elsif old.stage_role = 'cohost' and new.stage_role = 'speaker' then
        null;
      elsif old.stage_role = 'audience' and new.stage_role = 'speaker' then
        if not public.use_stage_invite(new.room_id) then
          raise exception 'stage_role_not_allowed' using errcode = '42501';
        end if;
      else
        raise exception 'stage_role_not_allowed' using errcode = '42501';
      end if;
    else
      -- Someone else's row: a host or co-host moves people between the
      -- audience and the stage; only the room's owner makes or unmakes a
      -- co-host; nobody but the owner changes the owner's own place (a
      -- co-host could otherwise mark the owner 'speaker', and the page
      -- would hide the owner's host controls); nobody is made 'host' from
      -- a browser.
      if not public.is_stage_host(new.room_id) then
        raise exception 'not_host' using errcode = '42501';
      end if;
      if new.stage_role = 'host' then
        raise exception 'stage_role_not_allowed' using errcode = '42501';
      end if;
      if (new.stage_role = 'cohost' or old.stage_role in ('host', 'cohost')
          or public.is_room_owner(new.room_id, new.user_id))
         and not public.is_room_owner(new.room_id) then
        raise exception 'owner_only' using errcode = '42501';
      end if;
    end if;
  end if;

  -- A hand goes up now, and only its owner raises it. The line is in the
  -- order hands went up, so a time sent by the browser could have put
  -- its sender at the front; and a locked room took hands sent this way.
  if new.hand_raised_at is not null
     and (tg_op = 'INSERT' or new.hand_raised_at is distinct from old.hand_raised_at) then
    if not v_own then
      raise exception 'hand_not_yours' using errcode = '42501';
    end if;
    if public.speaker_requests_locked(new.room_id) and not public.is_stage_host(new.room_id) then
      raise exception 'requests_locked' using errcode = 'P0001';
    end if;
    new.hand_raised_at := now();
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_participant_write on public.debate_participants;
create trigger trg_guard_participant_write
  before insert or update on public.debate_participants
  for each row execute function public.guard_participant_write();

-- ── 4. The guard on an invite ────────────────────────────────────────
-- The invitee could write any column of an invite sent to them, so one
-- that was declined or taken back could be set to waiting again.
create or replace function public.guard_stage_invite_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_me uuid;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  v_me := auth.uid();

  if tg_op = 'INSERT' then
    -- A new invite is waiting, unanswered and unused, whatever was sent.
    new.status := 'pending';
    new.responded_at := null;
    new.used_at := null;
    new.created_at := now();
    return new;
  end if;

  if new.id is distinct from old.id
     or new.room_id is distinct from old.room_id
     or new.inviter_id is distinct from old.inviter_id
     or new.invitee_id is distinct from old.invitee_id
     or new.created_at is distinct from old.created_at
     or new.used_at is distinct from old.used_at then
    raise exception 'invite_not_editable' using errcode = '42501';
  end if;

  if new.status is distinct from old.status then
    if old.status <> 'pending' then
      raise exception 'invite_already_answered' using errcode = 'P0001';
    end if;
    if new.status in ('accepted', 'declined') then
      if old.invitee_id is distinct from v_me then
        raise exception 'invite_not_yours' using errcode = '42501';
      end if;
      -- An invite is open for two minutes (as in accept_stage_invite).
      if new.status = 'accepted' and old.created_at <= now() - interval '2 minutes' then
        raise exception 'invite_expired' using errcode = 'P0001';
      end if;
    elsif new.status = 'revoked' then
      if not public.is_stage_host(old.room_id) then
        raise exception 'not_host' using errcode = '42501';
      end if;
    else
      raise exception 'invite_already_answered' using errcode = 'P0001';
    end if;
    new.responded_at := now();
  elsif new.responded_at is distinct from old.responded_at then
    -- The time of an answer is the database's to write.
    new.responded_at := old.responded_at;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_stage_invite_write on public.stage_invites;
create trigger trg_guard_stage_invite_write
  before insert or update on public.stage_invites
  for each row execute function public.guard_stage_invite_write();

-- ── 5. Accepting an invite, as one step ──────────────────────────────
create or replace function public.accept_stage_invite(p_invite uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_inv public.stage_invites%rowtype;
  v_status text;
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '28000'; end if;

  select * into v_inv from public.stage_invites
   where id = p_invite and invitee_id = v_me
   for update;
  if not found then raise exception 'invite_not_found' using errcode = 'P0002'; end if;
  if v_inv.status <> 'pending' or v_inv.used_at is not null then
    raise exception 'invite_not_pending' using errcode = 'P0001';
  end if;
  -- An invite is open for two minutes: long enough to notice and answer,
  -- not a standing pass to the stage for the rest of the room.
  if v_inv.created_at <= now() - interval '2 minutes' then
    raise exception 'invite_expired' using errcode = 'P0001';
  end if;

  select r.status into v_status from public.debate_rooms r where r.id = v_inv.room_id;
  if v_status is null or v_status not in ('created', 'live') then
    raise exception 'room_not_active' using errcode = 'P0001';
  end if;
  if public.is_suspended(v_me) then
    raise exception using errcode = 'P0001', message = 'account_suspended: Your account is suspended.';
  end if;
  if public.is_room_banned(v_inv.room_id, v_me) then
    raise exception using errcode = 'P0001', message = 'banned_from_room: You have been removed from this room by the host.';
  end if;
  -- An invite stands while whoever sent it is still a host of the room.
  if not public.stage_invite_stands(v_inv.room_id, v_inv.inviter_id) then
    raise exception 'invite_withdrawn' using errcode = 'P0001';
  end if;

  update public.stage_invites
     set status = 'accepted', responded_at = now(), used_at = now()
   where id = p_invite;

  insert into public.debate_participants (room_id, user_id, role, stance, stage_role)
  values (v_inv.room_id, v_me, 'spectator', null, 'speaker')
  on conflict (room_id, user_id) do update
     set stage_role = case when public.debate_participants.stage_role in ('host', 'cohost')
                           then public.debate_participants.stage_role else 'speaker' end,
         hand_raised_at = null,
         joined_at = case when public.debate_participants.left_at is not null then now()
                          else public.debate_participants.joined_at end,
         left_at = null;
end;
$$;

-- ── 6. A host moving someone on or off the stage, as one step ────────
create or replace function public.host_set_stage_role(p_room uuid, p_user uuid, p_stage_role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_owner uuid;
  v_status text;
  v_row uuid;
  v_old text;
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if p_stage_role is null or p_stage_role not in ('cohost', 'speaker', 'audience') then
    raise exception 'invalid_stage_role' using errcode = '22023';
  end if;

  select r.host_id, r.status into v_owner, v_status from public.debate_rooms r where r.id = p_room;
  if v_owner is null then raise exception 'room_not_found' using errcode = 'P0002'; end if;
  if not public.is_stage_host(p_room) then raise exception 'not_host' using errcode = '42501'; end if;
  if v_status not in ('created', 'live') then raise exception 'room_not_active' using errcode = 'P0001'; end if;

  select p.id, p.stage_role into v_row, v_old
    from public.debate_participants p
   where p.room_id = p_room and p.user_id = p_user and p.left_at is null
   for update;
  if v_row is null then raise exception 'not_in_room' using errcode = 'P0002'; end if;

  -- Only the room's owner makes or unmakes a co-host, and nobody but the
  -- owner changes the owner's own place.
  if (p_stage_role = 'cohost' or v_old in ('host', 'cohost') or p_user = v_owner) and v_me <> v_owner then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if p_stage_role in ('speaker', 'cohost') and public.is_room_banned(p_room, p_user) then
    raise exception 'banned_from_room' using errcode = 'P0001';
  end if;

  update public.debate_participants
     set stage_role = p_stage_role, hand_raised_at = null
   where id = v_row;
end;
$$;

-- ── 7. Raising a hand ────────────────────────────────────────────────
-- The function runs as the database's owner, so the table's own rules
-- (no seat for someone banned or suspended, or in a room they cannot
-- enter) did not apply to it: a banned person could sit back down by
-- raising a hand.
create or replace function public.raise_hand(p_room uuid, p_raised boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_locked boolean;
  v_existing uuid;
begin
  if v_me is null then raise exception 'not_authenticated' using errcode = '28000'; end if;

  select speaker_requests_locked into v_locked from public.debate_rooms where id = p_room;
  if not found then raise exception 'room_not_found' using errcode = 'P0002'; end if;
  if p_raised and coalesce(v_locked, false) and not public.is_stage_host(p_room) then
    raise exception 'requests_locked' using errcode = 'P0001';
  end if;

  select id into v_existing
  from public.debate_participants
  where room_id = p_room and user_id = v_me;

  if p_raised or v_existing is null then
    if not public.can_enter_room(p_room, v_me) then
      raise exception 'room_not_found' using errcode = 'P0002';
    end if;
    if public.is_room_banned(p_room, v_me) then
      raise exception using errcode = 'P0001', message = 'banned_from_room: You have been removed from this room by the host.';
    end if;
    if public.is_suspended(v_me) then
      raise exception using errcode = 'P0001', message = 'account_suspended: Your account is suspended.';
    end if;
  end if;

  if v_existing is null then
    insert into public.debate_participants (room_id, user_id, role, stance, hand_raised_at)
    values (p_room, v_me, 'spectator', null, case when p_raised then now() else null end);
  else
    update public.debate_participants
       set hand_raised_at = case when p_raised then now() else null end,
           left_at = case when p_raised then null else left_at end
     where id = v_existing;
  end if;
end;
$$;

-- ── 8. Who may call what ─────────────────────────────────────────────
revoke all on function public.accept_stage_invite(uuid) from public, anon;
revoke all on function public.host_set_stage_role(uuid, uuid, text) from public, anon;
revoke all on function public.use_stage_invite(uuid) from public, anon;
revoke all on function public.stage_invite_stands(uuid, uuid) from public, anon;
grant execute on function public.stage_invite_stands(uuid, uuid) to authenticated;
grant execute on function public.accept_stage_invite(uuid) to authenticated;
grant execute on function public.host_set_stage_role(uuid, uuid, text) to authenticated;
grant execute on function public.use_stage_invite(uuid) to authenticated;
grant execute on function public.is_room_owner(uuid, uuid) to anon, authenticated;
grant execute on function public.speaker_requests_locked(uuid) to anon, authenticated;
