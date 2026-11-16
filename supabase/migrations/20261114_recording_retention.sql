-- Recordings delete themselves (Jordan, 2026-11-14): 30 days after the
-- room ends, the video goes from the bucket, and with it the transcripts,
-- the fact checks and the clips cut from it. The room's page, its votes,
-- its chat and its comments stay, and the page says the recording is gone.
--
-- Recordings that exist when this ships get their 30 days from the day
-- it ships, so nothing disappears the day it goes out.
--
-- The files are deleted by the daily maintenance job
-- (/api/cron/maintenance → lib/recordingRetention), which lists the
-- room's folder in the bucket and deletes it, then calls
-- forget_recording for the database half.
--
-- Also here: a clip is only ever a window of its recording. No file of
-- its own is kept, so nothing can be uploaded as one any more.

alter table public.debate_rooms
  add column if not exists recording_expires_at timestamptz,
  add column if not exists recording_deleted_at timestamptz;

comment on column public.debate_rooms.recording_expires_at is
  'When the recording, its transcripts, fact checks and clips are deleted (30 days after the room ends).';
comment on column public.debate_rooms.recording_deleted_at is
  'When they were deleted; recording_url is null from then on.';

-- Today's recordings: 30 days from the day this ships.
update public.debate_rooms
   set recording_expires_at = now() + interval '30 days'
 where recording_url is not null
   and status = 'ended'
   and recording_expires_at is null;

-- From here on: stamped when a recorded room ends, and moved later if
-- the recorder's own end lands after the room's.
create or replace function public.stamp_recording_expiry()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if new.status = 'ended' and new.recording_url is not null and new.recording_deleted_at is null then
    new.recording_expires_at := greatest(
      coalesce(new.recording_expires_at, '-infinity'::timestamptz),
      coalesce(new.recording_ended_at, new.ended_at, now()) + interval '30 days'
    );
  end if;
  return new;
end;
$$;

drop trigger if exists debate_rooms_recording_expiry on public.debate_rooms;
create trigger debate_rooms_recording_expiry
  before insert or update of status, recording_url, recording_ended_at, ended_at
  on public.debate_rooms
  for each row execute function public.stamp_recording_expiry();

create index if not exists debate_rooms_recording_due
  on public.debate_rooms (recording_expires_at)
  where recording_url is not null and recording_deleted_at is null;

-- The database half of deleting a recording, once its files are gone
-- from the bucket. Only acts on a recording whose time is up; true when
-- it did. Service role only.
create or replace function public.forget_recording(p_room uuid)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not exists (
    select 1 from public.debate_rooms
    where id = p_room and recording_expires_at <= now() and recording_deleted_at is null
  ) then
    return false;
  end if;

  delete from public.clips where room_id = p_room;
  delete from public.replay_transcripts where room_id = p_room;
  delete from public.debate_utterances where room_id = p_room;
  delete from public.recording_speech_spans where room_id = p_room;
  if to_regclass('public.recording_fact_checks') is not null then
    execute 'delete from public.recording_fact_checks where room_id = $1' using p_room;
    execute 'delete from public.recording_fact_check_runs where room_id = $1' using p_room;
  end if;

  update public.debate_rooms
     set recording_url = null,
         hls_url = null,
         recording_parts = '[]'::jsonb,
         recording_deleted_at = now()
   where id = p_room;
  return true;
end;
$$;

revoke execute on function public.forget_recording(uuid) from public, anon, authenticated;

-- The replay page reads when the recording goes, and whether it has.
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
    'recording_url', r.recording_url,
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

-- ── Clips: a window of the recording, never a file ─────────────────
-- Every clip so far is one (production on 2026-11-14: 1 clip, no
-- uploaded or exported files). The columns stay for the app builds
-- already on phones, which still read them.
alter table public.clips
  drop constraint if exists clips_window_only;
alter table public.clips
  add constraint clips_window_only check (video_url is null and export_url is null);

-- Nothing uploads into the clips bucket any more.
drop policy if exists "authenticated users upload clips to their folder" on storage.objects;
drop policy if exists "clip videos are publicly readable" on storage.objects;
do $$
begin
  -- Empty (no objects on 2026-11-14). Storage may refuse a direct
  -- delete; then it can be removed from the dashboard.
  delete from storage.buckets where id = 'clips'
    and not exists (select 1 from storage.objects where bucket_id = 'clips');
exception when others then
  raise notice 'clips bucket left in place: %', sqlerrm;
end;
$$;
