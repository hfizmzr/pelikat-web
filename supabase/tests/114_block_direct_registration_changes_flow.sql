-- ============================================================================
-- Migration 114 flow test: nobody signed in can update or delete a
-- registration directly, while payment, check-in, refund, guest claiming and
-- cancelling keep working.
--
-- Self-contained. Run in the Supabase SQL editor AFTER 114 is applied. One DO
-- block that ends with RAISE EXCEPTION, so everything is rolled back. The
-- exception message is the report: every line starts with "ok" or "FAIL".
-- ============================================================================

do $test$
declare
  v_log text := '';
  v_org uuid;
  v_ev uuid;
  v_cat uuid;
  v_u1 uuid := gen_random_uuid();
  v_u2 uuid := gen_random_uuid();
  v_u_org uuid := gen_random_uuid();
  v_r1 uuid;
  v_u3 uuid := gen_random_uuid();
  v_r3 uuid;
  v_claims_1 text;
  v_claims_org text;
  v_reg public.registrations;
  v_res record;
  v_col text;
  v_n int;
  v_i int := 0;
  v_ok boolean;
  v_err text;
begin
  insert into auth.users (id, email, raw_app_meta_data) values
    (v_u1, 'r1-114@test.local', '{}'),
    (v_u2, 'guest-114@test.local', '{}'),
    (v_u_org, 'org-114@test.local', '{}');
  -- guest entries are only linked for a confirmed email (066)
  update auth.users set email_confirmed_at = now() where id = v_u2;
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed)
  values (v_u1, 'Runner One', true) returning id into v_r1;

  insert into public.organizers (name, slug, contact_email, is_active)
  values ('TEST114 Org', 'test114-org', 'org114@test.local', true) returning id into v_org;
  insert into public.events (organizer_id, name, event_date, status, event_type)
  values (v_org, 'TEST114 Run', current_date + 30, 'published', 'physical') returning id into v_ev;
  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price)
  values (v_ev, v_org, 'Paid 10K', 'A', 1, 50, 50) returning id into v_cat;

  v_claims_1 := json_build_object('sub', v_u1, 'role', 'authenticated', 'email', 'r1-114@test.local')::text;
  v_claims_org := json_build_object('sub', v_u_org, 'role', 'authenticated', 'email', 'org-114@test.local',
    'app_metadata', json_build_object('organizer_id', v_org))::text;

  perform set_config('request.jwt.claims', v_claims_1, true);
  set local role authenticated;
  select * into v_reg from public.register_for_event(v_ev, v_cat);
  reset role;

  -- ── 01 to 03 the organizer cannot set these columns directly ──────────────
  foreach v_col in array array['payment_status = ''paid''', 'bib_number = ''A99''', 'checked_in = true'] loop
    v_i := v_i + 1;
    v_ok := false;
    perform set_config('request.jwt.claims', v_claims_org, true);
    set local role authenticated;
    begin
      execute format('update public.registrations set %s where id = %L', v_col, v_reg.id);
      get diagnostics v_n = row_count;
      v_err := v_n || ' row updated';
    exception
      when insufficient_privilege then v_ok := true; v_err := sqlerrm;
      when others then v_err := sqlerrm;
    end;
    reset role;
    v_log := v_log || format(E'\n%s 0%s organizer sets %s: %s',
      case when v_ok then 'ok  ' else 'FAIL' end, v_i, v_col, v_err);
    -- put the row back, so a failure here does not change the later checks
    update public.registrations
    set payment_status = 'pending', bib_number = null, checked_in = false
    where id = v_reg.id;
  end loop;

  -- ── 04 the privilege itself is gone, not only the policy ──────────────────
  v_ok := not has_any_column_privilege('authenticated', 'public.registrations', 'UPDATE')
      and not has_any_column_privilege('anon', 'public.registrations', 'UPDATE')
      and has_table_privilege('service_role', 'public.registrations', 'UPDATE');
  v_ok := v_ok
      and not has_table_privilege('authenticated', 'public.registrations', 'DELETE')
      and not has_table_privilege('anon', 'public.registrations', 'DELETE')
      and has_table_privilege('service_role', 'public.registrations', 'DELETE');
  v_log := v_log || format(E'\n%s 04 only the service role keeps the update and delete privileges',
    case when v_ok then 'ok  ' else 'FAIL' end);

  -- ── 05 the organizer still sees the entry ─────────────────────────────────
  perform set_config('request.jwt.claims', v_claims_org, true);
  set local role authenticated;
  select count(*) into v_n from public.registrations where id = v_reg.id;
  reset role;
  v_log := v_log || format(E'\n%s 05 organizer still reads the entry', case when v_n = 1 then 'ok  ' else 'FAIL' end);

  -- ── 06 a real payment still confirms the entry and gives a bib ────────────
  delete from public.notifications where registration_id = v_reg.id;
  insert into public.payments (order_type, registration_id, organizer_id, runner_id, provider,
                               provider_request_id, amount, currency, status)
  values ('registration', v_reg.id, v_org, v_r1, 'hitpay', 'pr-114', 50, 'MYR', 'pending');
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  perform public.confirm_payment('pr-114', 'pay-114', 'card');
  reset role;
  select * into v_reg from public.registrations where id = v_reg.id;
  v_log := v_log || format(E'\n%s 06 payment confirms the entry: %s, bib %s',
    case when v_reg.payment_status = 'paid' and v_reg.bib_number is not null then 'ok  ' else 'FAIL' end,
    v_reg.payment_status, coalesce(v_reg.bib_number, 'none'));

  -- ── 07 the organizer still checks the runner in ───────────────────────────
  perform set_config('request.jwt.claims', v_claims_org, true);
  set local role authenticated;
  select * into v_res from public.repc_check_in_registration(v_ev, v_r1, v_reg.bib_number);
  reset role;
  select * into v_reg from public.registrations where id = v_reg.id;
  v_log := v_log || format(E'\n%s 07 organizer checks the runner in: %s',
    case when v_res.success and v_reg.checked_in then 'ok  ' else 'FAIL' end, v_res.message);

  -- ── 08 a refund still marks the entry refunded ────────────────────────────
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  perform public.apply_payment_refund('pr-114', 50);
  reset role;
  select * into v_reg from public.registrations where id = v_reg.id;
  v_log := v_log || format(E'\n%s 08 refund marks the entry %s',
    case when v_reg.payment_status = 'refunded' then 'ok  ' else 'FAIL' end, v_reg.payment_status);

  -- ── 09 the admin API (service role) can still correct an entry ────────────
  set local role service_role;
  update public.registrations set bib_number = 'A77' where id = v_reg.id;
  get diagnostics v_n = row_count;
  reset role;
  v_log := v_log || format(E'\n%s 09 service role still updates an entry', case when v_n = 1 then 'ok  ' else 'FAIL' end);

  -- ── 10 a guest's entry is still linked when they create their profile ─────
  perform set_config('request.jwt.claims', v_claims_org, true);
  set local role authenticated;
  perform public.organizer_add_complimentary_registrations(v_ev, v_cat, 'vip',
    '[{"name": "Guest 114", "email": "guest-114@test.local"}]'::jsonb);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', v_u2, 'role', 'authenticated',
    'email', 'guest-114@test.local')::text, true);
  set local role authenticated;
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u2, 'Guest 114', true);
  reset role;
  select count(*) into v_n
  from public.registrations r join public.runner_profiles rp on rp.id = r.runner_id
  where r.event_id = v_ev and rp.user_id = v_u2;
  v_log := v_log || format(E'\n%s 10 guest entry is linked to the new profile', case when v_n = 1 then 'ok  ' else 'FAIL' end);

  -- ── 11, 12 a runner cannot delete an entry directly, pending or waived ────
  insert into auth.users (id, email, raw_app_meta_data) values (v_u3, 'r3-114@test.local', '{}');
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed)
  values (v_u3, 'Runner Three', true) returning id into v_r3;
  v_i := 10;
  foreach v_col in array array['pending', 'waived'] loop
    v_i := v_i + 1;
    insert into public.registrations (runner_id, event_id, category_id, organizer_id, payment_status)
    values (v_r3, v_ev, v_cat, v_org, v_col) returning * into v_reg;
    v_ok := false;
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_u3, 'role', 'authenticated', 'email', 'r3-114@test.local')::text, true);
    set local role authenticated;
    begin
      delete from public.registrations where id = v_reg.id;
      get diagnostics v_n = row_count;
      v_err := v_n || ' row deleted';
    exception
      when insufficient_privilege then v_ok := true; v_err := sqlerrm;
      when others then v_err := sqlerrm;
    end;
    reset role;
    v_log := v_log || format(E'\n%s %s runner deletes a %s entry: %s',
      case when v_ok then 'ok  ' else 'FAIL' end, v_i, v_col, v_err);
    delete from public.registrations where id = v_reg.id;
  end loop;

  -- ── 13 cancelling through the function still works and is recorded ────────
  insert into public.registrations (runner_id, event_id, category_id, organizer_id, payment_status)
  values (v_r3, v_ev, v_cat, v_org, 'pending') returning * into v_reg;
  set local role authenticated;
  v_ok := public.cancel_registration(v_reg.id);
  reset role;
  v_ok := v_ok and not exists (select 1 from public.registrations where id = v_reg.id);
  select count(*) into v_n from public.audit_log
  where target_id = v_reg.id and action = 'registration_cancelled';
  v_log := v_log || format(E'\n%s 13 runner cancels through the function, audit entries: %s',
    case when v_ok and v_n = 1 then 'ok  ' else 'FAIL' end, v_n);

  raise exception 'TEST REPORT 114 (all changes rolled back):%', v_log;
end
$test$;
