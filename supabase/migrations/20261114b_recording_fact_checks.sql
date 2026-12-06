-- Fact checks on recordings (Jordan, 2026-11-14). Once a recording's
-- transcript is done, /api/internal/fact-check-recording picks out the
-- claims of fact in it and checks each one against Wikipedia, with
-- Gemini on Google's free tier (lib/factCheck). The replay page shows
-- each check as the recording reaches the moment it was said, and marks
-- them on the seek bar.
--
-- Every checked claim is shown, the ones that check out as well as
-- the ones that don't. A claim stays hidden until it has a verdict.
-- Checks go when the recording does (forget_recording,
-- 20261114_recording_retention.sql, which this follows: the job below
-- reads its recording_expires_at and recording_deleted_at).

create table if not exists public.recording_fact_checks (
  id             uuid primary key default gen_random_uuid(),
  room_id        uuid not null references public.debate_rooms(id) on delete cascade,
  -- Seconds in the recording_started_at frame, like the transcript's lines.
  offset_seconds real not null,
  end_seconds    real not null,
  speaker_id     uuid references public.users(id) on delete set null,
  -- The words as the transcript has them.
  quote          text not null,
  -- The claim, put so that it reads on its own.
  claim          text not null,
  -- What to look it up under on Wikipedia (at most two searches).
  search_terms   text[] not null default '{}',
  verdict        text check (verdict in ('true', 'misleading', 'false', 'unclear')),
  confidence     real,
  explanation    text,
  -- [{title, url}]: the Wikipedia articles the verdict rests on.
  sources        jsonb not null default '[]'::jsonb,
  model          text,
  checked_at     timestamptz,
  created_at     timestamptz not null default now()
);

create index if not exists recording_fact_checks_room
  on public.recording_fact_checks (room_id, offset_seconds);

alter table public.recording_fact_checks enable row level security;

drop policy if exists "fact checks readable when room enterable" on public.recording_fact_checks;
create policy "fact checks readable when room enterable"
  on public.recording_fact_checks for select
  using (verdict is not null and public.can_enter_room(room_id, auth.uid()));

revoke all on public.recording_fact_checks from anon, authenticated;
grant select on public.recording_fact_checks to anon, authenticated;

-- One row per recording: where its checking stands. Service role only.
create table if not exists public.recording_fact_check_runs (
  room_id         uuid primary key references public.debate_rooms(id) on delete cascade,
  status          text not null default 'queued'
                  check (status in ('queued', 'processing', 'done', 'failed', 'skipped')),
  attempts        integer not null default 0,
  -- The transcript's updated_at when its claims were picked out: a
  -- transcript made again is checked again.
  transcript_at   timestamptz,
  model           text,
  error           text,
  next_attempt_at timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

alter table public.recording_fact_check_runs enable row level security;
revoke all on public.recording_fact_check_runs from anon, authenticated;

-- Every five minutes: two recordings whose transcript is done and whose
-- checks aren't (or were left waiting, or were made from a transcript
-- that has since been made again). A recording with less than a day
-- left isn't started.
create or replace function public.enqueue_fact_checks()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r record;
  v_secret text;
  v_origin text;
  n integer := 0;
begin
  select value into v_secret from public.app_config where key = 'reminder_webhook_secret';
  select value into v_origin from public.app_config where key = 'app_origin';
  if v_secret is null or v_origin is null then return 0; end if;

  for r in
    select t.room_id
    from public.replay_transcripts t
    join public.debate_rooms dr on dr.id = t.room_id
    left join public.recording_fact_check_runs f on f.room_id = t.room_id
    where t.status = 'done'
      and case when jsonb_typeof(t.lines) = 'array' then jsonb_array_length(t.lines) else 0 end > 0
      and dr.recording_url is not null
      and dr.recording_deleted_at is null
      and coalesce(dr.recording_expires_at, 'infinity'::timestamptz) > now() + interval '1 day'
      and (
        f.room_id is null
        or (f.status in ('done', 'skipped') and f.transcript_at is distinct from t.updated_at)
        or (f.status = 'queued' and coalesce(f.next_attempt_at, f.updated_at) <= now())
        or (f.status = 'processing' and f.updated_at < now() - interval '8 minutes')
      )
    order by (f.room_id is not null and f.status <> 'done') desc, t.updated_at desc
    limit 2
  loop
    insert into public.recording_fact_check_runs (room_id)
    values (r.room_id)
    on conflict (room_id) do nothing;

    perform net.http_post(
      url := v_origin || '/api/internal/fact-check-recording',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_secret
      ),
      body := jsonb_build_object('roomId', r.room_id)
    );
    n := n + 1;
  end loop;

  return n;
end;
$$;

revoke execute on function public.enqueue_fact_checks() from public, anon, authenticated;

select cron.schedule(
  'recording-fact-checks',
  '*/5 * * * *',
  'select public.enqueue_fact_checks()'
);
