-- ============================================================================
-- Migration 099 flow test: part-timer scanner links, consent-code proxy in the
-- RPC, representative (QR-forwarded) proof, proof viewer, 30-day purge.
--
-- Self-contained (own users, organizers, events, registrations). Run in the
-- Supabase SQL editor (or execute_sql with write access) AFTER 099 is applied.
-- One DO block that ends with RAISE EXCEPTION, so everything is rolled back.
-- The exception message is the report: every line starts with "ok" or "FAIL".
-- The purge check calls repc_purge_expired_proofs(), which also scrubs real
-- proof rows of events more than 30 days past (rolled back with the rest).
-- ============================================================================

do $test$
declare
  v_log text := '';
  v_org_a uuid; v_org_b uuid;
  v_org_a_user uuid := gen_random_uuid();
  v_org_b_user uuid := gen_random_uuid();
  v_u1 uuid := gen_random_uuid(); v_u2 uuid := gen_random_uuid(); v_u3 uuid := gen_random_uuid();
  v_u4 uuid := gen_random_uuid(); v_u5 uuid := gen_random_uuid();
  v_r1 uuid; v_r2 uuid; v_r3 uuid; v_r4 uuid; v_r5 uuid;
  v_ev_a uuid; v_ev_a2 uuid; v_ev_b uuid; v_ev_draft uuid;
  v_reg1 uuid; v_reg2 uuid; v_reg3 uuid; v_reg4 uuid; v_reg_b uuid; v_reg5 uuid;
  v_hash text := encode(sha256('test099-token-one'::bytea), 'hex');
  v_hash2 text;
  v_tok uuid; v_tok_expired uuid;
  v_rep jsonb;
  v_coll uuid; v_coll2 uuid;
  v_order uuid;
  r record;
  v_n int; v_s text; v_ok boolean; v_j jsonb;
begin
  -- ── setup (session owner) ────────────────────────────────────────────────
  insert into auth.users (id, email, raw_app_meta_data) values
    (v_org_a_user, 'org-a-099@test.local', '{}'), (v_org_b_user, 'org-b-099@test.local', '{}'),
    (v_u1, 'r1-099@test.local', '{}'), (v_u2, 'r2-099@test.local', '{}'), (v_u3, 'r3-099@test.local', '{}'),
    (v_u4, 'r4-099@test.local', '{}'), (v_u5, 'r5-099@test.local', '{}');
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed, t_shirt_size) values (v_u1, 'Runner One', true, 'M') returning id into v_r1;
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed, t_shirt_size) values (v_u2, 'Runner Two', true, 'M') returning id into v_r2;
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed, t_shirt_size) values (v_u3, 'Runner Three', true, 'L') returning id into v_r3;
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u4, 'Runner Four', true) returning id into v_r4;
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u5, 'Runner Five', true) returning id into v_r5;

  insert into public.organizers (name, slug, contact_email, is_active)
    values ('TEST099 Org A', 'test099-a', 'a099@test.local', true) returning id into v_org_a;
  insert into public.organizers (name, slug, contact_email, is_active)
    values ('TEST099 Org B', 'test099-b', 'b099@test.local', true) returning id into v_org_b;

  insert into public.events (organizer_id, name, event_date, status) values (v_org_a, 'TEST099 A', current_date + 10, 'published') returning id into v_ev_a;
  insert into public.events (organizer_id, name, event_date, status) values (v_org_a, 'TEST099 A2', current_date + 40, 'closed') returning id into v_ev_a2;
  insert into public.events (organizer_id, name, event_date, status) values (v_org_b, 'TEST099 B', current_date + 10, 'published') returning id into v_ev_b;
  insert into public.events (organizer_id, name, event_date, status) values (v_org_a, 'TEST099 Draft', current_date + 10, 'draft') returning id into v_ev_draft;

  insert into public.event_shirt_inventory (event_id, organizer_id, size, initial_qty, claimed_qty) values (v_ev_a, v_org_a, 'M', 10, 0), (v_ev_a, v_org_a, 'L', 1, 0);

  insert into public.registrations (runner_id, event_id, organizer_id, bib_number, payment_status) values (v_r1, v_ev_a, v_org_a, 'T99-1', 'paid') returning id into v_reg1;
  insert into public.registrations (runner_id, event_id, organizer_id, bib_number, payment_status) values (v_r2, v_ev_a, v_org_a, 'T99-2', 'paid') returning id into v_reg2;
  insert into public.registrations (runner_id, event_id, organizer_id, bib_number, payment_status) values (v_r3, v_ev_a, v_org_a, 'T99-3', 'paid') returning id into v_reg3;
  insert into public.registrations (runner_id, event_id, organizer_id, bib_number, payment_status) values (v_r4, v_ev_a, v_org_a, 'T99-4', 'paid') returning id into v_reg4;
  insert into public.registrations (runner_id, event_id, organizer_id, bib_number, payment_status) values (v_r4, v_ev_b, v_org_b, 'T99-B4', 'paid') returning id into v_reg_b;
  insert into public.registrations (runner_id, event_id, organizer_id, bib_number, payment_status) values (v_r5, v_ev_a2, v_org_a, 'T99-5', 'paid') returning id into v_reg5;

  insert into public.merch_orders (runner_id, organizer_id, event_id, total_amount, status, fulfillment_method)
    values (v_r1, v_org_a, v_ev_a, 20, 'ready', 'pickup') returning id into v_order;

  select count(*) into v_n from public.repc_collections where collection_method = 'proxy';
  v_log := v_log || format(E'\n%s 00 no legacy ''proxy'' rows left: %s', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- ── organizer A: create links ────────────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_org_a_user, 'role', 'authenticated', 'email', 'org-a-099@test.local',
    'app_metadata', json_build_object('organizer_id', v_org_a))::text, true);
  set local role authenticated;

  select * into r from public.repc_create_scanner_token(v_ev_a, '  Booth 1  ', now() + interval '24 hours', v_hash);
  v_tok := r.id;
  v_log := v_log || format(E'\n%s 01 create link: label=%s', case when r.label = 'Booth 1' then 'ok  ' else 'FAIL' end, r.label);

  begin perform public.repc_create_scanner_token(v_ev_a, 'Too long', now() + interval '8 days', encode(sha256('x2'::bytea), 'hex'));
    v_log := v_log || E'\nFAIL 02 8-day link accepted';
  exception when others then v_log := v_log || format(E'\n%s 02 8-day link rejected: %s', case when sqlerrm like '%at most 7 days%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  begin perform public.repc_create_scanner_token(v_ev_a, 'Past', now() - interval '1 hour', encode(sha256('x3'::bytea), 'hex'));
    v_log := v_log || E'\nFAIL 03 past expiry accepted';
  exception when others then v_log := v_log || format(E'\n%s 03 past expiry rejected: %s', case when sqlerrm like '%future%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  begin perform public.repc_create_scanner_token(v_ev_draft, 'Draft', now() + interval '1 hour', encode(sha256('x4'::bytea), 'hex'));
    v_log := v_log || E'\nFAIL 04 draft event accepted';
  exception when others then v_log := v_log || format(E'\n%s 04 draft event rejected: %s', case when sqlerrm like 'Publish the event%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  select count(*) into v_n from public.repc_scanner_tokens where event_id = v_ev_a;
  v_log := v_log || format(E'\n%s 05 organizer A lists own links: %s  [expect 1]', case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);
  begin
    select token_hash into v_s from public.repc_scanner_tokens limit 1;
    v_log := v_log || E'\nFAIL 06 token_hash readable by organizer';
  exception when insufficient_privilege then v_log := v_log || E'\nok   06 token_hash not readable by organizer';
  end;

  -- 20 active links per event
  for v_n in 2..20 loop
    perform public.repc_create_scanner_token(v_ev_a, 'Bulk ' || v_n, now() + interval '1 hour', encode(sha256(('bulk' || v_n)::bytea), 'hex'));
  end loop;
  begin perform public.repc_create_scanner_token(v_ev_a, 'Bulk 21', now() + interval '1 hour', encode(sha256('bulk21'::bytea), 'hex'));
    v_log := v_log || E'\nFAIL 07 21st active link accepted';
  exception when others then v_log := v_log || format(E'\n%s 07 21st active link rejected: %s', case when sqlerrm like '%20 active%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  reset role;
  delete from public.repc_scanner_tokens where label like 'Bulk %';

  -- organizer B
  perform set_config('request.jwt.claims', json_build_object('sub', v_org_b_user, 'role', 'authenticated',
    'app_metadata', json_build_object('organizer_id', v_org_b))::text, true);
  set local role authenticated;
  begin perform public.repc_create_scanner_token(v_ev_a, 'Sneaky', now() + interval '1 hour', encode(sha256('x5'::bytea), 'hex'));
    v_log := v_log || E'\nFAIL 08 organizer B created a link on A''s event';
  exception when others then v_log := v_log || format(E'\n%s 08 organizer B link on A''s event rejected: %s', case when sqlerrm = 'Event not found' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  select count(*) into v_n from public.repc_scanner_tokens;
  v_log := v_log || format(E'\n%s 09 organizer B sees %s links  [expect 0]', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  v_ok := public.repc_revoke_scanner_token(v_tok);
  v_log := v_log || format(E'\n%s 10 organizer B revoke A''s link: %s  [expect f]', case when not v_ok then 'ok  ' else 'FAIL' end, v_ok);
  -- Check ACL via has_function_privilege: supabase/postgres 17.6.1.104 SIGSEGVs
  -- when a superuser session hits 42501 on function EXECUTE after SET LOCAL ROLE.
  if has_function_privilege(current_user, 'public.repc_scanner_session(text)', 'execute') then
    v_log := v_log || E'\nFAIL 11 authenticated called repc_scanner_session';
  else
    v_log := v_log || E'\nok   11 authenticated cannot call scanner RPCs';
  end if;
  reset role;

  -- ── part-timer via the scanner routes (service role) ─────────────────────
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;

  select * into r from public.repc_scanner_session(v_hash);
  v_log := v_log || format(E'\n%s 12 session: %s/%s/%s', case when r.status = 'valid' and r.event_name = 'TEST099 A' and r.label = 'Booth 1'
      and r.shirt_stock = '[{"size": "M", "remaining": 10}, {"size": "L", "remaining": 1}]'::jsonb then 'ok  ' else 'FAIL' end,
    r.status, r.event_name, r.shirt_stock);
  select status into v_s from public.repc_scanner_session(encode(sha256('nope'::bytea), 'hex'));
  v_log := v_log || format(E'\n%s 13 unknown link: %s', case when v_s = 'invalid' then 'ok  ' else 'FAIL' end, v_s);

  select * into r from public.repc_preview_check_in(v_ev_a, v_r1, 'T99-1', v_hash);
  v_log := v_log || format(E'\n%s 14 preview: %s/%s/%s/merch=%s', case when r.success and not r.already_checked_in and r.runner_name = 'Runner One' and r.pending_merch = 1 then 'ok  ' else 'FAIL' end,
    r.message, r.runner_name, r.shirt_size, r.pending_merch);
  select * into r from public.repc_preview_check_in(v_ev_b, v_r4, 'T99-B4', v_hash);
  v_log := v_log || format(E'\n%s 15 preview other event: %s', case when not r.success and r.message = 'QR code belongs to a different event' then 'ok  ' else 'FAIL' end, r.message);

  select * into r from public.repc_scanner_check_in(v_hash, v_r1, 'T99-1', 'self', null, null, null, '  Siti  ');
  v_log := v_log || format(E'\n%s 16 scanner self check-in: %s remaining=%s merch=%s', case when r.success and not r.already_checked_in and r.remaining_qty = 9
      and r.merch -> 0 ->> 'collected' = 'true' then 'ok  ' else 'FAIL' end, r.message, r.remaining_qty, r.merch);
  select * into r from public.repc_scanner_check_in(v_hash, v_r1, 'T99-1');
  v_log := v_log || format(E'\n%s 17 scan again: %s already=%s', case when r.success and r.already_checked_in then 'ok  ' else 'FAIL' end, r.message, r.already_checked_in);
  select * into r from public.repc_scanner_check_in(v_hash, v_r4, 'T99-B4');
  v_log := v_log || format(E'\n%s 18 other event''s runner via link: %s', case when not r.success and r.message = 'Registration not found' then 'ok  ' else 'FAIL' end, r.message);
  reset role;

  select format('%s/%s/%s/%s/%s', rc.collection_method, rc.staff_label, rc.scanner_token_id = v_tok, rc.collected_by_user_id is null, rc.is_proxy)
    into v_s from public.repc_collections rc where rc.registration_id = v_reg1;
  v_log := v_log || format(E'\n%s 19 collection: %s', case when v_s = 'self/Scanner link: Booth 1 · Siti/t/t/f' then 'ok  ' else 'FAIL' end, v_s);
  select scan_count into v_n from public.repc_scanner_tokens where id = v_tok;
  v_log := v_log || format(E'\n%s 20 scan_count %s  [expect 3]', case when v_n = 3 then 'ok  ' else 'FAIL' end, v_n);
  select count(*) into v_n from public.audit_log where action = 'runner_check_in' and target_id = v_r1 and metadata ->> 'scanner_token_id' = v_tok::text;
  select v_n + count(*) into v_n from public.audit_log where action = 'merch.collected_at_repc' and target_id = v_r1 and metadata ->> 'scanner_token_id' = v_tok::text;
  v_log := v_log || format(E'\n%s 21 audit rows (check-in + merch) tagged with the link: %s  [expect 2]', case when v_n = 2 then 'ok  ' else 'FAIL' end, v_n);

  -- ── representative proof (scanner link) ──────────────────────────────────
  insert into storage.objects (bucket_id, name) values
    ('repc-proxy-proofs', v_ev_a || '/' || v_reg2 || '/1765612345678-face.enc'),
    ('repc-proxy-proofs', v_ev_a || '/' || v_reg2 || '/1765612345678-ic.enc'),
    ('repc-proxy-proofs', v_ev_a2 || '/' || v_reg5 || '/1765612345679-face.enc'),
    ('repc-proxy-proofs', v_ev_a2 || '/' || v_reg5 || '/1765612345679-ic.enc')
  on conflict do nothing;

  v_rep := jsonb_build_object('name', 'Ahmad Rep', 'phone', '013-777 8888',
    'photo_path', v_ev_a || '/' || v_reg2 || '/1765612345678-face.enc',
    'ic_photo_path', v_ev_a || '/' || v_reg2 || '/1765612345678-ic.enc',
    'ic_encrypted', '{"ver":2,"iv":"x","ct":"y","tag":"z"}');
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  select * into r from public.repc_scanner_check_in(v_hash, v_r2, 'T99-2', 'proxy_qr_proof', null, null, v_rep - 'ic_photo_path');
  v_log := v_log || format(E'\n%s 22 missing IC photo: %s', case when not r.success and r.message like 'Take the representative%' then 'ok  ' else 'FAIL' end, r.message);
  select * into r from public.repc_scanner_check_in(v_hash, v_r2, 'T99-2', 'proxy_qr_proof', null, null, v_rep || '{"phone": "12ab"}');
  v_log := v_log || format(E'\n%s 23 bad phone: %s', case when not r.success and r.message like '%phone%' then 'ok  ' else 'FAIL' end, r.message);
  select * into r from public.repc_scanner_check_in(v_hash, v_r2, 'T99-2', 'proxy_qr_proof', null, null,
    v_rep || jsonb_build_object('photo_path', v_ev_a || '/' || v_reg3 || '/1765612345678-face.enc'));
  v_log := v_log || format(E'\n%s 24 photo of another registration: %s', case when not r.success and r.message like 'Take the representative%' then 'ok  ' else 'FAIL' end, r.message);
  select * into r from public.repc_scanner_check_in(v_hash, v_r2, 'T99-2', 'proxy_qr_proof', null, null, v_rep || '{"name": " A "}');
  v_log := v_log || format(E'\n%s 25 one-letter name: %s', case when not r.success and r.message like '%full name%' then 'ok  ' else 'FAIL' end, r.message);
  select * into r from public.repc_scanner_check_in(v_hash, v_r2, 'T99-2', 'proxy_qr_proof', null, null, v_rep, 'Siti');
  v_log := v_log || format(E'\n%s 26 representative check-in: %s', case when r.success and not r.already_checked_in then 'ok  ' else 'FAIL' end, r.message);
  reset role;

  select id, format('%s/%s/%s/%s/%s/%s', collection_method, representative_name, representative_phone,
                    representative_ic_encrypted is not null, proof_captured_at is not null, notes)
    into v_coll, v_s from public.repc_collections where registration_id = v_reg2;
  v_log := v_log || format(E'\n%s 27 row: %s', case when v_s = 'proxy_qr_proof/Ahmad Rep/0137778888/t/t/Representative collection by Ahmad Rep' then 'ok  ' else 'FAIL' end, v_s);
  select a.new_data into v_j from public.audit_log a where a.action = 'INSERT repc_collections' and a.target_id = v_coll;
  v_log := v_log || format(E'\n%s 28 audit snapshot redacts proof fields: phone=%s ic=%s photo=%s name kept=%s',
    case when v_j is not null and not (v_j ? 'representative_phone') and not (v_j ? 'representative_ic_encrypted')
         and not (v_j ? 'representative_photo_path') and v_j ->> 'representative_name' = 'Ahmad Rep' then 'ok  ' else 'FAIL' end,
    v_j ? 'representative_phone', v_j ? 'representative_ic_encrypted', v_j ? 'representative_photo_path', v_j ->> 'representative_name');

  -- direct writes still blocked by the check constraint
  begin
    update public.repc_collections set representative_photo_path = null where id = v_coll;
    v_log := v_log || E'\nFAIL 29 proof row without photo accepted';
  exception when check_violation then v_log := v_log || E'\nok   29 proof row without photo rejected by constraint';
  end;

  -- ── organizer A session: consent-code proxy + reads ──────────────────────
  insert into public.repc_consent_codes (registration_id, organizer_id, code, expires_at)
    values (v_reg3, v_org_a, 'T99CODE', now() + interval '1 day');
  perform set_config('request.jwt.claims', json_build_object('sub', v_org_a_user, 'role', 'authenticated', 'email', 'org-a-099@test.local',
    'app_metadata', json_build_object('organizer_id', v_org_a))::text, true);
  set local role authenticated;

  select * into r from public.repc_check_in_with_merch(v_ev_a, v_r3, 'T99-3', true, 't99code', null);
  v_log := v_log || format(E'\n%s 30 proxy without collector: %s', case when not r.success and r.message like 'Scan the collector%' then 'ok  ' else 'FAIL' end, r.message);
  select * into r from public.repc_check_in_with_merch(v_ev_a, v_r3, 'T99-3', true, 't99code', null, null, v_reg_b);
  v_log := v_log || format(E'\n%s 31 collector from another event: %s', case when not r.success and r.message like 'Collector must be%' then 'ok  ' else 'FAIL' end, r.message);
  select * into r from public.repc_check_in_with_merch(v_ev_a, v_r3, 'T99-3', true, 't99code', null, null, v_reg3);
  v_log := v_log || format(E'\n%s 32 collector is the runner: %s', case when not r.success and r.message like 'Use normal QR%' then 'ok  ' else 'FAIL' end, r.message);
  select * into r from public.repc_check_in_with_merch(v_ev_a, v_r3, 'T99-3', true, 'WRONG', null, null, v_reg4);
  v_log := v_log || format(E'\n%s 33 wrong code: %s', case when not r.success and r.message = 'Invalid or expired consent code' then 'ok  ' else 'FAIL' end, r.message);
  select * into r from public.repc_check_in_with_merch(v_ev_a, v_r3, 'T99-3', true, ' t99code ', null, null, v_reg4);
  v_log := v_log || format(E'\n%s 34 consent proxy: %s remaining=%s', case when r.success and r.remaining_qty = 0 then 'ok  ' else 'FAIL' end, r.message, r.remaining_qty);

  select format('%s/%s/%s/%s', collection_method, collector_bib_number, collector_name, staff_email) into v_s
    from public.repc_collections where registration_id = v_reg3;
  v_log := v_log || format(E'\n%s 35 organizer reads collector fields: %s', case when v_s = 'proxy_consent/T99-4/Runner Four/org-a-099@test.local' then 'ok  ' else 'FAIL' end, v_s);
  begin
    select representative_ic_encrypted into v_s from public.repc_collections where id = v_coll;
    v_log := v_log || E'\nFAIL 36 encrypted IC readable by organizer';
  exception when insufficient_privilege then v_log := v_log || E'\nok   36 encrypted IC not readable by organizer';
  end;
  select count(*) into v_n from public.repc_collections where event_id = v_ev_a;
  v_log := v_log || format(E'\n%s 37 organizer A sees %s collections  [expect 3]', case when v_n = 3 then 'ok  ' else 'FAIL' end, v_n);

  -- representative check-in through the organizer session (event A2, not purged later)
  select * into r from public.repc_check_in_with_merch(v_ev_a2, v_r5, 'T99-5', false, null, null, 'proxy_qr_proof', null,
    jsonb_build_object('name', 'Mei Rep', 'phone', '+60123456789',
      'photo_path', v_ev_a2 || '/' || v_reg5 || '/1765612345679-face.enc',
      'ic_photo_path', v_ev_a2 || '/' || v_reg5 || '/1765612345679-ic.enc'));
  v_log := v_log || format(E'\n%s 38 organizer representative check-in (no IC number): %s', case when r.success then 'ok  ' else 'FAIL' end, r.message);
  select id into v_coll2 from public.repc_collections where registration_id = v_reg5;

  select path into v_s from public.repc_proof_path(v_coll, 'face');
  v_log := v_log || format(E'\n%s 39 proof path: %s', case when v_s = v_ev_a || '/' || v_reg2 || '/1765612345678-face.enc' then 'ok  ' else 'FAIL' end, v_s);
  begin perform public.repc_proof_path(v_coll, 'selfie');
    v_log := v_log || E'\nFAIL 40 unknown proof kind accepted';
  exception when others then v_log := v_log || E'\nok   40 unknown proof kind rejected';
  end;

  select * into r from public.repc_check_in_registration(v_ev_a, v_r4, 'T99-4', true, 'ANY');
  v_log := v_log || format(E'\n%s 41 legacy wrapper proxy needs collector: %s', case when not r.success and r.message like 'Scan the collector%' then 'ok  ' else 'FAIL' end, r.message);
  reset role;

  select count(*) into v_n from public.audit_log where action = 'repc_proof_viewed' and target_id = v_coll;
  v_log := v_log || format(E'\n%s 42 proof view audited: %s', case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);
  select format('%s/%s', used_by_registration_id = v_reg4, used_at is not null) into v_s from public.repc_consent_codes where registration_id = v_reg3;
  v_log := v_log || format(E'\n%s 43 consent code used by collector: %s', case when v_s = 't/t' then 'ok  ' else 'FAIL' end, v_s);

  -- organizer B: no access to A's proofs or check-ins
  perform set_config('request.jwt.claims', json_build_object('sub', v_org_b_user, 'role', 'authenticated',
    'app_metadata', json_build_object('organizer_id', v_org_b))::text, true);
  set local role authenticated;
  select count(*) into v_n from public.repc_proof_path(v_coll, 'face');
  v_log := v_log || format(E'\n%s 44 organizer B proof path rows: %s  [expect 0]', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  select count(*) into v_n from public.repc_collections where event_id = v_ev_a;
  v_log := v_log || format(E'\n%s 45 organizer B sees A''s collections: %s  [expect 0]', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  select * into r from public.repc_check_in_with_merch(v_ev_a, v_r4, 'T99-4');
  v_log := v_log || format(E'\n%s 46 organizer B checks in A''s runner: %s', case when not r.success and r.message = 'Not allowed to check in this registration' then 'ok  ' else 'FAIL' end, r.message);
  begin perform public.repc_preview_check_in(v_ev_a, v_r4, 'T99-4', v_hash);
    v_log := v_log || E'\nFAIL 47 token preview as authenticated accepted';
  exception when others then v_log := v_log || E'\nok   47 token preview as authenticated rejected';
  end;
  reset role;

  -- ── revoke / expire / inactive ───────────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('organizer_id', v_org_a))::text, true);
  set local role authenticated;
  v_ok := public.repc_revoke_scanner_token(v_tok);
  v_ok := v_ok and public.repc_revoke_scanner_token(v_tok);
  v_log := v_log || format(E'\n%s 48 revoke (twice): %s', case when v_ok then 'ok  ' else 'FAIL' end, v_ok);
  v_hash2 := encode(sha256('test099-token-two'::bytea), 'hex');
  select id into v_tok_expired from public.repc_create_scanner_token(v_ev_a, 'Morning', now() + interval '4 hours', v_hash2);
  reset role;

  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  begin perform public.repc_scanner_check_in(v_hash, v_r4, 'T99-4');
    v_log := v_log || E'\nFAIL 49 revoked link checked in';
  exception when sqlstate 'RS401' then v_log := v_log || format(E'\n%s 49 revoked link: %s', case when sqlerrm like '%revoked%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  select status into v_s from public.repc_scanner_session(v_hash);
  v_log := v_log || format(E'\n%s 50 revoked session status: %s', case when v_s = 'revoked' then 'ok  ' else 'FAIL' end, v_s);
  reset role;

  update public.repc_scanner_tokens set created_at = now() - interval '5 hours', expires_at = now() - interval '1 hour' where id = v_tok_expired;
  set local role service_role;
  begin perform public.repc_scanner_check_in(v_hash2, v_r4, 'T99-4');
    v_log := v_log || E'\nFAIL 51 expired link checked in';
  exception when sqlstate 'RS401' then v_log := v_log || format(E'\n%s 51 expired link: %s', case when sqlerrm like '%expired%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  reset role;

  update public.repc_scanner_tokens set created_at = now(), expires_at = now() + interval '1 hour' where id = v_tok_expired;
  update public.organizers set is_active = false where id = v_org_a;
  set local role service_role;
  select status into v_s from public.repc_scanner_session(v_hash2);
  v_log := v_log || format(E'\n%s 52 inactive organizer session status: %s', case when v_s = 'unavailable' then 'ok  ' else 'FAIL' end, v_s);
  reset role;
  update public.organizers set is_active = true where id = v_org_a;

  -- ── 30-day purge ─────────────────────────────────────────────────────────
  insert into storage.objects (bucket_id, name) values
    ('repc-proxy-proofs', v_ev_a || '/' || v_reg2 || '/1765612345678-face.enc'),
    ('repc-proxy-proofs', v_ev_a || '/' || v_reg2 || '/1765612345678-ic.enc')
  on conflict do nothing;

  update public.events set event_date = current_date - 31 where id = v_ev_a;
  v_j := public.repc_purge_expired_proofs();
  select format('%s/%s/%s/%s', representative_name, representative_phone,
                representative_ic_encrypted is null, proof_purged_at is null)
    into v_s from public.repc_collections where id = v_coll;
  v_log := v_log || format(E'\n%s 53a pass1 while storage objects exist: %s  result=%s', case when v_s = 'Ahmad Rep/0137778888/t/t' then 'ok  ' else 'FAIL' end, v_s, v_j);

  perform set_config('request.jwt.claims', json_build_object('sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('organizer_id', v_org_a))::text, true);
  set local role authenticated;
  select format('%s/%s', path is null, purged) into v_s from public.repc_proof_path(v_coll, 'ic');
  reset role;
  v_log := v_log || format(E'\n%s 53b proof path blocked at 30-day cutoff before deletion: %s', case when v_s = 't/t' then 'ok  ' else 'FAIL' end, v_s);

  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects
   where bucket_id = 'repc-proxy-proofs'
     and name in (v_ev_a || '/' || v_reg2 || '/1765612345678-face.enc',
                  v_ev_a || '/' || v_reg2 || '/1765612345678-ic.enc');
  perform set_config('storage.allow_delete_query', 'false', true);
  v_j := public.repc_purge_expired_proofs();
  select format('%s/%s/%s/%s/%s', representative_name, representative_phone, representative_photo_path is null,
                representative_ic_encrypted is null, proof_purged_at is not null)
    into v_s from public.repc_collections where id = v_coll;
  v_log := v_log || format(E'\n%s 53 purged row: %s  result=%s', case when v_s = 'Ahmad Rep/0137778888/t/t/t' and (v_j ->> 'scrubbed')::int >= 1 then 'ok  ' else 'FAIL' end, v_s, v_j);
  select representative_photo_path is not null and proof_purged_at is null into v_ok from public.repc_collections where id = v_coll2;
  v_log := v_log || format(E'\n%s 54 event within 30 days untouched: %s', case when v_ok then 'ok  ' else 'FAIL' end, v_ok);

  perform set_config('request.jwt.claims', json_build_object('sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('organizer_id', v_org_a))::text, true);
  set local role authenticated;
  select format('%s/%s', path is null, purged) into v_s from public.repc_proof_path(v_coll, 'ic');
  reset role;
  v_log := v_log || format(E'\n%s 55 proof path after purge: %s', case when v_s = 't/t' then 'ok  ' else 'FAIL' end, v_s);

  -- ── grants & schedule ────────────────────────────────────────────────────
  v_log := v_log || format(E'\n%s 56 grants: anon check_in=%s auth core=%s auth scanner=%s svc scanner=%s auth with_merch=%s',
    case when not has_function_privilege('anon', 'public.repc_check_in_registration(uuid, uuid, text, boolean, text, text)', 'execute')
          and not has_function_privilege('authenticated', 'public.repc_check_in_core(uuid, uuid, text, text, uuid, uuid, uuid, text, text, text, uuid, jsonb)', 'execute')
          and not has_function_privilege('authenticated', 'public.repc_scanner_check_in(text, uuid, text, text, text, uuid, jsonb, text)', 'execute')
          and has_function_privilege('service_role', 'public.repc_scanner_check_in(text, uuid, text, text, text, uuid, jsonb, text)', 'execute')
          and has_function_privilege('authenticated', 'public.repc_check_in_with_merch(uuid, uuid, text, boolean, text, text, text, uuid, jsonb)', 'execute')
         then 'ok  ' else 'FAIL' end,
    has_function_privilege('anon', 'public.repc_check_in_registration(uuid, uuid, text, boolean, text, text)', 'execute'),
    has_function_privilege('authenticated', 'public.repc_check_in_core(uuid, uuid, text, text, uuid, uuid, uuid, text, text, text, uuid, jsonb)', 'execute'),
    has_function_privilege('authenticated', 'public.repc_scanner_check_in(text, uuid, text, text, text, uuid, jsonb, text)', 'execute'),
    has_function_privilege('service_role', 'public.repc_scanner_check_in(text, uuid, text, text, text, uuid, jsonb, text)', 'execute'),
    has_function_privilege('authenticated', 'public.repc_check_in_with_merch(uuid, uuid, text, boolean, text, text, text, uuid, jsonb)', 'execute'));
  select count(*) into v_n from cron.job where jobname = 'repc-proof-retention-purge';
  v_log := v_log || format(E'\n%s 57 purge job scheduled: %s', case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);
  select count(*) into v_n from storage.buckets where id = 'repc-proxy-proofs' and not public;
  v_log := v_log || format(E'\n%s 58 private proof bucket: %s', case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);

  raise exception 'TEST REPORT 099 (all changes rolled back):%', v_log;
end
$test$;
