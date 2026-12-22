-- ============================================================================
-- Migration 106 flow test: a refused check-in does not say whose BIB it is.
--
-- Self-contained. Run in the Supabase SQL editor AFTER 106 is applied. One DO
-- block that ends with RAISE EXCEPTION, so everything is rolled back. The
-- exception message is the report: every line starts with "ok" or "FAIL".
-- ============================================================================

do $test$
declare
  v_log text := '';
  v_org_a uuid; v_org_b uuid; v_ev uuid; v_r1 uuid;
  v_a_user uuid := gen_random_uuid(); v_b_user uuid := gen_random_uuid(); v_u1 uuid := gen_random_uuid();
  v_claims_a text; v_claims_b text;
  r record; v_n int;
begin
  insert into auth.users (id, email, raw_app_meta_data) values
    (v_a_user, 'org-a-106@test.local', '{}'), (v_b_user, 'org-b-106@test.local', '{}'), (v_u1, 'r1-106@test.local', '{}');
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u1, 'Runner 106', true) returning id into v_r1;
  insert into public.organizers (name, slug, contact_email, is_active) values ('TEST106 A', 'test106-a', 'a106@test.local', true) returning id into v_org_a;
  insert into public.organizers (name, slug, contact_email, is_active) values ('TEST106 B', 'test106-b', 'b106@test.local', true) returning id into v_org_b;
  insert into public.events (organizer_id, name, event_date, status) values (v_org_a, 'TEST106 Run', current_date + 5, 'published') returning id into v_ev;
  insert into public.registrations (runner_id, event_id, organizer_id, bib_number, payment_status, guest_name) values
    (null, v_ev, v_org_a, 'G106-1', 'waived', 'Datin Secret'), (v_r1, v_ev, v_org_a, 'T106-1', 'paid', null);

  v_claims_a := json_build_object('sub', v_a_user, 'role', 'authenticated', 'email', 'org-a-106@test.local',
    'app_metadata', json_build_object('organizer_id', v_org_a))::text;
  v_claims_b := json_build_object('sub', v_b_user, 'role', 'authenticated', 'email', 'org-b-106@test.local',
    'app_metadata', json_build_object('organizer_id', v_org_b))::text;

  -- ── another organizer ────────────────────────────────────────────────────
  perform set_config('request.jwt.claims', v_claims_b, true);
  set local role authenticated;
  select * into r from public.repc_check_in_with_merch(v_ev, null, 'G106-1');
  v_log := v_log || format(E'\n%s 01 guest, organizer B: %s / %s', case when not r.success and r.message like 'Not allowed%'
    and num_nonnulls(r.registration_id, r.bib_number, r.runner_name, r.shirt_size, r.merch) = 0 then 'ok  ' else 'FAIL' end, r.message, r.runner_name);
  select * into r from public.repc_check_in_with_merch(v_ev, v_r1, 'T106-1');
  v_log := v_log || format(E'\n%s 02 runner with an account, organizer B: %s / %s', case when not r.success and r.message like 'Not allowed%'
    and num_nonnulls(r.registration_id, r.bib_number, r.runner_name, r.shirt_size, r.merch) = 0 then 'ok  ' else 'FAIL' end, r.message, r.runner_name);
  reset role;

  -- ── the organizer's own account is not active ────────────────────────────
  update public.organizers set is_active = false where id = v_org_a;
  perform set_config('request.jwt.claims', v_claims_a, true);
  set local role authenticated;
  select * into r from public.repc_check_in_with_merch(v_ev, null, 'G106-1');
  v_log := v_log || format(E'\n%s 03 inactive organizer A: %s / %s', case when not r.success and r.message = 'Organizer account is not active'
    and num_nonnulls(r.registration_id, r.bib_number, r.runner_name, r.shirt_size, r.merch) = 0 then 'ok  ' else 'FAIL' end, r.message, r.runner_name);
  reset role;
  update public.organizers set is_active = true where id = v_org_a;
  select count(*) into v_n from public.registrations where event_id = v_ev and checked_in;
  v_log := v_log || format(E'\n%s 04 nobody checked in by the refusals: %s', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- ── the event's own organizer still sees who it is ───────────────────────
  perform set_config('request.jwt.claims', v_claims_a, true);
  set local role authenticated;
  select * into r from public.repc_check_in_with_merch(v_ev, null, 'G106-1');
  v_log := v_log || format(E'\n%s 05 guest, organizer A: %s / %s', case when r.success and r.runner_name = 'Datin Secret' then 'ok  ' else 'FAIL' end, r.message, r.runner_name);
  select * into r from public.repc_check_in_with_merch(v_ev, v_r1, 'T106-1');
  v_log := v_log || format(E'\n%s 06 runner with an account, organizer A: %s / %s', case when r.success and r.runner_name = 'Runner 106' then 'ok  ' else 'FAIL' end, r.message, r.runner_name);
  reset role;

  v_log := v_log || format(E'\n%s 07 grants', case when
    not has_function_privilege('authenticated', 'public.repc_check_in_core(uuid, uuid, text, text, uuid, uuid, uuid, text, text, text, uuid, jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.repc_check_in_core(uuid, uuid, text, text, uuid, uuid, uuid, text, text, text, uuid, jsonb)', 'execute')
    then 'ok  ' else 'FAIL' end);

  raise exception 'TEST REPORT 106 (all changes rolled back):%', v_log;
end
$test$;
