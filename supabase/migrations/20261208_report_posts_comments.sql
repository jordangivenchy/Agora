-- ============================================================
-- 20261208_report_posts_comments.sql
--
-- Report a post or a comment. Until now only people could be
-- reported (20260705_reports.sql); app stores ask for a way to report
-- what someone wrote too. Same table, same reasons, same queue:
--
--   • user_reports gains post_id and comment_id, and two contexts,
--     'post' and 'comment'. A comment report carries its post as
--     well, for the link. Neither has a foreign key, on purpose: the
--     report keeps saying which post or comment it was about after a
--     moderator removes it. Its words are copied into message_content
--     when it is reported, as a chat message's are.
--   • submit_report takes p_post and p_comment. The post or comment
--     has to exist, be visible to the person reporting it, and be by
--     the person reported. Repeat reports of the same thing within
--     ten minutes return the first one, as before.
--   • mod_list_reports also returns post_id, comment_id and
--     content_gone (true once the post or comment has been deleted).
--   • mod_remove_reported(report) deletes the reported post or
--     comment (its replies go with it, as a delete always does), and
--     marks that report, and any other open report of the same thing,
--     actioned. Site moderators only; audit-logged.
-- ============================================================

alter table public.user_reports
  add column if not exists post_id uuid,
  add column if not exists comment_id uuid;

alter table public.user_reports drop constraint if exists user_reports_context_check;
alter table public.user_reports add constraint user_reports_context_check
  check (context in ('room', 'profile', 'chat', 'history', 'post', 'comment'));

alter table public.user_reports drop constraint if exists user_reports_target_check;
alter table public.user_reports add constraint user_reports_target_check
  check (
    (context = 'post' and post_id is not null and comment_id is null)
    or (context = 'comment' and post_id is not null and comment_id is not null)
    or (context not in ('post', 'comment') and post_id is null and comment_id is null)
  );

-- ─── submit_report: two more arguments ─────────────────────────────
-- A new argument list is a new function, and two would leave callers
-- that name only the first six ambiguous, so the old one goes.
drop function if exists public.submit_report(uuid, text, text, text, uuid, uuid);

create or replace function public.submit_report(
  p_reported    uuid,
  p_reason      text,
  p_description text default null,
  p_context     text default 'profile',
  p_room        uuid default null,
  p_message     uuid default null,
  p_post        uuid default null,
  p_comment     uuid default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me          uuid := auth.uid();
  v_username    text;
  v_msg_content text;
  v_room_state  jsonb;
  v_existing    uuid;
  v_id          uuid;
  v_desc        text := nullif(trim(coalesce(p_description, '')), '');
  v_post        uuid;
  v_comment     uuid;
  v_author      uuid;
  v_community   uuid;
begin
  if v_me is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_reported = v_me then
    raise exception 'cannot_report_self' using errcode = 'P0001';
  end if;

  if p_reason not in (
    'harassment', 'hate_speech', 'threats_violence', 'spam',
    'sexual_content', 'misinformation', 'impersonation',
    'inappropriate_username', 'other'
  ) then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;

  -- (The old function gave this a message twice, which Postgres
  -- refuses, so "Other" with no words came back as a raise error.)
  if p_reason = 'other' and v_desc is null then
    raise exception 'description_required'
      using errcode = '22023',
            hint = 'Please describe the problem when choosing Other.';
  end if;

  if p_context not in ('room', 'profile', 'chat', 'history', 'post', 'comment') then
    raise exception 'invalid_context' using errcode = '22023';
  end if;

  -- A post or a comment: it has to be there, the reporter has to be
  -- able to see it, and it has to be the reported person's. Its words
  -- are kept with the report.
  if p_context = 'post' then
    if p_post is null then
      raise exception 'post_required' using errcode = '22023';
    end if;
    select p.id, p.author_id, p.community_id,
           p.title || coalesce(E'\n\n' || nullif(p.body, ''), '')
      into v_post, v_author, v_community, v_msg_content
      from public.community_posts p
     where p.id = p_post;
  elsif p_context = 'comment' then
    if p_comment is null then
      raise exception 'comment_required' using errcode = '22023';
    end if;
    select c.id, c.post_id, c.author_id, p.community_id, c.body
      into v_comment, v_post, v_author, v_community, v_msg_content
      from public.community_comments c
      join public.community_posts p on p.id = c.post_id
     where c.id = p_comment;
  elsif p_post is not null or p_comment is not null then
    raise exception 'invalid_context' using errcode = '22023';
  end if;

  if p_context in ('post', 'comment') then
    if v_post is null or not public.community_visible(v_community, v_me) then
      raise exception 'content_not_found' using errcode = 'P0002';
    end if;
    if v_author is distinct from p_reported then
      raise exception 'wrong_author' using errcode = '22023';
    end if;
  end if;

  -- Snapshot the reported user's current handle.
  select username into v_username from public.users where id = p_reported;
  if v_username is null then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;

  -- Snapshot the offending message (must belong to the reported user —
  -- prevents attaching someone else's words as "evidence").
  if p_message is not null then
    select content into v_msg_content
    from public.room_messages
    where id = p_message and user_id = p_reported;
  end if;

  -- Snapshot the room's state at report time.
  if p_room is not null then
    select jsonb_build_object(
      'status', r.status,
      'motion', r.motion,
      'is_private', r.is_private,
      'started_at', r.started_at,
      'participant_count', (
        select count(*) from public.debate_participants dp
        where dp.room_id = r.id and dp.left_at is null
      )
    )
    into v_room_state
    from public.debate_rooms r
    where r.id = p_room;
  end if;

  -- Dedupe repeat submissions.
  select id into v_existing
  from public.user_reports
  where reporter_id = v_me
    and reported_user_id = p_reported
    and message_id is not distinct from p_message
    and post_id is not distinct from v_post
    and comment_id is not distinct from v_comment
    and created_at > now() - interval '10 minutes'
  limit 1;
  if v_existing is not null then
    return v_existing;
  end if;

  insert into public.user_reports (
    reporter_id, reported_user_id, reported_username,
    reason, description, context,
    room_id, message_id, message_content, room_state,
    post_id, comment_id
  ) values (
    v_me, p_reported, v_username,
    p_reason, v_desc, p_context,
    p_room, p_message, v_msg_content, v_room_state,
    v_post, v_comment
  )
  returning id into v_id;

  -- Audit-log the event if the security log exists (reports must not
  -- fail without it).
  begin
    perform public.log_security_event(
      'user_reported',
      jsonb_strip_nulls(jsonb_build_object(
        'report_id', v_id, 'reported_user_id', p_reported, 'reason', p_reason,
        'post_id', v_post, 'comment_id', v_comment
      ))
    );
  exception when undefined_function then
    null;
  end;

  return v_id;
end;
$$;

revoke all on function public.submit_report(uuid, text, text, text, uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.submit_report(uuid, text, text, text, uuid, uuid, uuid, uuid) to authenticated;

-- ─── mod_list_reports: which post or comment, and is it still there ─
-- New columns in a function's result need a fresh function.
drop function if exists public.mod_list_reports(text, integer);

create or replace function public.mod_list_reports(
  p_status text default 'open',
  p_limit  integer default 50
)
returns table (
  id uuid,
  created_at timestamptz,
  status text,
  reason text,
  description text,
  context text,
  room_id uuid,
  message_content text,
  reporter_id uuid,
  reporter_username text,
  reported_user_id uuid,
  reported_username text,
  post_id uuid,
  comment_id uuid,
  content_gone boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.assert_moderator();

  if p_status is not null
     and p_status not in ('open', 'reviewed', 'actioned', 'dismissed') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  return query
  select
    r.id,
    r.created_at,
    r.status,
    r.reason,
    r.description,
    r.context,
    r.room_id,
    r.message_content,
    r.reporter_id,
    coalesce(ru.username, '(deleted)') as reporter_username,
    r.reported_user_id,
    -- reported_username was captured at report time; fall back to the
    -- live row in case the capture is stale.
    coalesce(r.reported_username, tu.username, '(deleted)') as reported_username,
    r.post_id,
    r.comment_id,
    case
      when r.comment_id is not null then
        not exists (select 1 from public.community_comments c where c.id = r.comment_id)
      when r.post_id is not null then
        not exists (select 1 from public.community_posts p where p.id = r.post_id)
    end as content_gone
  from public.user_reports r
  left join public.users ru on ru.id = r.reporter_id
  left join public.users tu on tu.id = r.reported_user_id
  where (p_status is null or r.status = p_status)
  order by r.created_at desc
  limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$$;

revoke all on function public.mod_list_reports(text, integer) from public, anon;
grant execute on function public.mod_list_reports(text, integer) to authenticated;

-- ─── mod_remove_reported: take the post or comment down ─────────────
create or replace function public.mod_remove_reported(p_report uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_context text;
  v_post    uuid;
  v_comment uuid;
  v_old     text;
  v_removed integer := 0;
  v_closed  integer := 0;
begin
  perform public.assert_moderator();

  select context, post_id, comment_id, status
    into v_context, v_post, v_comment, v_old
    from public.user_reports
   where id = p_report;
  if v_context is null then
    raise exception 'report_not_found' using errcode = 'P0002';
  end if;
  if v_context not in ('post', 'comment') then
    raise exception 'nothing_to_remove' using errcode = '22023';
  end if;

  if v_context = 'comment' then
    delete from public.community_comments where id = v_comment;
  else
    delete from public.community_posts where id = v_post;
  end if;
  get diagnostics v_removed = row_count;

  -- This report, and every other open one about the same post or
  -- comment, is dealt with.
  update public.user_reports
     set status = 'actioned'
   where id = p_report
      or (status in ('open', 'reviewed')
          and context = v_context
          and (case when v_context = 'comment' then comment_id = v_comment
                    else post_id = v_post end));
  get diagnostics v_closed = row_count;

  insert into public.security_audit_log (user_id, event_type, metadata)
  values (
    auth.uid(),
    'report_content_removed',
    jsonb_strip_nulls(jsonb_build_object(
      'report_id', p_report, 'previous_status', v_old, 'context', v_context,
      'post_id', v_post, 'comment_id', v_comment,
      'removed', v_removed > 0, 'reports_closed', v_closed
    ))
  );

  return case when v_removed > 0 then 'removed' else 'already_gone' end;
end;
$$;

revoke all on function public.mod_remove_reported(uuid) from public, anon;
grant execute on function public.mod_remove_reported(uuid) to authenticated;
