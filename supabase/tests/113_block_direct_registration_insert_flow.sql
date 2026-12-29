-- ============================================================================
-- Migration 113 flow test: nobody signed in can insert a registration
-- directly, while the registration functions keep working.
--
-- Before 113 the runner inserts fail with a policy recursion error, not a
-- permission error, so 01 to 04 report FAIL there.
--
-- Self-contained. Run in the Supabase SQL editor AFTER 113 is applied. One DO
-- block that ends with RAISE EXCEPTION, so everything is rolled back. The
-- exception message is the report: every line starts with "ok" or "FAIL".
-- ============================================================================

do $test$
declare
  v_log text := '';
  v_org uuid;
  v_ev uuid;
  v_cat_paid uuid;
  v_cat_free uuid;
  v_u1 uuid := gen_random_uuid();
  v_u2 uuid := gen_random_uuid();
  v_u_org uuid := gen_random_uuid();
  v_r1 uuid;
  v_r2 uuid;
  v_claims_1 text;
  v_claims_2 text;
  v_claims_org text;
  v_reg public.registrations;
  v_status text;
  v_res jsonb;
  v_n int;
  v_ok boolean;
  v_err text;
begin
  insert into auth.users (id, email, raw_app_meta_data) values
    (v_u1, 'r1-113@test.local', '{}'),
    (v_u2, 'r2-113@test.local', '{}'),
    (v_u_org, 'org-113@test.local', '{}');
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed)
  values (v_u1, 'Runner One', true) returning id into v_r1;
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed)
  values (v_u2, 'Runner Two', true) returning id into v_r2;

  insert into public.organizers (name, slug, contact_email, is_active)
  values ('TEST113 Org', 'test113-org', 'org113@test.local', true) returning id into v_org;
  insert into public.events (organizer_id, name, event_date, status, event_type)
  values (v_org, 'TEST113 Run', current_date + 30, 'published', 'physical') returning id into v_ev;
  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price)
  values (v_ev, v_org, 'Paid 10K', 'A', 1, 50, 50) returning id into v_cat_paid;
  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price)
  values (v_ev, v_org, 'Free 5K', 'F', 1, 50, 0) returning id into v_cat_free;

  v_claims_1 := json_build_object('sub', v_u1, 'role', 'authenticated', 'email', 'r1-113@test.local')::text;
  v_claims_2 := json_build_object('sub', v_u2, 'role', 'authenticated', 'email', 'r2-113@test.local')::text;
  v_claims_org := json_build_object('sub', v_u_org, 'role', 'authenticated', 'email', 'org-113@test.local',
    'app_metadata', json_build_object('organizer_id', v_org))::text;

  -- ── 01, 02 a runner cannot insert their own entry, whatever its status ────
  foreach v_status in array array['paid', 'pending'] loop
    v_ok := false;
    v_err := 'insert was accepted';
    perform set_config('request.jwt.claims', v_claims_1, true);
    set local role authenticated;
    begin
      insert into public.registrations (runner_id, event_id, category_id, organizer_id, payment_status)
      values (v_r1, v_ev, v_cat_paid, v_org, v_status);
    exception
      when insufficient_privilege then v_ok := true; v_err := sqlerrm;
      when others then v_err := sqlerrm;
    end;
    reset role;
    v_log := v_log || format(E'\n%s %s runner direct insert as %s is refused: %s',
      case when v_ok then 'ok  ' else 'FAIL' end,
      case v_status when 'paid' then '01' else '02' end, v_status, v_err);
    delete from public.registrations where runner_id = v_r1;
  end loop;

  -- ── 03 an organizer cannot insert one either ──────────────────────────────
  v_ok := false;
  v_err := 'insert was accepted';
  perform set_config('request.jwt.claims', v_claims_org, true);
  set local role authenticated;
  begin
    insert into public.registrations (event_id, category_id, organizer_id, payment_status, guest_name)
    values (v_ev, v_cat_paid, v_org, 'paid', 'Direct Guest');
  exception
    when insufficient_privilege then v_ok := true; v_err := sqlerrm;
    when others then v_err := sqlerrm;
  end;
  reset role;
  v_log := v_log || format(E'\n%s 03 organizer direct insert is refused: %s',
    case when v_ok then 'ok  ' else 'FAIL' end, v_err);

  -- ── 04 the privilege itself is gone, not only the policy ──────────────────
  v_ok := not has_any_column_privilege('authenticated', 'public.registrations', 'INSERT')
      and not has_any_column_privilege('anon', 'public.registrations', 'INSERT')
      and has_table_privilege('service_role', 'public.registrations', 'INSERT');
  v_log := v_log || format(E'\n%s 04 only the service role keeps the insert privilege',
    case when v_ok then 'ok  ' else 'FAIL' end);

  -- ── 05 normal registration still works and waits for payment ──────────────
  perform set_config('request.jwt.claims', v_claims_1, true);
  set local role authenticated;
  select * into v_reg from public.register_for_event(v_ev, v_cat_paid);
  reset role;
  v_log := v_log || format(E'\n%s 05 paid category registers as %s, bib %s',
    case when v_reg.payment_status = 'pending' and v_reg.bib_number is null then 'ok  ' else 'FAIL' end,
    v_reg.payment_status, coalesce(v_reg.bib_number, 'none'));

  -- ── 06 the runner still sees and can cancel their own pending entry ───────
  set local role authenticated;
  select count(*) into v_n from public.registrations where id = v_reg.id;
  v_ok := v_n = 1 and public.cancel_registration(v_reg.id);
  reset role;
  select count(*) into v_n from public.registrations where id = v_reg.id;
  v_log := v_log || format(E'\n%s 06 runner reads and cancels a pending entry',
    case when v_ok and v_n = 0 then 'ok  ' else 'FAIL' end);

  -- ── 07 free registration still confirms with a bib ────────────────────────
  perform set_config('request.jwt.claims', v_claims_2, true);
  set local role authenticated;
  select * into v_reg from public.register_for_event(v_ev, v_cat_free);
  reset role;
  v_log := v_log || format(E'\n%s 07 free category registers as %s, bib %s',
    case when v_reg.payment_status = 'waived' and v_reg.bib_number is not null then 'ok  ' else 'FAIL' end,
    v_reg.payment_status, coalesce(v_reg.bib_number, 'none'));

  -- ── 08 the organizer can still add a complimentary guest ──────────────────
  perform set_config('request.jwt.claims', v_claims_org, true);
  set local role authenticated;
  v_res := public.organizer_add_complimentary_registrations(v_ev, v_cat_paid, 'vip',
    '[{"name": "Guest 113", "email": "guest-113@test.local"}]'::jsonb);
  reset role;
  select count(*) into v_n from public.registrations
  where event_id = v_ev and guest_name = 'Guest 113' and payment_status = 'waived';
  v_log := v_log || format(E'\n%s 08 organizer adds a complimentary guest',
    case when v_n = 1 then 'ok  ' else 'FAIL ' || coalesce(v_res::text, 'null') end);

  raise exception 'TEST REPORT 113 (all changes rolled back):%', v_log;
end
$test$;
