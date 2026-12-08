-- ─── Post the recording, or keep it ──────────────────────────────────
-- Jordan, 2026-12-08: when a live ends the host is asked whether to post
-- its recording. Posting gives it a title and description and can trim
-- it; until the host answers, and if they choose not to, only the host
-- can watch it (and can still post it later).
--
-- recording_visibility: 'pending' (not answered yet), 'posted' or
-- 'private'. It defaults to 'posted', so every recording made before
-- this ships, and any recorded by site code that predates it, stays as
-- it is. The site marks a recording 'pending' when it starts filming
-- (lib/recordingEgress).
--
-- recording_trim_start / recording_trim_end: the part that plays, in
-- seconds of the video; null means from its start / to its end. The
-- files are untouched, as clips are ranges and not files.
--
-- What "only the host" covers: the past discussion's page, the feed,
-- search, profiles and the "recording ready" notices and Discord post.
-- The files themselves are on the public bucket as every recording is.

alter table public.debate_rooms
  add column if not exists recording_visibility text not null default 'posted',
  add column if not exists recording_trim_start real,
  add column if not exists recording_trim_end real;

alter table public.debate_rooms drop constraint if exists debate_rooms_recording_visibility_check;
alter table public.debate_rooms add constraint debate_rooms_recording_visibility_check
  check (recording_visibility in ('pending', 'posted', 'private'));

alter table public.debate_rooms drop constraint if exists debate_rooms_recording_trim_check;
alter table public.debate_rooms add constraint debate_rooms_recording_trim_check
  check ((recording_trim_start is null or recording_trim_start >= 0)
         and (recording_trim_end is null or recording_trim_end > coalesce(recording_trim_start, 0)));

-- ─── The past discussion's page ──────────────────────────────────────
-- Unchanged but for the recording: its address only for the host until
-- it's posted, and whether there is one, its state and its trim for all.
create or replace function public.get_debate_replay(p_room uuid)
returns jsonb
language sql
stable
set search_path to 'public'
as $function$
  select jsonb_build_object(
    'id', r.id,
    'motion', r.motion,
    'topic_key', r.topic_key,
    'status', r.status,
    'created_at', r.created_at,
    'started_at', r.started_at,
    'ended_at', r.ended_at,
    'viewer_count', r.viewer_count,
    'community_id', r.community_id,
    'thumbnail_url', r.thumbnail_url,
    'host', (
      select jsonb_build_object(
        'id', u.id, 'username', u.username,
        'display_name', u.display_name, 'avatar_url', u.avatar_url)
      from public.users u where u.id = r.host_id
    ),
    'speakers', coalesce((
      select jsonb_agg(s - 'rank' order by s->>'rank', s->>'username')
      from (
        select distinct on (p.user_id) jsonb_build_object(
          'id', u.id, 'username', u.username,
          'display_name', u.display_name, 'avatar_url', u.avatar_url,
          'role', case
                    when p.user_id = r.host_id then 'host'
                    when p.stage_role in ('host', 'cohost', 'speaker') then p.stage_role
                    else 'speaker'
                  end,
          'side', p.stance,
          'rank', case
                    when p.user_id = r.host_id then 0
                    when p.stage_role = 'cohost' then 1
                    else 2
                  end
        ) as s
        from public.debate_participants p
        join public.users u on u.id = p.user_id
        where p.room_id = r.id
          and (p.user_id = r.host_id
               or p.role = 'debater'
               or p.stage_role in ('host', 'cohost', 'speaker'))
        order by p.user_id, p.joined_at asc
      ) sp
    ), '[]'::jsonb),
    'recording_url', case when r.recording_visibility = 'posted' or r.host_id = auth.uid()
                          then r.recording_url end,
    'has_recording', r.recording_url is not null,
    'recording_visibility', r.recording_visibility,
    'recording_trim_start', r.recording_trim_start,
    'recording_trim_end', r.recording_trim_end,
    'recording_started_at', r.recording_started_at,
    'recording_ended_at', r.recording_ended_at,
    'recording_expires_at', r.recording_expires_at,
    'recording_deleted_at', r.recording_deleted_at,
    'discussion_post_id', r.discussion_post_id,
    'discussion_comment_count', coalesce((
      select count(*) from public.community_comments c
      where c.post_id = r.discussion_post_id
    ), 0),
    'transcript_count', (
      select count(*) from public.debate_utterances du where du.room_id = r.id
    )
  )
  from public.debate_rooms r
  where r.id = p_room;
$function$;

-- ─── Feed, search and profiles ───────────────────────────────────────
-- One line each in long functions, so they're edited in place: each
-- replacement must match exactly once, or this migration stops.
do $patch$
declare
  v_def text;
  v_new text;
  v_count int;
begin
  -- The feed: a past discussion shows once its recording is posted.
  select pg_get_functiondef('public.get_home_feed(text, integer, timestamp with time zone)'::regprocedure) into v_def;
  v_count := (length(v_def) - length(replace(v_def,
    'or (r.status = ''ended'' and r.recording_url is not null', ''))) /
    length('or (r.status = ''ended'' and r.recording_url is not null');
  if v_count <> 1 then raise exception 'get_home_feed: expected 1 match, found %', v_count; end if;
  v_new := replace(v_def,
    'or (r.status = ''ended'' and r.recording_url is not null',
    'or (r.status = ''ended'' and r.recording_url is not null and r.recording_visibility = ''posted''');
  execute v_new;

  -- Search: the room is still found, its recording only once posted.
  select pg_get_functiondef('public.search_all(text, text, integer, integer)'::regprocedure) into v_def;
  v_count := (length(v_def) - length(replace(v_def, '''recording_url'', r.recording_url,', ''))) /
    length('''recording_url'', r.recording_url,');
  if v_count <> 1 then raise exception 'search_all: expected 1 match, found %', v_count; end if;
  v_new := replace(v_def,
    '''recording_url'', r.recording_url,',
    '''recording_url'', case when r.recording_visibility = ''posted'' or r.host_id = auth.uid() then r.recording_url end,');
  execute v_new;

  -- Profiles: likewise, in both the hosted and the debated lists.
  select pg_get_functiondef('public.get_profile_page(text)'::regprocedure) into v_def;
  v_count := (length(v_def) - length(replace(v_def, 'r.thumbnail_url, r.recording_url, r.host_id,', ''))) /
    length('r.thumbnail_url, r.recording_url, r.host_id,');
  if v_count <> 2 then raise exception 'get_profile_page: expected 2 matches, found %', v_count; end if;
  v_new := replace(v_def,
    'r.thumbnail_url, r.recording_url, r.host_id,',
    'r.thumbnail_url, case when r.recording_visibility = ''posted'' or r.host_id = auth.uid() then r.recording_url end as recording_url, r.host_id,');
  execute v_new;
end;
$patch$;

-- ─── "The recording is ready" ────────────────────────────────────────
-- The host hears when it's ready, posted or not (to post it); the
-- debaters, and Discord, once it's posted — whichever comes last.
create or replace function public.notify_v2_room_state()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_became_scheduled boolean;
  v_became_live boolean;
  v_recording_done boolean;
  v_recording_posted boolean;
  v_discussion_opened boolean;
begin
  if new.is_private then
    return new;
  end if;

  v_became_scheduled :=
    new.scheduled_start is not null
    and new.status in ('created', 'scheduled')
    and (tg_op = 'INSERT' or old.scheduled_start is null);
  v_became_live :=
    new.status = 'live'
    and (tg_op = 'INSERT' or old.status is distinct from 'live')
    -- queue-matched 1v1s go live silently
    and not (coalesce(new.pro_size, 10) = 1 and coalesce(new.con_size, 10) = 1);
  v_recording_done :=
    tg_op = 'UPDATE'
    and new.recording_ended_at is not null
    and old.recording_ended_at is null;
  v_recording_posted :=
    tg_op = 'UPDATE'
    and new.recording_visibility = 'posted'
    and old.recording_visibility is distinct from 'posted'
    and new.recording_ended_at is not null
    and new.recording_url is not null;
  v_discussion_opened :=
    tg_op = 'UPDATE'
    and new.discussion_post_id is not null
    and old.discussion_post_id is null;

  if v_became_scheduled then
    insert into public.notifications (user_id, type, actor_id, room_id, meta)
    select f.follower_id, 'followed_scheduled', new.host_id, new.id,
           jsonb_build_object('scheduled_start', new.scheduled_start)
    from public.user_follows f
    where f.following_id = new.host_id
      and f.follower_id <> new.host_id
      and public.notif_enabled(f.follower_id, 'followed_scheduled')
      and not exists (
        select 1 from public.user_blocks b
        where (b.blocker_id = f.follower_id and b.blocked_id = new.host_id)
           or (b.blocker_id = new.host_id and b.blocked_id = f.follower_id))
      and not exists (
        select 1 from public.notifications n
        where n.user_id = f.follower_id and n.room_id = new.id
          and n.type = 'followed_scheduled');
  end if;

  if v_became_live then
    insert into public.notifications (user_id, type, actor_id, room_id)
    select f.follower_id, 'followed_live', new.host_id, new.id
    from public.user_follows f
    where f.following_id = new.host_id
      and f.follower_id <> new.host_id
      and public.notif_enabled(f.follower_id, 'followed_live')
      and not exists (
        select 1 from public.room_reminders rr
        where rr.room_id = new.id and rr.user_id = f.follower_id)
      and not exists (
        select 1 from public.user_blocks b
        where (b.blocker_id = f.follower_id and b.blocked_id = new.host_id)
           or (b.blocker_id = new.host_id and b.blocked_id = f.follower_id))
      and not exists (
        select 1 from public.notifications n
        where n.user_id = f.follower_id and n.room_id = new.id
          and n.type in ('room_live', 'followed_live'));
  end if;

  if v_recording_done or v_recording_posted then
    insert into public.notifications (user_id, type, actor_id, room_id)
    select s.uid, 'debate_replay_ready', null, new.id
    from (
      select new.host_id as uid
      union
      select p.user_id from public.debate_participants p
      where p.room_id = new.id and p.role = 'debater'
        and new.recording_visibility = 'posted'
    ) s
    where public.notif_enabled(s.uid, 'debate_replay_ready')
      and not exists (
        select 1 from public.notifications n
        where n.user_id = s.uid and n.room_id = new.id
          and n.type = 'debate_replay_ready');
  end if;

  if v_discussion_opened then
    perform public.notif_emit(
      new.host_id, 'discussion_opened', auth.uid(),
      new.id, new.discussion_post_id, null, '{}'::jsonb, null);
  end if;

  return new;
end;
$function$;

create or replace function public.notify_discord_room_state()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if new.is_private then
    return new;
  end if;

  if new.status = 'live'
     and (tg_op = 'INSERT' or old.status is distinct from 'live') then
    perform public.notify_discord('room_live', new.id);
  elsif tg_op = 'INSERT' and new.scheduled_start is not null then
    perform public.notify_discord('room_changed', new.id);
  elsif tg_op = 'UPDATE'
     and (old.status is distinct from new.status
          or old.scheduled_start is distinct from new.scheduled_start) then
    perform public.notify_discord('room_changed', new.id);
  end if;

  -- The recording, once it's both finished and posted.
  if tg_op = 'UPDATE'
     and new.recording_url is not null
     and new.recording_ended_at is not null
     and new.recording_visibility = 'posted'
     and (old.recording_ended_at is null or old.recording_visibility is distinct from 'posted') then
    perform public.notify_discord('recording_ready', new.id);
  end if;

  return new;
end;
$function$;

-- Both fire on named columns only: posting has to be one of them.
drop trigger if exists trg_notify_v2_room_state on public.debate_rooms;
create trigger trg_notify_v2_room_state
  after insert or update of status, scheduled_start, recording_ended_at, discussion_post_id, recording_visibility
  on public.debate_rooms
  for each row execute function public.notify_v2_room_state();

drop trigger if exists trg_notify_discord_room_state on public.debate_rooms;
create trigger trg_notify_discord_room_state
  after insert or update of status, scheduled_start, recording_ended_at, recording_visibility
  on public.debate_rooms
  for each row execute function public.notify_discord_room_state();
