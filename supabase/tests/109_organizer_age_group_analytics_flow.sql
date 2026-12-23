-- ============================================================================
-- Migration 109 flow test: privacy-preserving age-group analytics RPC.
--
-- Self-contained. Run in the Supabase SQL editor AFTER 109 is applied. One DO
-- block that ends with RAISE EXCEPTION, so everything is rolled back. The
-- exception message is the report: every line starts with "ok" or "FAIL".
-- ============================================================================

do $test$
declare
  v_log text := '';
  v_org_a uuid; v_org_b uuid;
  v_ev_a uuid; v_ev_b uuid;
  v_a_user uuid := gen_random_uuid();
  v_b_user uuid := gen_random_uuid();
  v_runner_user uuid := gen_random_uuid();
  v_u1 uuid := gen_random_uuid();
  v_u2 uuid := gen_random_uuid();
  v_u3 uuid := gen_random_uuid();
  v_u4 uuid := gen_random_uuid();
  v_u5 uuid := gen_random_uuid();
  v_u6 uuid := gen_random_uuid();
  v_ub uuid := gen_random_uuid();
  v_r1 uuid; v_r2 uuid; v_r3 uuid; v_r4 uuid; v_r5 uuid; v_r6 uuid; v_rb uuid;
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_claims_a text; v_claims_b text; v_claims_runner text;
  v_res jsonb;
  v_count int;
begin
  insert into auth.users (id, email, raw_app_meta_data) values
    (v_a_user, 'org-a-109@test.local', '{}'),
    (v_b_user, 'org-b-109@test.local', '{}'),
    (v_runner_user, 'runner-109@test.local', '{}'),
    (v_u1, 'r1-109@test.local', '{}'),
    (v_u2, 'r2-109@test.local', '{}'),
    (v_u3, 'r3-109@test.local', '{}'),
    (v_u4, 'r4-109@test.local', '{}'),
    (v_u5, 'r5-109@test.local', '{}'),
    (v_u6, 'r6-109@test.local', '{}'),
    (v_ub, 'rb-109@test.local', '{}');

  insert into public.runner_profiles (user_id, full_name, dob, pdpa_agreed) values
    (v_u1, 'Age 18', (v_today - interval '18 years')::date, true) returning id into v_r1;
  insert into public.runner_profiles (user_id, full_name, dob, pdpa_agreed) values
    (v_u2, 'Age 25', (v_today - interval '25 years')::date, true) returning id into v_r2;
  insert into public.runner_profiles (user_id, full_name, dob, pdpa_agreed) values
    (v_u3, 'Age 35', (v_today - interval '35 years')::date, true) returning id into v_r3;
  insert into public.runner_profiles (user_id, full_name, dob, pdpa_agreed) values
    (v_u4, 'Age 45', (v_today - interval '45 years')::date, true) returning id into v_r4;
  insert into public.runner_profiles (user_id, full_name, dob, pdpa_agreed) values
    (v_u5, 'Age 60', (v_today - interval '60 years')::date, true) returning id into v_r5;
  insert into public.runner_profiles (user_id, full_name, dob, pdpa_agreed) values
    (v_u6, 'No DOB', null, true) returning id into v_r6;
  insert into public.runner_profiles (user_id, full_name, dob, pdpa_agreed) values
    (v_ub, 'Org B Runner', (v_today - interval '22 years')::date, true) returning id into v_rb;

  insert into public.organizers (name, slug, contact_email, is_active) values
    ('TEST109 A', 'test109-a', 'a109@test.local', true) returning id into v_org_a;
  insert into public.organizers (name, slug, contact_email, is_active) values
    ('TEST109 B', 'test109-b', 'b109@test.local', true) returning id into v_org_b;

  insert into public.events (organizer_id, name, event_date, status) values
    (v_org_a, 'TEST109 Run A', v_today + 10, 'published') returning id into v_ev_a;
  insert into public.events (organizer_id, name, event_date, status) values
    (v_org_b, 'TEST109 Run B', v_today + 10, 'published') returning id into v_ev_b;

  insert into public.registrations (runner_id, event_id, organizer_id, bib_number, payment_status, guest_name) values
    (v_r1, v_ev_a, v_org_a, 'A109-1', 'paid', null),
    (v_r2, v_ev_a, v_org_a, 'A109-2', 'paid', null),
    (v_r3, v_ev_a, v_org_a, 'A109-3', 'paid', null),
    (v_r4, v_ev_a, v_org_a, 'A109-4', 'paid', null),
    (v_r5, v_ev_a, v_org_a, 'A109-5', 'paid', null),
    (v_r6, v_ev_a, v_org_a, 'A109-6', 'paid', null),
    (null, v_ev_a, v_org_a, 'A109-G', 'waived', 'Guest 109'),
    (v_rb, v_ev_b, v_org_b, 'B109-1', 'paid', null);

  v_claims_a := json_build_object('sub', v_a_user, 'role', 'authenticated', 'email', 'org-a-109@test.local',
    'app_metadata', json_build_object('organizer_id', v_org_a))::text;
  v_claims_b := json_build_object('sub', v_b_user, 'role', 'authenticated', 'email', 'org-b-109@test.local',
    'app_metadata', json_build_object('organizer_id', v_org_b))::text;
  v_claims_runner := json_build_object('sub', v_runner_user, 'role', 'authenticated', 'email', 'runner-109@test.local',
    'app_metadata', '{}'::json)::text;

  -- ── Organizer A sees only A's aggregated buckets ─────────────────────────
  perform set_config('request.jwt.claims', v_claims_a, true);
  set local role authenticated;
  select coalesce(jsonb_object_agg(age_group, runner_count), '{}'::jsonb)
    into v_res
    from public.get_organizer_age_group_counts();
  v_log := v_log || format(E'\n%s 01 organizer A buckets: %s',
    case when v_res = '{"<20":1,"20-29":1,"30-39":1,"40-49":1,"50+":1,"Unknown":2}'::jsonb
         then 'ok  ' else 'FAIL' end, v_res);
  reset role;

  -- ── Organizer B sees only B's single runner in 20-29 ─────────────────────
  perform set_config('request.jwt.claims', v_claims_b, true);
  set local role authenticated;
  select coalesce(jsonb_object_agg(age_group, runner_count), '{}'::jsonb)
    into v_res
    from public.get_organizer_age_group_counts();
  v_log := v_log || format(E'\n%s 02 organizer B isolated: %s',
    case when v_res = '{"20-29":1}'::jsonb then 'ok  ' else 'FAIL' end, v_res);
  reset role;

  -- ── Non-organizer authenticated user gets 0 rows ─────────────────────────
  perform set_config('request.jwt.claims', v_claims_runner, true);
  set local role authenticated;
  select count(*) into v_count from public.get_organizer_age_group_counts();
  v_log := v_log || format(E'\n%s 03 non-organizer sees 0 rows: %s',
    case when v_count = 0 then 'ok  ' else 'FAIL' end, v_count);
  reset role;

  -- ── Grants: anon denied, authenticated allowed ───────────────────────────
  v_log := v_log || format(E'\n%s 04 grants', case when
    has_function_privilege('authenticated', 'public.get_organizer_age_group_counts()', 'execute')
    and not has_function_privilege('anon', 'public.get_organizer_age_group_counts()', 'execute')
    then 'ok  ' else 'FAIL' end);

  raise exception 'TEST REPORT 109 (all changes rolled back):%', v_log;
end
$test$;
