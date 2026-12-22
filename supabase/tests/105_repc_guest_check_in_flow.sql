-- ============================================================================
-- Migration 105 flow test: checking in invited guests who have no account.
--
-- Self-contained. Run in the Supabase SQL editor AFTER 105 is applied. One DO
-- block that ends with RAISE EXCEPTION, so everything is rolled back. The
-- exception message is the report: every line starts with "ok" or "FAIL".
-- ============================================================================

do $test$
declare
  v_log text := '';
  v_org_a uuid; v_org_b uuid; v_ev uuid; v_cat uuid;
  v_a_user uuid := gen_random_uuid(); v_b_user uuid := gen_random_uuid(); v_u1 uuid := gen_random_uuid();
  v_u2 uuid := gen_random_uuid();
  v_r1 uuid; v_r2 uuid;
  v_g1 uuid; v_g2 uuid; v_g3 uuid; v_reg1 uuid;
  v_bib1 text; v_bib2 text; v_bib3 text;
  v_hash text := encode(sha256('test105-token'::bytea), 'hex');
  v_claims_a text; v_claims_b text;
  r record; v_n int; v_s text; v_j jsonb;
begin
  insert into auth.users (id, email, raw_app_meta_data) values
    (v_a_user, 'org-a-105@test.local', '{}'), (v_b_user, 'org-b-105@test.local', '{}'), (v_u1, 'r1-105@test.local', '{}');
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed, t_shirt_size) values (v_u1, 'Runner 105', true, 'M') returning id into v_r1;
  insert into public.organizers (name, slug, contact_email, is_active) values ('TEST105 A', 'test105-a', 'a105@test.local', true) returning id into v_org_a;
  insert into public.organizers (name, slug, contact_email, is_active) values ('TEST105 B', 'test105-b', 'b105@test.local', true) returning id into v_org_b;
  insert into public.events (organizer_id, name, event_date, status) values (v_org_a, 'TEST105 Run', current_date + 5, 'published') returning id into v_ev;
  insert into public.race_categories (event_id, organizer_id, name, price, bib_prefix, bib_start, max_slots)
    values (v_ev, v_org_a, 'VIP', 0, 'G105-', 1, 50) returning id into v_cat;
  insert into public.event_shirt_inventory (event_id, organizer_id, size, initial_qty, claimed_qty) values (v_ev, v_org_a, 'M', 10, 0);
  insert into public.registrations (runner_id, event_id, organizer_id, bib_number, payment_status)
    values (v_r1, v_ev, v_org_a, 'T105-1', 'paid') returning id into v_reg1;

  v_claims_a := json_build_object('sub', v_a_user, 'role', 'authenticated', 'email', 'org-a-105@test.local',
    'app_metadata', json_build_object('organizer_id', v_org_a))::text;
  v_claims_b := json_build_object('sub', v_b_user, 'role', 'authenticated', 'email', 'org-b-105@test.local',
    'app_metadata', json_build_object('organizer_id', v_org_b))::text;

  -- ── organizer A adds guests the way the app does (066) ───────────────────
  perform set_config('request.jwt.claims', v_claims_a, true);
  set local role authenticated;
  v_j := public.organizer_add_complimentary_registrations(v_ev, v_cat, 'vip',
    '[{"name":"Datin One","email":"g1-105@test.local"},{"name":"Guest Two","email":"g2-105@test.local"},{"name":"Guest Three"}]'::jsonb);
  reset role;
  v_g1 := (v_j -> 'added' -> 0 ->> 'id')::uuid; v_bib1 := v_j -> 'added' -> 0 ->> 'bib_number';
  v_g2 := (v_j -> 'added' -> 1 ->> 'id')::uuid; v_bib2 := v_j -> 'added' -> 1 ->> 'bib_number';
  v_g3 := (v_j -> 'added' -> 2 ->> 'id')::uuid; v_bib3 := v_j -> 'added' -> 2 ->> 'bib_number';
  select count(*) into v_n from public.registrations where id in (v_g1, v_g2, v_g3) and runner_id is null and bib_number is not null;
  v_log := v_log || format(E'\n%s 00 three guests without an account, with BIBs: %s', case when v_n = 3 then 'ok  ' else 'FAIL' end, v_n);

  -- ── refusals come first, while the guest is not checked in ───────────────
  perform set_config('request.jwt.claims', v_claims_b, true);
  set local role authenticated;
  select * into r from public.repc_preview_check_in(v_ev, null, v_bib1);
  v_log := v_log || format(E'\n%s 01 organizer B preview: %s / name=%s', case when not r.success and r.runner_name is null then 'ok  ' else 'FAIL' end, r.message, r.runner_name);
  select * into r from public.repc_check_in_with_merch(v_ev, null, v_bib1);
  v_log := v_log || format(E'\n%s 02 organizer B check-in: %s', case when not r.success and r.message like 'Not allowed%' then 'ok  ' else 'FAIL' end, r.message);
  reset role;

  perform set_config('request.jwt.claims', v_claims_a, true);
  set local role authenticated;
  perform public.repc_create_scanner_token(v_ev, 'Booth', now() + interval '1 hour', v_hash);
  select * into r from public.repc_check_in_with_merch(v_ev, null, 'T105-1');
  v_log := v_log || format(E'\n%s 03 no runner id for a runner with an account: %s', case when not r.success and r.message = 'Registration not found' then 'ok  ' else 'FAIL' end, r.message);
  select * into r from public.repc_check_in_with_merch(v_ev, v_r1, v_bib1);
  v_log := v_log || format(E'\n%s 04 a runner''s id with a guest''s BIB: %s', case when not r.success and r.message = 'Registration not found' then 'ok  ' else 'FAIL' end, r.message);
  reset role;

  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  select * into r from public.repc_scanner_check_in(v_hash, null, v_bib1);
  v_log := v_log || format(E'\n%s 05 scanner link without a QR, guest: %s', case when not r.success and r.message = 'Registration not found' then 'ok  ' else 'FAIL' end, r.message);
  select * into r from public.repc_preview_check_in(v_ev, null, v_bib1, v_hash);
  v_log := v_log || format(E'\n%s 06 scanner link preview without a QR, guest: %s', case when not r.success and r.runner_name is null then 'ok  ' else 'FAIL' end, r.message);
  reset role;
  select count(*) into v_n from public.registrations where event_id = v_ev and checked_in;
  v_log := v_log || format(E'\n%s 07 nobody checked in by the refusals: %s', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- ── organizer A checks a guest in ────────────────────────────────────────
  perform set_config('request.jwt.claims', v_claims_a, true);
  set local role authenticated;
  select * into r from public.repc_preview_check_in(v_ev, null, v_bib1);
  v_log := v_log || format(E'\n%s 08 preview: %s / %s / merch=%s', case when r.success and r.runner_name = 'Datin One' and not r.already_checked_in and r.pending_merch = 0 then 'ok  ' else 'FAIL' end,
    r.message, r.runner_name, r.pending_merch);
  select * into r from public.repc_check_in_with_merch(v_ev, null, v_bib1);
  v_log := v_log || format(E'\n%s 09 check-in: %s / %s', case when r.success and not r.already_checked_in and r.runner_name = 'Datin One' and r.registration_id = v_g1 then 'ok  ' else 'FAIL' end, r.message, r.runner_name);
  select * into r from public.repc_check_in_with_merch(v_ev, null, v_bib1);
  v_log := v_log || format(E'\n%s 10 again: %s already=%s', case when r.success and r.already_checked_in then 'ok  ' else 'FAIL' end, r.message, r.already_checked_in);
  select * into r from public.repc_preview_check_in(v_ev, null, v_bib1);
  v_log := v_log || format(E'\n%s 11 preview after: already=%s method=%s', case when r.already_checked_in and r.collection_method = 'self' then 'ok  ' else 'FAIL' end, r.already_checked_in, r.collection_method);
  reset role;

  select format('%s/%s/%s/%s', runner_name, runner_id is null, bib_number = v_bib1, staff_email) into v_s from public.repc_collections where registration_id = v_g1;
  v_log := v_log || format(E'\n%s 12 collection row: %s', case when v_s = 'Datin One/t/t/org-a-105@test.local' then 'ok  ' else 'FAIL' end, v_s);
  select count(*) into v_n from public.audit_log where action = 'runner_check_in' and target_id = v_g1 and metadata ->> 'bib_number' = v_bib1;
  v_log := v_log || format(E'\n%s 13 one audit row, on the registration: %s', case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);
  select claimed_qty into v_n from public.event_shirt_inventory where event_id = v_ev and size = 'M';
  v_log := v_log || format(E'\n%s 14 no shirt size on file, so no shirt counted: %s', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- ── representative collects for a guest ──────────────────────────────────
  insert into storage.objects (bucket_id, name) values
    ('repc-proxy-proofs', v_ev || '/' || v_g2 || '/1765612345678-face.enc'),
    ('repc-proxy-proofs', v_ev || '/' || v_g2 || '/1765612345678-ic.enc') on conflict do nothing;
  perform set_config('request.jwt.claims', v_claims_a, true);
  set local role authenticated;
  select * into r from public.repc_check_in_with_merch(v_ev, null, v_bib2, false, null, null, 'proxy_qr_proof', null,
    jsonb_build_object('name', 'Mei Rep', 'phone', '0123456789',
      'photo_path', v_ev || '/' || v_g2 || '/1765612345678-face.enc', 'ic_photo_path', v_ev || '/' || v_g2 || '/1765612345678-ic.enc'));
  v_log := v_log || format(E'\n%s 15 representative for a guest: %s', case when r.success and r.runner_name = 'Guest Two' then 'ok  ' else 'FAIL' end, r.message);

  -- ── runners with an account work as before ───────────────────────────────
  select * into r from public.repc_check_in_with_merch(v_ev, v_r1, 'T105-1');
  v_log := v_log || format(E'\n%s 16 runner with an account: %s / %s / left=%s / merch=%s', case when r.success and r.runner_name = 'Runner 105' and r.remaining_qty = 9 and r.merch = '[]'::jsonb then 'ok  ' else 'FAIL' end,
    r.message, r.runner_name, r.remaining_qty, r.merch);
  reset role;

  -- ── a guest who signs up later keeps the check-in ────────────────────────
  insert into auth.users (id, email, raw_app_meta_data, email_confirmed_at) values (v_u2, 'g1-105@test.local', '{}', now());
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u2, 'Datin One Tan', true) returning id into v_r2;
  perform set_config('request.jwt.claims', v_claims_a, true);
  set local role authenticated;
  select * into r from public.repc_preview_check_in(v_ev, v_r2, v_bib1);
  v_log := v_log || format(E'\n%s 17 claimed entry: %s already=%s', case when r.success and r.already_checked_in and r.runner_name = 'Datin One Tan' then 'ok  ' else 'FAIL' end, r.runner_name, r.already_checked_in);
  select * into r from public.repc_preview_check_in(v_ev, null, v_bib1);
  v_log := v_log || format(E'\n%s 18 no longer a guest entry: %s', case when not r.success then 'ok  ' else 'FAIL' end, r.message);
  reset role;

  -- ── grants unchanged ─────────────────────────────────────────────────────
  v_log := v_log || format(E'\n%s 19 grants', case when
    not has_function_privilege('authenticated', 'public.repc_check_in_core(uuid, uuid, text, text, uuid, uuid, uuid, text, text, text, uuid, jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.repc_check_in_with_merch(uuid, uuid, text, boolean, text, text, text, uuid, jsonb)', 'execute')
    and has_function_privilege('authenticated', 'public.repc_check_in_with_merch(uuid, uuid, text, boolean, text, text, text, uuid, jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.repc_preview_check_in(uuid, uuid, text, text)', 'execute')
    and has_function_privilege('service_role', 'public.repc_preview_check_in(uuid, uuid, text, text)', 'execute') then 'ok  ' else 'FAIL' end);

  raise exception 'TEST REPORT 105 (all changes rolled back):%', v_log;
end
$test$;
