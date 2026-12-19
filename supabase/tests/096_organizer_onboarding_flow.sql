-- ============================================================================
-- Migration 096 flow test: remove organizer subscriptions, add organizer T&C
-- acceptance & encrypted payout bank details, enforce owner + admin RLS and
-- privileged-column guard, and preserve is_active gating without expiry.
--
-- Covers: UC01 / FR-01 / FR-02 / FR-05 / NFR06
--
-- Self-contained: creates its own auth users, organizers, events, runner
-- profiles, and registrations so it needs no seed data. Run in the Supabase
-- SQL editor (or execute_sql with write access) AFTER 096 (and 101 if
-- applied) is in place. One DO block that ends with RAISE EXCEPTION, so
-- everything is rolled back. The exception message is the test report: every
-- line starts with "ok" or "FAIL"; any FAIL is a bug.
-- Callers are impersonated with request.jwt.claims + SET LOCAL ROLE.
-- ============================================================================

do $test$
declare
  v_log text := '';
  -- fixtures
  v_admin_user  uuid := gen_random_uuid();
  v_org_a_user  uuid := gen_random_uuid();
  v_org_b_user  uuid := gen_random_uuid();
  v_runner_user uuid := gen_random_uuid();
  v_org_a       uuid;
  v_org_b       uuid;
  v_runner      uuid;
  v_ev_a        uuid;
  v_cat_a       uuid;
  v_reg_a       uuid;
  -- scratch
  r     record;
  v_n   int;
  v_s   text;
  v_ok  boolean;
  v_ts  timestamptz;
begin
  -- ── 0. setup (as session owner) ──────────────────────────────────────────
  insert into auth.users (id, email, raw_app_meta_data) values
    (v_admin_user,  'admin-096@test.local',  jsonb_build_object('role', 'admin')),
    (v_org_a_user,  'org-a-096@test.local',  '{}'::jsonb),
    (v_org_b_user,  'org-b-096@test.local',  '{}'::jsonb),
    (v_runner_user, 'runner-096@test.local', '{}'::jsonb);

  insert into public.runner_profiles (user_id, full_name, pdpa_agreed)
    values (v_runner_user, 'TEST096 Runner', true)
    returning id into v_runner;

  -- Org A starts active with a PAST sub_expires_at (must still work post-096)
  insert into public.organizers (
    name, slug, contact_email, is_active, approved_at, sub_expires_at,
    terms_accepted_at, terms_version,
    bank_name, bank_account_holder, bank_account_no_encrypted
  ) values (
    'TEST096 Org A', 'test096-org-a', 'org-a-096@test.local', true, now(), now() - interval '365 days',
    now(), '2026-12',
    'Maybank', 'TEST096 Org A Sdn Bhd', 'enc:v1:org-a-cipher'
  ) returning id into v_org_a;

  -- Org B starts active with its own encrypted bank account (for isolation)
  insert into public.organizers (
    name, slug, contact_email, is_active, approved_at, sub_expires_at,
    terms_accepted_at, terms_version,
    bank_name, bank_account_holder, bank_account_no_encrypted
  ) values (
    'TEST096 Org B', 'test096-org-b', 'org-b-096@test.local', true, now(), null,
    now(), '2026-12',
    'CIMB Bank', 'TEST096 Org B Sdn Bhd', 'enc:v1:org-b-cipher'
  ) returning id into v_org_b;

  insert into public.events (organizer_id, name, event_date, status)
    values (v_org_a, 'TEST096 Run', current_date + 30, 'published')
    returning id into v_ev_a;

  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price)
    values (v_ev_a, v_org_a, '10K', 'T96-', 1, 50, 50.00)
    returning id into v_cat_a;

  -- Pre-checked-in registration so REPC checks don't mutate inventory
  insert into public.registrations (runner_id, event_id, category_id, organizer_id, bib_number, payment_status, checked_in, checked_in_at)
    values (v_runner, v_ev_a, v_cat_a, v_org_a, 'T96-01', 'paid', true, now())
    returning id into v_reg_a;

  -- ── 1. schema: T&C + encrypted payout bank columns & retired cron ────────
  select count(*) into v_n
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'organizers'
     and column_name in (
       'terms_accepted_at', 'terms_version',
       'bank_name', 'bank_account_holder', 'bank_account_no_encrypted'
     );
  v_log := v_log || format(E'\n%s 01 onboarding T&C & bank columns present: %s/5',
    case when v_n = 5 then 'ok  ' else 'FAIL' end, v_n);

  select (not a.attnotnull),
         coalesce(col_description(a.attrelid, a.attnum), '')
    into v_ok, v_s
    from pg_attribute a
   where a.attrelid = 'public.organizers'::regclass
     and a.attname = 'sub_expires_at'
     and not a.attisdropped;
  v_log := v_log || format(E'\n%s 02 sub_expires_at nullable (%s) & deprecated comment (%s)',
    case when v_ok and v_s ilike '%deprecated%' and v_s like '%096%' then 'ok  ' else 'FAIL' end,
    v_ok, left(v_s, 60));

  if to_regclass('cron.job') is not null then
    execute 'select count(*) from cron.job where jobname = ''deactivate-expired-organizers''' into v_n;
    v_log := v_log || format(E'\n%s 03 legacy deactivate-expired-organizers cron unscheduled: %s rows  [expect 0]',
      case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  else
    v_log := v_log || E'\nok   03 cron.job not installed (legacy expiry cron absent)';
  end if;

  -- Historical organizer_subscription payments remain permitted by check constraint
  select pg_get_constraintdef(c.oid) into v_s
    from pg_constraint c
   where c.conrelid = 'public.payments'::regclass
     and c.contype = 'c'
     and pg_get_constraintdef(c.oid) like '%order_type%'
   limit 1;
  v_log := v_log || format(E'\n%s 04 legacy organizer_subscription audit rows still valid in payments check',
    case when coalesce(v_s, '') like '%organizer_subscription%' then 'ok  ' else 'FAIL' end);

  -- Guard trigger function execute privilege must be revoked from all roles
  v_ok := not has_function_privilege('anon', 'public.guard_organizer_privileged_columns()', 'execute')
      and not has_function_privilege('authenticated', 'public.guard_organizer_privileged_columns()', 'execute')
      and not has_function_privilege('service_role', 'public.guard_organizer_privileged_columns()', 'execute');
  v_log := v_log || format(E'\n%s 05 guard_organizer_privileged_columns execute revoked from anon/auth/service_role',
    case when v_ok then 'ok  ' else 'FAIL' end);

  -- ── 2. RLS isolation on public.organizers (NFR06) ────────────────────────
  -- 2a. anon cannot read organizer bank details
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  set local role anon;
  select count(*) into v_n from public.organizers where slug like 'test096-%';
  v_log := v_log || format(E'\n%s 06 anon reads organizers: %s rows  [expect 0]',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- 2b. anon can insert pending application with T&C (compatible with 096 + 101)
  begin
    insert into public.organizers (name, slug, contact_email, is_active, terms_accepted_at, terms_version)
      values ('TEST096 Anon App', 'test096-anon-app', 'anon-app-096@test.local', false, now(), '2026-12');
    v_log := v_log || E'\nok   07 anon submits inactive unapproved application with T&C';
  exception when others then
    v_log := v_log || format(E'\nFAIL 07 anon application rejected: %s', sqlerrm);
  end;

  -- 2c. anon cannot insert pre-activated or pre-approved application
  begin
    insert into public.organizers (name, slug, contact_email, is_active, terms_accepted_at, terms_version)
      values ('TEST096 Bad Active', 'test096-bad-active', 'bad-active-096@test.local', true, now(), '2026-12');
    v_log := v_log || E'\nFAIL 08 anon pre-activated application accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 08 anon pre-activated application refused: %s',
      case when sqlstate = '42501' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    insert into public.organizers (name, slug, contact_email, is_active, approved_at, terms_accepted_at, terms_version)
      values ('TEST096 Bad Approved', 'test096-bad-approved', 'bad-approved-096@test.local', false, now(), now(), '2026-12');
    v_log := v_log || E'\nFAIL 09 anon pre-approved application accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 09 anon pre-approved application refused: %s',
      case when sqlstate = '42501' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- 2d. runner cannot read any organizer row or bank ciphertext
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', v_runner_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_n from public.organizers where slug like 'test096-%';
  v_log := v_log || format(E'\n%s 10 runner reads organizers: %s rows  [expect 0]',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- 2e. organizer A sees ONLY own row (not organizer B) and own encrypted bank data
  reset role;
  perform set_config('request.jwt.claims', json_build_object(
    'sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('role', 'organizer', 'organizer_id', v_org_a)
  )::text, true);
  set local role authenticated;

  select count(*), min(bank_account_no_encrypted) into v_n, v_s
    from public.organizers where slug like 'test096-%';
  v_log := v_log || format(E'\n%s 11 organizer A reads only own row (%s row, cipher=%s)',
    case when v_n = 1 and v_s = 'enc:v1:org-a-cipher' then 'ok  ' else 'FAIL' end, v_n, coalesce(v_s, 'null'));

  select count(*) into v_n from public.organizers where id = v_org_b;
  v_log := v_log || format(E'\n%s 12 organizer A denied reading organizer B: %s rows  [expect 0]',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- organizer A cannot update organizer B
  update public.organizers set bank_name = 'Hijacked Bank' where id = v_org_b;
  get diagnostics v_n = row_count;
  v_log := v_log || format(E'\n%s 13 organizer A denied updating organizer B: %s rows  [expect 0]',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- organizer A CAN update own bank & T&C columns
  v_ts := now();
  update public.organizers
     set bank_name = 'Public Bank',
         bank_account_holder = 'TEST096 Org A Updated',
         bank_account_no_encrypted = 'enc:v1:org-a-cipher-v2',
         terms_accepted_at = v_ts,
         terms_version = '2026-12.1'
   where id = v_org_a;
  get diagnostics v_n = row_count;
  select bank_account_no_encrypted || '/' || terms_version into v_s
    from public.organizers where id = v_org_a;
  v_log := v_log || format(E'\n%s 14 organizer A updates own bank & T&C (%s row, %s)',
    case when v_n = 1 and v_s = 'enc:v1:org-a-cipher-v2/2026-12.1' then 'ok  ' else 'FAIL' end, v_n, v_s);

  -- ── 3. privilege-escalation guard trigger ────────────────────────────────
  begin
    update public.organizers set is_active = false where id = v_org_a;
    v_log := v_log || E'\nFAIL 15 organizer self-update of is_active allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 15 self-update of is_active blocked: %s',
      case when sqlerrm like '%Not allowed to modify organizer account status%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    update public.organizers set approved_at = now() + interval '1 day' where id = v_org_a;
    v_log := v_log || E'\nFAIL 16 organizer self-update of approved_at allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 16 self-update of approved_at blocked: %s',
      case when sqlerrm like '%Not allowed to modify organizer account status%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    update public.organizers set rejected_at = now() where id = v_org_a;
    v_log := v_log || E'\nFAIL 17 organizer self-update of rejected_at allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 17 self-update of rejected_at blocked: %s',
      case when sqlerrm like '%Not allowed to modify organizer account status%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    update public.organizers set sub_expires_at = now() + interval '10 years' where id = v_org_a;
    v_log := v_log || E'\nFAIL 18 organizer self-update of sub_expires_at allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 18 self-update of sub_expires_at blocked: %s',
      case when sqlerrm like '%Not allowed to modify organizer account status%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- ── 4. active/inactive toggling WITHOUT subscription expiry (FR-05) ──────
  -- Org A has sub_expires_at 1 year in the PAST, yet is_active = true: must work!
  select * into r from public.repc_check_in_registration(v_ev_a, v_runner, 'T96-01');
  v_log := v_log || format(E'\n%s 19 active org with expired sub_expires_at passes REPC check-in: success=%s msg=%s',
    case when r.success and r.already_checked_in then 'ok  ' else 'FAIL' end, r.success, r.message);

  reset role;
  -- merch_collect_for_runner is internal-only since 063; invoke as owner with JWT claims
  perform set_config('request.jwt.claims', json_build_object(
    'sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('role', 'organizer', 'organizer_id', v_org_a)
  )::text, true);
  begin
    perform public.merch_collect_for_runner(v_ev_a, v_runner);
    v_log := v_log || E'\nok   20 active org with expired sub_expires_at passes merch_collect_for_runner';
  exception when others then
    v_log := v_log || format(E'\nFAIL 20 active org merch_collect_for_runner failed: %s', sqlerrm);
  end;

  -- Admin reads BOTH orgs (including encrypted bank columns) and deactivates Org A
  perform set_config('request.jwt.claims', json_build_object(
    'sub', v_admin_user, 'role', 'authenticated',
    'app_metadata', json_build_object('role', 'admin')
  )::text, true);
  set local role authenticated;

  select count(*) into v_n from public.organizers where id in (v_org_a, v_org_b);
  v_log := v_log || format(E'\n%s 21 admin reads all organizers: %s/2',
    case when v_n = 2 then 'ok  ' else 'FAIL' end, v_n);

  -- Deactivate Org A while giving it a FUTURE sub_expires_at: is_active=false must still block
  update public.organizers set is_active = false, sub_expires_at = now() + interval '1 year' where id = v_org_a;
  get diagnostics v_n = row_count;
  v_log := v_log || format(E'\n%s 22 admin toggles org A inactive: %s row',
    case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);

  -- Inactive org A can STILL read own profile (to render account-inactive screen)
  reset role;
  perform set_config('request.jwt.claims', json_build_object(
    'sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('role', 'organizer', 'organizer_id', v_org_a)
  )::text, true);
  set local role authenticated;

  select count(*) into v_n from public.organizers where id = v_org_a;
  v_log := v_log || format(E'\n%s 23 inactive org A still reads own profile: %s row',
    case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);

  select * into r from public.repc_check_in_registration(v_ev_a, v_runner, 'T96-01');
  v_log := v_log || format(E'\n%s 24 inactive org A (even with future sub_expires_at) blocked: success=%s msg=%s',
    case when not r.success and r.message = 'Organizer account is not active' then 'ok  ' else 'FAIL' end,
    r.success, r.message);

  reset role;
  perform set_config('request.jwt.claims', json_build_object(
    'sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('role', 'organizer', 'organizer_id', v_org_a)
  )::text, true);
  begin
    perform public.merch_collect_for_runner(v_ev_a, v_runner);
    v_log := v_log || E'\nFAIL 25 inactive org A merch_collect_for_runner allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 25 inactive org A merch_collect_for_runner blocked: %s',
      case when sqlerrm = 'Organizer account is not active' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- Admin still succeeds on inactive org A event, and can reactivate Org A with null sub_expires_at
  perform set_config('request.jwt.claims', json_build_object(
    'sub', v_admin_user, 'role', 'authenticated',
    'app_metadata', json_build_object('role', 'admin')
  )::text, true);
  set local role authenticated;

  select * into r from public.repc_check_in_registration(v_ev_a, v_runner, 'T96-01');
  v_log := v_log || format(E'\n%s 26 admin REPC check-in unaffected by inactive org: success=%s',
    case when r.success and r.already_checked_in then 'ok  ' else 'FAIL' end, r.success);

  update public.organizers set is_active = true, sub_expires_at = null where id = v_org_a;
  reset role;
  select (is_active and sub_expires_at is null) into v_ok
    from public.organizers where id = v_org_a;
  v_log := v_log || format(E'\n%s 27 admin reactivates org A with null sub_expires_at',
    case when v_ok then 'ok  ' else 'FAIL' end);

  -- Org A works again immediately after reactivation without any subscription
  perform set_config('request.jwt.claims', json_build_object(
    'sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('role', 'organizer', 'organizer_id', v_org_a)
  )::text, true);
  set local role authenticated;
  select * into r from public.repc_check_in_registration(v_ev_a, v_runner, 'T96-01');
  v_log := v_log || format(E'\n%s 28 reactivated org A with null sub_expires_at passes REPC check-in: success=%s',
    case when r.success and r.already_checked_in then 'ok  ' else 'FAIL' end, r.success);
  reset role;

  raise exception 'TEST REPORT 096 (all changes rolled back):%', v_log;
end
$test$;
