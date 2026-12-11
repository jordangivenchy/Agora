-- ─── The audience's cam on a recording: the host's choice ────────────
-- Jordan, 2026-12-10: when posting a recording the host chooses whether
-- it shows the room cam (the amphitheater with the audience, drawn
-- beside the video by the recording's page: components/agora/roomCamPlan).
--
-- recording_cam: true (the default, so every recording there is and any
-- posted by site code that predates this stays as it is) shows it; false
-- leaves it off for everyone. Only recordings filmed with room for the
-- cam have one to show, whatever this says.
--
-- The host writes it with the rest of what the post screen saves (the
-- same update of their own room that sets recording_visibility), so
-- there is no new policy.

alter table public.debate_rooms
  add column if not exists recording_cam boolean not null default true;

-- The past discussion's page hears of it with the trim: one line added
-- to get_debate_replay in place. It must match exactly once, or this
-- migration stops. Run again, it changes nothing.
do $patch$
declare
  v_def text;
  v_count int;
begin
  select pg_get_functiondef('public.get_debate_replay(uuid)'::regprocedure) into v_def;
  if position('''recording_cam''' in v_def) > 0 then return; end if;
  v_count := (length(v_def) - length(replace(v_def, '''recording_trim_end'', r.recording_trim_end,', ''))) /
    length('''recording_trim_end'', r.recording_trim_end,');
  if v_count <> 1 then raise exception 'get_debate_replay: expected 1 match, found %', v_count; end if;
  execute replace(v_def,
    '''recording_trim_end'', r.recording_trim_end,',
    '''recording_trim_end'', r.recording_trim_end,' || E'\n    ''recording_cam'', r.recording_cam,');
end;
$patch$;
