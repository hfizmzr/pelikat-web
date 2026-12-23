-- ============================================================================
-- Migration 107 flow test: RM 0 categories confirm directly as 'waived' with
-- BIB + confirmation notification, while paid / NULL categories strictly
-- require payment.
--
-- Self-contained. Run in the Supabase SQL editor AFTER 107 is applied. One DO
-- block that ends with RAISE EXCEPTION, so everything is rolled back. The
-- exception message is the report: every line starts with "ok" or "FAIL".
-- ============================================================================

do $test$
declare
  v_log text := '';
  v_org uuid;
  v_ev_phys uuid;
  v_ev_virt uuid;
  v_cat_free uuid;
  v_cat_paid uuid;
  v_cat_null uuid;
  v_cat_virt_free uuid;
  v_u1 uuid := gen_random_uuid();
  v_u2 uuid := gen_random_uuid();
  v_u3 uuid := gen_random_uuid();
  v_u4 uuid := gen_random_uuid();
  v_u5 uuid := gen_random_uuid();
  v_r1 uuid;
  v_r2 uuid;
  v_r3 uuid;
  v_r4 uuid;
  v_r5 uuid;
  v_claims text;
  v_reg public.registrations;
  v_reg2 public.registrations;
  v_pend_free uuid;
  v_pend_paid uuid;
  v_pend_null uuid;
  v_refunded_free uuid;
  v_n int;
begin
  insert into auth.users (id, email, raw_app_meta_data) values
    (v_u1, 'r1-107@test.local', '{}'),
    (v_u2, 'r2-107@test.local', '{}'),
    (v_u3, 'r3-107@test.local', '{}'),
    (v_u4, 'r4-107@test.local', '{}'),
    (v_u5, 'r5-107@test.local', '{}');

  insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u1, 'Free Runner', true) returning id into v_r1;
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u2, 'Paid Runner', true) returning id into v_r2;
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u3, 'Null Runner', true) returning id into v_r3;
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u4, 'Virt Runner', true) returning id into v_r4;
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u5, 'Legacy Runner', true) returning id into v_r5;

  insert into public.organizers (name, slug, contact_email, is_active)
  values ('TEST107 Org', 'test107-org', 'org107@test.local', true)
  returning id into v_org;

  insert into public.events (organizer_id, name, event_date, status, event_type)
  values (v_org, 'TEST107 Physical', current_date + 30, 'published', 'physical')
  returning id into v_ev_phys;

  insert into public.events (organizer_id, name, event_date, status, event_type, target_distance_km)
  values (v_org, 'TEST107 Virtual', current_date + 30, 'published', 'virtual', 10)
  returning id into v_ev_virt;

  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price)
  values (v_ev_phys, v_org, 'Official Pacer', 'P', 1, 50, 0)
  returning id into v_cat_free;

  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price)
  values (v_ev_phys, v_org, 'Open 10K', 'A', 1, 50, 50)
  returning id into v_cat_paid;

  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price)
  values (v_ev_phys, v_org, 'Unpriced', 'U', 1, 50, null)
  returning id into v_cat_null;

  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price)
  values (v_ev_virt, v_org, 'Virtual Free', null, 1, 50, 0)
  returning id into v_cat_virt_free;

  -- ── 01 free physical category confirms immediately with BIB + notification ─
  v_claims := json_build_object('sub', v_u1, 'role', 'authenticated', 'email', 'r1-107@test.local')::text;
  perform set_config('request.jwt.claims', v_claims, true);
  set local role authenticated;
  select * into v_reg from public.register_for_event(v_ev_phys, v_cat_free);
  reset role;

  select count(*) into v_n
  from public.notifications
  where registration_id = v_reg.id and kind = 'registration_confirmed';

  v_log := v_log || format(E'\n%s 01 free physical register_for_event: status=%s bib=%s notif=%s',
    case when v_reg.payment_status = 'waived' and v_reg.bib_number = 'P01' and v_n = 1 then 'ok  ' else 'FAIL' end,
    v_reg.payment_status, v_reg.bib_number, v_n);

  -- ── 02 paid category stays pending with NULL BIB + no notification ─────────
  v_claims := json_build_object('sub', v_u2, 'role', 'authenticated', 'email', 'r2-107@test.local')::text;
  perform set_config('request.jwt.claims', v_claims, true);
  set local role authenticated;
  select * into v_reg from public.register_for_event(v_ev_phys, v_cat_paid);
  reset role;
  v_pend_paid := v_reg.id;

  select count(*) into v_n
  from public.notifications
  where registration_id = v_reg.id and kind = 'registration_confirmed';

  v_log := v_log || format(E'\n%s 02 paid register_for_event stays pending: status=%s bib=%s notif=%s',
    case when v_reg.payment_status = 'pending' and v_reg.bib_number is null and v_n = 0 then 'ok  ' else 'FAIL' end,
    v_reg.payment_status, coalesce(v_reg.bib_number, 'NULL'), v_n);

  -- ── 03 NULL-price category stays pending with NULL BIB + no notification ───
  v_claims := json_build_object('sub', v_u3, 'role', 'authenticated', 'email', 'r3-107@test.local')::text;
  perform set_config('request.jwt.claims', v_claims, true);
  set local role authenticated;
  select * into v_reg from public.register_for_event(v_ev_phys, v_cat_null);
  reset role;
  v_pend_null := v_reg.id;

  select count(*) into v_n
  from public.notifications
  where registration_id = v_reg.id and kind = 'registration_confirmed';

  v_log := v_log || format(E'\n%s 03 null-price register_for_event stays pending: status=%s bib=%s notif=%s',
    case when v_reg.payment_status = 'pending' and v_reg.bib_number is null and v_n = 0 then 'ok  ' else 'FAIL' end,
    v_reg.payment_status, coalesce(v_reg.bib_number, 'NULL'), v_n);

  -- ── 04 free virtual category confirms immediately with NULL BIB + notif ────
  v_claims := json_build_object('sub', v_u4, 'role', 'authenticated', 'email', 'r4-107@test.local')::text;
  perform set_config('request.jwt.claims', v_claims, true);
  set local role authenticated;
  select * into v_reg from public.register_for_event(v_ev_virt, v_cat_virt_free);
  reset role;

  select count(*) into v_n
  from public.notifications
  where registration_id = v_reg.id and kind = 'registration_confirmed';

  v_log := v_log || format(E'\n%s 04 free virtual register_for_event: status=%s bib=%s notif=%s',
    case when v_reg.payment_status = 'waived' and v_reg.bib_number is null and v_n = 1 then 'ok  ' else 'FAIL' end,
    v_reg.payment_status, coalesce(v_reg.bib_number, 'NULL'), v_n);

  -- ── 05 confirm_free_registration rejects paid pending registration ─────────
  v_claims := json_build_object('sub', v_u2, 'role', 'authenticated', 'email', 'r2-107@test.local')::text;
  perform set_config('request.jwt.claims', v_claims, true);
  set local role authenticated;
  begin
    perform public.confirm_free_registration(v_pend_paid);
    v_log := v_log || E'\nFAIL 05 confirm_free_registration allowed paid category';
  exception when others then
    v_log := v_log || format(E'\n%s 05 confirm_free_registration rejected paid: %s',
      case when sqlerrm = 'This category requires payment' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  reset role;

  -- ── 06 confirm_free_registration rejects NULL-price pending registration ───
  v_claims := json_build_object('sub', v_u3, 'role', 'authenticated', 'email', 'r3-107@test.local')::text;
  perform set_config('request.jwt.claims', v_claims, true);
  set local role authenticated;
  begin
    perform public.confirm_free_registration(v_pend_null);
    v_log := v_log || E'\nFAIL 06 confirm_free_registration allowed null-price category';
  exception when others then
    v_log := v_log || format(E'\n%s 06 confirm_free_registration rejected null-price: %s',
      case when sqlerrm = 'This category requires payment' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  reset role;

  -- Seed legacy pending RM 0 + refunded RM 0 rows for r5 / r4
  insert into public.registrations (runner_id, event_id, category_id, organizer_id, bib_number, payment_status)
  values (v_r5, v_ev_phys, v_cat_free, v_org, null, 'pending')
  returning id into v_pend_free;

  insert into public.registrations (runner_id, event_id, category_id, organizer_id, bib_number, payment_status)
  values (v_r4, v_ev_phys, v_cat_free, v_org, null, 'refunded')
  returning id into v_refunded_free;

  -- ── 07 confirm_free_registration rejects another runner's row ──────────────
  v_claims := json_build_object('sub', v_u2, 'role', 'authenticated', 'email', 'r2-107@test.local')::text;
  perform set_config('request.jwt.claims', v_claims, true);
  set local role authenticated;
  begin
    perform public.confirm_free_registration(v_pend_free);
    v_log := v_log || E'\nFAIL 07 confirm_free_registration allowed cross-runner confirm';
  exception when others then
    v_log := v_log || format(E'\n%s 07 confirm_free_registration rejected cross-runner: %s',
      case when sqlerrm = 'Registration not found or not yours' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  reset role;

  -- ── 08 confirm_free_registration rejects refunded RM 0 row ─────────────────
  v_claims := json_build_object('sub', v_u4, 'role', 'authenticated', 'email', 'r4-107@test.local')::text;
  perform set_config('request.jwt.claims', v_claims, true);
  set local role authenticated;
  begin
    perform public.confirm_free_registration(v_refunded_free);
    v_log := v_log || E'\nFAIL 08 confirm_free_registration allowed refunded row';
  exception when others then
    v_log := v_log || format(E'\n%s 08 confirm_free_registration rejected refunded: %s',
      case when sqlerrm = 'Only pending registrations can be confirmed as free' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  reset role;

  -- ── 09 confirm_free_registration confirms legacy pending RM 0 + BIB + notif ─
  v_claims := json_build_object('sub', v_u5, 'role', 'authenticated', 'email', 'r5-107@test.local')::text;
  perform set_config('request.jwt.claims', v_claims, true);
  set local role authenticated;
  select * into v_reg from public.confirm_free_registration(v_pend_free);
  -- ── 10 second call is idempotent ───────────────────────────────────────────
  select * into v_reg2 from public.confirm_free_registration(v_pend_free);
  reset role;

  select count(*) into v_n
  from public.notifications
  where registration_id = v_reg.id and kind = 'registration_confirmed';

  v_log := v_log || format(E'\n%s 09 confirm_free_registration legacy pending: status=%s bib=%s notif=%s',
    case when v_reg.payment_status = 'waived' and v_reg.bib_number = 'P02' and v_n = 1 then 'ok  ' else 'FAIL' end,
    v_reg.payment_status, v_reg.bib_number, v_n);

  v_log := v_log || format(E'\n%s 10 confirm_free_registration idempotent: bib1=%s bib2=%s notif=%s',
    case when v_reg2.payment_status = 'waived' and v_reg2.bib_number = v_reg.bib_number and v_n = 1 then 'ok  ' else 'FAIL' end,
    v_reg.bib_number, v_reg2.bib_number, v_n);

  -- ── 11 grants ──────────────────────────────────────────────────────────────
  v_log := v_log || format(E'\n%s 11 grants',
    case when
      not has_function_privilege('anon', 'public.register_for_event(uuid, uuid)', 'execute')
      and has_function_privilege('authenticated', 'public.register_for_event(uuid, uuid)', 'execute')
      and not has_function_privilege('anon', 'public.confirm_free_registration(uuid)', 'execute')
      and has_function_privilege('authenticated', 'public.confirm_free_registration(uuid)', 'execute')
      and not has_function_privilege('anon', 'public.allocate_bib(uuid)', 'execute')
      and not has_function_privilege('authenticated', 'public.allocate_bib(uuid)', 'execute')
    then 'ok  ' else 'FAIL' end);

  -- ── 12 allocate_bib reuses cancelled lower BIB slot ────────────────────────
  declare
    v_cat_gap uuid;
    v_u_a uuid := gen_random_uuid();
    v_u_b uuid := gen_random_uuid();
    v_u_c uuid := gen_random_uuid();
    v_reg_a public.registrations;
    v_reg_b public.registrations;
    v_reg_c public.registrations;
  begin
    insert into auth.users (id, email, raw_app_meta_data) values
      (v_u_a, 'ra-107@test.local', '{}'),
      (v_u_b, 'rb-107@test.local', '{}'),
      (v_u_c, 'rc-107@test.local', '{}');
    insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u_a, 'Runner A', true);
    insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u_b, 'Runner B', true);
    insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u_c, 'Runner C', true);

    insert into public.race_categories (event_id, name, price, max_slots, bib_prefix, bib_start)
    values (v_ev_phys, 'Free Gap Test', 0, 2, 'G', 1)
    returning id into v_cat_gap;

    perform set_config('request.jwt.claims', json_build_object('sub', v_u_a, 'role', 'authenticated', 'email', 'ra-107@test.local')::text, true);
    set local role authenticated;
    select * into v_reg_a from public.register_for_event(v_ev_phys, v_cat_gap);
    reset role;

    perform set_config('request.jwt.claims', json_build_object('sub', v_u_b, 'role', 'authenticated', 'email', 'rb-107@test.local')::text, true);
    set local role authenticated;
    select * into v_reg_b from public.register_for_event(v_ev_phys, v_cat_gap);
    reset role;

    delete from public.registrations where id = v_reg_a.id;

    perform set_config('request.jwt.claims', json_build_object('sub', v_u_c, 'role', 'authenticated', 'email', 'rc-107@test.local')::text, true);
    set local role authenticated;
    select * into v_reg_c from public.register_for_event(v_ev_phys, v_cat_gap);
    reset role;

    v_log := v_log || format(E'\n%s 12 allocate_bib reuses cancelled lower BIB: a=%s b=%s c=%s',
      case when v_reg_a.bib_number = 'G1' and v_reg_b.bib_number = 'G2' and v_reg_c.bib_number = 'G1' then 'ok  ' else 'FAIL' end,
      v_reg_a.bib_number, v_reg_b.bib_number, v_reg_c.bib_number);

    -- Cross-category prefix collision inside gap reuse:
    -- v_cat_gap holds G2 (max=2 == last=2) while v_cat_other holds G1.
    -- Wait: if G1 is held elsewhere and G2 is in v_cat_gap, max+1=3 > 2 enters gap reuse;
    -- allocate_bib skips G1 event-wide and raises 'Category is full' cleanly instead of
    -- looping 3x on unique_violation and raising 'Could not assign BIB, please try again'.
    declare
      v_cat_other uuid;
      v_u_d uuid := gen_random_uuid();
      v_u_e uuid := gen_random_uuid();
      v_reg_d public.registrations;
    begin
      insert into auth.users (id, email, raw_app_meta_data) values
        (v_u_d, 'rd-107@test.local', '{}'),
        (v_u_e, 're-107@test.local', '{}');
      insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u_d, 'Runner D', true);
      insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u_e, 'Runner E', true);

      insert into public.race_categories (event_id, name, price, max_slots, bib_prefix, bib_start)
      values (v_ev_phys, 'Free Collision Test', 0, 2, 'G', 1)
      returning id into v_cat_other;

      delete from public.registrations where id = v_reg_c.id;
      insert into public.registrations (runner_id, event_id, category_id, organizer_id, bib_number, payment_status)
      values ((select id from public.runner_profiles where user_id = v_u_d), v_ev_phys, v_cat_other, v_org, 'G1', 'waived')
      returning * into v_reg_d;

      perform set_config('request.jwt.claims', json_build_object('sub', v_u_e, 'role', 'authenticated', 'email', 're-107@test.local')::text, true);
      set local role authenticated;
      begin
        perform public.register_for_event(v_ev_phys, v_cat_gap);
        v_log := v_log || E'\nFAIL 13 allocate_bib should have seen event-wide held G1';
      exception when others then
        v_log := v_log || format(E'\n%s 13 allocate_bib skips cross-category held G1 (clean Category is full): %s',
          case when sqlerrm = 'Category is full' then 'ok  ' else 'FAIL' end, sqlerrm);
      end;
      reset role;
    end;
  end;

  raise exception 'TEST REPORT 107 (all changes rolled back):%', v_log;
end
$test$;
