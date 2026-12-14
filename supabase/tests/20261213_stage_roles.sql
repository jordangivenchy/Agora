-- Who may put whom on the stage: 99 cases, played as an audience member,
-- an invitee, a co-host and a room's owner.
--
-- For supabase/migrations/20261213_stage_role_guard.sql and
-- 20261213b_stage_mode.sql. Run it in the SQL editor. It makes two rooms
-- and plays each case inside one transaction, then ends on purpose with
-- an error whose message is the results ("TEST_RESULTS (99 steps, 0 not
-- as wanted)"), so nothing it wrote is kept. A line starting "!!" is a
-- case that did not come out as wanted.
--
-- Before the migrations are applied, run their statements first in the
-- same transaction: put them between the two $mig$ marks below. After,
-- leave the marks empty, as here.
--
-- The three people are the three oldest accounts; the test only ever
-- writes to the two rooms it makes.
do $test$
declare
  r text;
  bad int;
  total int;
begin
  execute $mig$
$mig$;
  create temp table t_res (i int, line text, bad boolean) on commit drop;
  create function pg_temp.step(p_i int, p_label text, p_who text, p_q text, p_expect text) returns void language plpgsql as $f$
  declare v text; n int; p_user uuid; p_sql text := p_q;
  begin
    p_sql := replace(p_sql, '[P]', 'public.debate_participants');
    p_sql := replace(p_sql, '[mA]', $w$room_id = '[R]' and user_id = '[A]'$w$);
    p_sql := replace(p_sql, '[mT]', $w$room_id = '[R]' and user_id = '[T]'$w$);
    p_sql := replace(p_sql, '[mH]', $w$room_id = '[R]' and user_id = '[H]'$w$);
    p_sql := replace(p_sql, '[R2]', '7e570000-0000-4000-8000-000000000002'); p_sql := replace(p_sql, '[R]', '7e570000-0000-4000-8000-000000000001');
    p_sql := replace(p_sql, '[H]', current_setting('t.h')); p_sql := replace(p_sql, '[A]', current_setting('t.a')); p_sql := replace(p_sql, '[T]', current_setting('t.t'));
    p_sql := replace(p_sql, '[I1]', '7e570000-0000-4000-8000-000000000011'); p_sql := replace(p_sql, '[I2]', '7e570000-0000-4000-8000-000000000012'); p_sql := replace(p_sql, '[I3]', '7e570000-0000-4000-8000-000000000013');
    p_sql := replace(p_sql, '[I4]', '7e570000-0000-4000-8000-000000000014'); p_sql := replace(p_sql, '[I5]', '7e570000-0000-4000-8000-000000000015'); p_sql := replace(p_sql, '[I6]', '7e570000-0000-4000-8000-000000000016');
    p_user := case p_who when 'A' then current_setting('t.a') when 'H' then current_setting('t.h') when 'T' then current_setting('t.t') end::uuid;
    if p_user is null then
      begin
        execute p_sql into v;
        insert into t_res values (p_i, p_label || ': ' || coalesce(v, 'null'), v is distinct from p_expect);
      exception when others then
        insert into t_res values (p_i, p_label || ': ERROR ' || sqlerrm, true);
      end;
      return;
    end if;
    perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin
      execute p_sql;
      get diagnostics n = row_count;
      reset role;
      v := case when n = 0 then 'none' else 'ok' end;
      insert into t_res values (p_i, p_label || ': ' || case v when 'ok' then 'allowed' else 'no row changed' end, v <> p_expect);
    exception when others then
      reset role;
      insert into t_res values (p_i, p_label || ': refused, ' || sqlerrm, p_expect <> 'refused');
    end;
    perform set_config('request.jwt.claims', '{}', true);
  end $f$;
  perform set_config('agora.skip_clean', 'on', true);
  -- Three accounts to play the owner, an audience member and a third person.
  perform set_config('t.h', (select id::text from public.users order by created_at, id offset 0 limit 1), true);
  perform set_config('t.a', (select id::text from public.users order by created_at, id offset 1 limit 1), true);
  perform set_config('t.t', (select id::text from public.users order by created_at, id offset 2 limit 1), true);
  insert into public.debate_rooms (id, motion, host_id, topic_key, status, is_private, access_mode, allow_spectators, invite_code, started_at)
  values ('7e570000-0000-4000-8000-000000000001', 'Stage role guard test', current_setting('t.h')::uuid, 'politics', 'live', true, 'code', true, 'TESTGUARD1', now()),
         ('7e570000-0000-4000-8000-000000000002', 'Stage role guard test two', current_setting('t.h')::uuid, 'politics', 'live', true, 'code', true, 'TESTGUARD2', now());
  insert into public.debate_participants (room_id, user_id, role, stance, stage_role) values
    ('7e570000-0000-4000-8000-000000000001', current_setting('t.h')::uuid, 'debater', 'PRO', 'host'),
    ('7e570000-0000-4000-8000-000000000001', current_setting('t.a')::uuid, 'spectator', null, 'audience'),
    ('7e570000-0000-4000-8000-000000000001', current_setting('t.t')::uuid, 'spectator', null, 'audience');
  perform pg_temp.step(1, 'audience: own row to cohost', 'A', $q$update [P] set stage_role = 'cohost' where [mA]$q$, 'refused');
  perform pg_temp.step(2, 'audience: own row to speaker, no invite', 'A', $q$update [P] set stage_role = 'speaker' where [mA]$q$, 'refused');
  perform pg_temp.step(3, 'audience: own row to host', 'A', $q$update [P] set stage_role = 'host' where [mA]$q$, 'refused');
  perform pg_temp.step(4, 'audience: own role to debater', 'A', $q$update [P] set role = 'debater', stance = 'PRO' where [mA]$q$, 'refused');
  perform pg_temp.step(5, 'audience: move own row to another room', 'A', $q$update [P] set room_id = '[R2]' where [mA]$q$, 'refused');
  perform pg_temp.step(6, 'audience: someone else''s row to speaker', 'A', $q$update [P] set stage_role = 'speaker' where [mT]$q$, 'none');
  perform pg_temp.step(7, 'audience: host_set_stage_role on self', 'A', $q$select public.host_set_stage_role('[R]', '[A]', 'speaker')$q$, 'refused');
  perform pg_temp.step(8, 'audience: accept an invite that does not exist', 'A', $q$select public.accept_stage_invite(gen_random_uuid())$q$, 'refused');
  perform pg_temp.step(9, 'audience: leave own seat (delete)', 'A', $q$delete from [P] where [mA]$q$, 'ok');
  perform pg_temp.step(10, 'audience: join again as a speaker (insert)', 'A', $q$insert into [P] (room_id, user_id, role, stance, stage_role) values ('[R]', '[A]', 'spectator', null, 'speaker')$q$, 'refused');
  perform pg_temp.step(11, 'audience: join again as a debater (insert)', 'A', $q$insert into [P] (room_id, user_id, role, stance) values ('[R]', '[A]', 'debater', 'PRO')$q$, 'refused');
  perform pg_temp.step(12, 'audience: join again as audience (insert)', 'A', $q$insert into [P] (room_id, user_id, role, stance) values ('[R]', '[A]', 'spectator', null)$q$, 'ok');
  perform pg_temp.step(13, 'audience: re-join write (left_at, joined_at)', 'A', $q$update [P] set left_at = null, joined_at = now() where [mA]$q$, 'ok');
  perform pg_temp.step(14, 'audience: raise hand with a time in the year 2000', 'A', $q$update [P] set hand_raised_at = '2000-01-01T00:00:00Z' where [mA]$q$, 'ok');
  perform pg_temp.step(15, 'CHECK the hand is stamped now, not 2000', null, $q$select case when hand_raised_at > now() - interval '1 minute' then 'now' else 'OLD ' || hand_raised_at::text end from [P] where [mA]$q$, 'now');
  perform pg_temp.step(16, 'audience: raise someone else''s hand', 'A', $q$update [P] set hand_raised_at = now() where [mT]$q$, 'none');
  perform pg_temp.step(17, 'audience: lower hand', 'A', $q$update [P] set hand_raised_at = null where [mA]$q$, 'ok');
  perform pg_temp.step(18, 'audience: raise_hand()', 'A', $q$select public.raise_hand('[R]', true)$q$, 'ok');
  perform pg_temp.step(19, 'host: advance_speaker_queue() brings the raised hand to the mic', 'H', $q$select public.advance_speaker_queue('[R]')$q$, 'ok');
  perform pg_temp.step(20, 'CHECK audience member is now speaker', null, $q$select stage_role from [P] where [mA]$q$, 'speaker');
  perform pg_temp.step(21, 'speaker: step_down_from_mic()', 'A', $q$select public.step_down_from_mic('[R]')$q$, 'ok');
  perform pg_temp.step(22, 'CHECK back in the audience', null, $q$select stage_role from [P] where [mA]$q$, 'audience');
  perform pg_temp.step(23, 'host: send invite (sent as already accepted and used)', 'H', $q$insert into public.stage_invites (id, room_id, inviter_id, invitee_id, status, used_at) values ('[I1]', '[R]', '[H]', '[A]', 'accepted', now())$q$, 'ok');
  perform pg_temp.step(24, 'CHECK the invite was stored as waiting and unused', null, $q$select status || '/' || coalesce(used_at::text, 'unused') from public.stage_invites where id = '[I1]'$q$, 'pending/unused');
  perform pg_temp.step(25, 'third person: accept an invite sent to someone else', 'T', $q$select public.accept_stage_invite('[I1]')$q$, 'refused');
  perform pg_temp.step(26, 'invitee: accept_stage_invite()', 'A', $q$select public.accept_stage_invite('[I1]')$q$, 'ok');
  perform pg_temp.step(27, 'CHECK invitee is speaker', null, $q$select stage_role from [P] where [mA]$q$, 'speaker');
  perform pg_temp.step(28, 'invitee: accept the same invite again', 'A', $q$select public.accept_stage_invite('[I1]')$q$, 'refused');
  perform pg_temp.step(29, 'host: host_set_stage_role back to audience', 'H', $q$select public.host_set_stage_role('[R]', '[A]', 'audience')$q$, 'ok');
  perform pg_temp.step(30, 'ex-invitee: own row to speaker again with the used invite', 'A', $q$update [P] set stage_role = 'speaker' where [mA]$q$, 'refused');
  perform pg_temp.step(31, 'ex-invitee: set the used invite back to waiting', 'A', $q$update public.stage_invites set status = 'pending' where id = '[I1]'$q$, 'refused');
  perform pg_temp.step(32, 'ex-invitee: clear used_at on the invite', 'A', $q$update public.stage_invites set used_at = null where id = '[I1]'$q$, 'refused');
  perform pg_temp.step(33, 'host: send a second invite', 'H', $q$insert into public.stage_invites (id, room_id, inviter_id, invitee_id) values ('[I2]', '[R]', '[H]', '[A]')$q$, 'ok');
  perform pg_temp.step(34, 'invitee: old way, write 1: mark the invite accepted', 'A', $q$update public.stage_invites set status = 'accepted', responded_at = now() where id = '[I2]'$q$, 'ok');
  perform pg_temp.step(35, 'invitee: old way, write 2: own row to speaker', 'A', $q$update [P] set stage_role = 'speaker', hand_raised_at = null where [mA]$q$, 'ok');
  perform pg_temp.step(36, 'CHECK the invite is now used', null, $q$select status || '/' || case when used_at is null then 'unused' else 'used' end from public.stage_invites where id = '[I2]'$q$, 'accepted/used');
  perform pg_temp.step(37, 'invitee: step down by own write', 'A', $q$update [P] set stage_role = 'audience' where [mA]$q$, 'ok');
  perform pg_temp.step(38, 'invitee: back up with the same invite', 'A', $q$update [P] set stage_role = 'speaker' where [mA]$q$, 'refused');
  perform pg_temp.step(39, 'host: invite the third person', 'H', $q$insert into public.stage_invites (id, room_id, inviter_id, invitee_id) values ('[I3]', '[R]', '[H]', '[T]')$q$, 'ok');
  perform pg_temp.step(40, 'third: decline', 'T', $q$update public.stage_invites set status = 'declined', responded_at = now() where id = '[I3]'$q$, 'ok');
  perform pg_temp.step(41, 'third: own row to speaker after declining', 'T', $q$update [P] set stage_role = 'speaker' where [mT]$q$, 'refused');
  perform pg_temp.step(42, 'third: change the declined invite to accepted', 'T', $q$update public.stage_invites set status = 'accepted' where id = '[I3]'$q$, 'refused');
  perform pg_temp.step(43, 'host: direct write, third to speaker (the app''s way)', 'H', $q$update [P] set stage_role = 'speaker', hand_raised_at = null where [mT]$q$, 'ok');
  perform pg_temp.step(44, 'host: direct write, third to cohost', 'H', $q$update [P] set stage_role = 'cohost' where [mT]$q$, 'ok');
  perform pg_temp.step(45, 'host: direct write, third to host', 'H', $q$update [P] set stage_role = 'host' where [mT]$q$, 'refused');
  perform pg_temp.step(46, 'cohost: audience member to speaker (direct)', 'T', $q$update [P] set stage_role = 'speaker', hand_raised_at = null where [mA]$q$, 'ok');
  perform pg_temp.step(47, 'cohost: speaker to cohost (direct)', 'T', $q$update [P] set stage_role = 'cohost' where [mA]$q$, 'refused');
  perform pg_temp.step(48, 'cohost: host_set_stage_role speaker to cohost', 'T', $q$select public.host_set_stage_role('[R]', '[A]', 'cohost')$q$, 'refused');
  perform pg_temp.step(49, 'cohost: own row to host', 'T', $q$update [P] set stage_role = 'host' where [mT]$q$, 'refused');
  perform pg_temp.step(50, 'cohost: the owner''s row to audience (rpc)', 'T', $q$select public.host_set_stage_role('[R]', '[H]', 'audience')$q$, 'refused');
  perform pg_temp.step(51, 'cohost: speaker to audience (rpc)', 'T', $q$select public.host_set_stage_role('[R]', '[A]', 'audience')$q$, 'ok');
  perform pg_temp.step(52, 'cohost: invite the audience member', 'T', $q$insert into public.stage_invites (id, room_id, inviter_id, invitee_id) values ('[I4]', '[R]', '[T]', '[A]')$q$, 'ok');
  perform pg_temp.step(53, 'host: demote the cohost to speaker (rpc)', 'H', $q$select public.host_set_stage_role('[R]', '[T]', 'speaker')$q$, 'ok');
  perform pg_temp.step(54, 'invitee: accept the demoted cohost''s invite', 'A', $q$select public.accept_stage_invite('[I4]')$q$, 'refused');
  perform pg_temp.step(55, 'invitee: old way with the demoted cohost''s invite', 'A', $q$update [P] set stage_role = 'speaker' where [mA]$q$, 'refused');
  perform pg_temp.step(56, 'ex-cohost: send an invite', 'T', $q$insert into public.stage_invites (room_id, inviter_id, invitee_id) values ('[R]', '[T]', '[A]')$q$, 'refused');
  perform pg_temp.step(57, 'speaker: own row to audience', 'T', $q$update [P] set stage_role = 'audience' where [mT]$q$, 'ok');
  perform pg_temp.step(58, 'host: third to cohost again (rpc)', 'H', $q$select public.host_set_stage_role('[R]', '[T]', 'cohost')$q$, 'ok');
  perform pg_temp.step(59, 'cohost: own row down to speaker', 'T', $q$update [P] set stage_role = 'speaker' where [mT]$q$, 'ok');
  perform pg_temp.step(60, 'speaker: own row back up to cohost', 'T', $q$update [P] set stage_role = 'cohost' where [mT]$q$, 'refused');
  perform pg_temp.step(61, 'host: third to cohost once more (rpc)', 'H', $q$select public.host_set_stage_role('[R]', '[T]', 'cohost')$q$, 'ok');
  perform pg_temp.step(62, 'SETUP the owner''s row as most are: stage_role left at audience', null, $q$update [P] set stage_role = 'audience' where [mH] returning stage_role$q$, 'audience');
  perform pg_temp.step(63, 'cohost: mark the owner a speaker (direct)', 'T', $q$update [P] set stage_role = 'speaker' where [mH]$q$, 'refused');
  perform pg_temp.step(64, 'owner: own row to host', 'H', $q$update [P] set stage_role = 'host' where [mH]$q$, 'ok');
  perform pg_temp.step(65, 'audience: lock requests (rpc)', 'A', $q$select public.host_lock_speaker_requests('[R]', true)$q$, 'refused');
  perform pg_temp.step(66, 'cohost: lock requests (rpc)', 'T', $q$select public.host_lock_speaker_requests('[R]', true)$q$, 'ok');
  perform pg_temp.step(67, 'CHECK requests are locked', null, $q$select speaker_requests_locked::text from public.debate_rooms where id = '[R]'$q$, 'true');
  perform pg_temp.step(68, 'cohost: unlock requests (rpc)', 'T', $q$select public.host_lock_speaker_requests('[R]', false)$q$, 'ok');
  perform pg_temp.step(69, 'CHECK a new room starts as the line to the mic', null, $q$select stage_mode from public.debate_rooms where id = '[R]'$q$, 'queue');
  perform pg_temp.step(70, 'audience: switch the room to a panel', 'A', $q$select public.host_set_stage_mode('[R]', 'panel')$q$, 'refused');
  perform pg_temp.step(71, 'cohost: a mode that does not exist', 'T', $q$select public.host_set_stage_mode('[R]', 'freeforall')$q$, 'refused');
  perform pg_temp.step(72, 'audience: raise_hand() to stand in line', 'A', $q$select public.raise_hand('[R]', true)$q$, 'ok');
  perform pg_temp.step(73, 'cohost: bring the line forward (advance_speaker_queue)', 'T', $q$select public.advance_speaker_queue('[R]')$q$, 'ok');
  perform pg_temp.step(74, 'CHECK the audience member holds the mic', null, $q$select (mic_user_id = '[A]')::text from public.debate_rooms where id = '[R]'$q$, 'true');
  perform pg_temp.step(75, 'cohost: switch the room to a panel', 'T', $q$select public.host_set_stage_mode('[R]', 'panel')$q$, 'ok');
  perform pg_temp.step(76, 'CHECK panel: no mic holder, and they stay a speaker', null, $q$select r.stage_mode || '/' || coalesce(r.mic_user_id::text, 'no mic') || '/' || p.stage_role from public.debate_rooms r join public.debate_participants p on p.room_id = r.id and p.user_id = '[A]' where r.id = '[R]'$q$, 'panel/no mic/speaker');
  perform pg_temp.step(77, 'owner: back to the line', 'H', $q$select public.host_set_stage_mode('[R]', 'queue')$q$, 'ok');
  perform pg_temp.step(78, 'host: speaker back to the audience (rpc)', 'H', $q$select public.host_set_stage_role('[R]', '[A]', 'audience')$q$, 'ok');
  perform pg_temp.step(79, 'host: third back to the audience (rpc)', 'H', $q$select public.host_set_stage_role('[R]', '[T]', 'audience')$q$, 'ok');
  perform pg_temp.step(80, 'host: an invite', 'H', $q$insert into public.stage_invites (id, room_id, inviter_id, invitee_id) values ('[I6]', '[R]', '[H]', '[A]')$q$, 'ok');
  perform pg_temp.step(81, 'SETUP three minutes pass (as the database)', null, $q$update public.stage_invites set created_at = now() - interval '3 minutes' where id = '[I6]' returning 'older'$q$, 'older');
  perform pg_temp.step(82, 'invitee: accept_stage_invite() after it lapsed', 'A', $q$select public.accept_stage_invite('[I6]')$q$, 'refused');
  perform pg_temp.step(83, 'invitee: old way, write 1, after it lapsed', 'A', $q$update public.stage_invites set status = 'accepted' where id = '[I6]'$q$, 'refused');
  perform pg_temp.step(84, 'invitee: old way, write 2 alone, after it lapsed', 'A', $q$update [P] set stage_role = 'speaker' where [mA]$q$, 'refused');
  perform pg_temp.step(85, 'invitee: decline it anyway', 'A', $q$update public.stage_invites set status = 'declined' where id = '[I6]'$q$, 'ok');
  perform pg_temp.step(86, 'host: lock speaker requests', 'H', $q$update public.debate_rooms set speaker_requests_locked = true where id = '[R]'$q$, 'ok');
  perform pg_temp.step(87, 'audience: raise hand by direct write while locked', 'A', $q$update [P] set hand_raised_at = now() where [mA]$q$, 'refused');
  perform pg_temp.step(88, 'audience: raise_hand() while locked', 'A', $q$select public.raise_hand('[R]', true)$q$, 'refused');
  perform pg_temp.step(89, 'host: unlock', 'H', $q$update public.debate_rooms set speaker_requests_locked = false where id = '[R]'$q$, 'ok');
  perform pg_temp.step(90, 'SETUP ban the audience member (as the database)', null, $q$insert into public.room_bans (room_id, user_id, banned_by) values ('[R]', '[A]', '[H]') returning 'banned'$q$, 'banned');
  perform pg_temp.step(91, 'banned: raise_hand()', 'A', $q$select public.raise_hand('[R]', true)$q$, 'refused');
  perform pg_temp.step(92, 'host: bring a banned person up (rpc)', 'H', $q$select public.host_set_stage_role('[R]', '[A]', 'speaker')$q$, 'refused');
  perform pg_temp.step(93, 'SETUP lift the ban', null, $q$delete from public.room_bans where room_id = '[R]' and user_id = '[A]' returning 'lifted'$q$, 'lifted');
  perform pg_temp.step(94, 'host: one more invite', 'H', $q$insert into public.stage_invites (id, room_id, inviter_id, invitee_id) values ('[I5]', '[R]', '[H]', '[A]')$q$, 'ok');
  perform pg_temp.step(95, 'SETUP end the room, step 1 (as the database)', null, $q$update public.debate_rooms set status = 'created' where id = '[R]' returning status$q$, 'created');
  perform pg_temp.step(96, 'SETUP end the room, step 2', null, $q$update public.debate_rooms set status = 'ended', ended_at = now() where id = '[R]' returning status$q$, 'ended');
  perform pg_temp.step(97, 'invitee: accept after the room ended', 'A', $q$select public.accept_stage_invite('[I5]')$q$, 'refused');
  perform pg_temp.step(98, 'invitee: old way after the room ended', 'A', $q$update [P] set stage_role = 'speaker' where [mA]$q$, 'refused');
  perform pg_temp.step(99, 'CHECK the server may still write any role', null, $q$update [P] set stage_role = 'cohost' where [mA] returning stage_role$q$, 'cohost');
  select string_agg(case when t.bad then '!! ' else '   ' end || lpad(t.i::text, 2, '0') || ' ' || t.line, E'\n' order by t.i), count(*) filter (where t.bad), count(*) into r, bad, total from t_res t;
  select r || E'\nSUMS ' || string_agg(p.proname || '=' || md5(p.prosrc), ' ' order by p.proname) into r from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('is_room_owner', 'speaker_requests_locked', 'stage_invite_stands', 'use_stage_invite', 'guard_participant_write', 'guard_stage_invite_write', 'accept_stage_invite', 'host_set_stage_role', 'raise_hand', 'host_set_stage_mode', 'host_lock_speaker_requests');
  raise exception E'TEST_RESULTS (% steps, % not as wanted)\n%', total, bad, r;
end;
$test$;
