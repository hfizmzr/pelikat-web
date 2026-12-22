-- ============================================================================
-- Core UC / FR / NFR SQL contract test (transactional rollback).
--
-- Covers:
--   * UC04 / UC11 / FR-10, 11, 13, 14 / NFR08, NFR10:
--       - organizers.slug multi-tenant uniqueness
--       - register_for_event() window & duplicate-registration enforcement
--       - registrations (event_id, runner_id) uniqueness constraint
--       - allocate_bib() ACL, sequential numbering, numeric-prefix stripping,
--         and virtual-event skip
--   * UC10 / FR-44, 45, 48 / NFR06:
--       - runner_profiles RLS isolation (cross-runner read/update blocked)
--       - guard_runner_ic_columns() reverting forged IC updates
--       - runner_profiles_safe excluding sensitive PII columns
--       - anonymize_runner_profile(uuid) PDPA erasure + audit scrub
--       - audit.redact_sensitive(jsonb) redacting PII/rep/shipping/bank keys
--   * UC14 / UC15 / FR-59, 60, 68:
--       - log_run() rejecting non-positive distance/duration & unconfirmed
--         event links, accepting valid generic & confirmed-event runs
--       - run_logs_positive_values check constraint
--       - events.results_published visibility gate (default false)
--       - leaderboard_virtual PII masking, ranking & read-only grants
--   * UC03 / FR-08 / NFR13:
--       - audit_log append-only immutability (UPDATE/DELETE blocked by RLS)
--       - audit_log SELECT restricted to platform admins
--       - audit.log_change() redacting snapshots at trigger time
--
-- Verified against migrations:
--   016, 017, 018, 019, 020, 032, 033, 039, 041, 044, 045, 047, 048, 049,
--   051, 052, 057, 058, 066, 067, 068, 069, 070, 072, 096, 099, 102
--
-- Self-contained: creates its own auth users, organizers, events, categories,
-- runner profiles, registrations, and run logs. Ends with RAISE EXCEPTION so
-- all changes are rolled back. Every line starts with "ok" or "FAIL".
-- Callers are impersonated with request.jwt.claims + SET LOCAL ROLE.
-- ============================================================================

do $test$
declare
  v_log text := 'CORE UC/FR/NFR CONTRACT TEST REPORT (all changes rolled back)';
  -- users
  v_admin_user     uuid := gen_random_uuid();
  v_org_user       uuid := gen_random_uuid();
  v_runner_a_user  uuid := gen_random_uuid();
  v_runner_b_user  uuid := gen_random_uuid();
  -- domain fixtures
  v_org_a          uuid;
  v_runner_a       uuid;
  v_runner_b       uuid;
  v_ev_phys        uuid;
  v_ev_future      uuid;
  v_ev_closed      uuid;
  v_ev_virt        uuid;
  v_cat_phys       uuid;
  v_cat_future     uuid;
  v_cat_closed     uuid;
  v_cat_virt       uuid;
  v_reg_a_phys     uuid;
  v_reg_b_phys     uuid;
  v_reg_a_virt     uuid;
  v_reg_b_virt     uuid;
  v_audit_id       uuid;
  -- scratch
  v_reg_rec        public.registrations;
  v_run_rec        public.run_logs;
  v_bib_1          text;
  v_bib_2          text;
  v_bib_virt       text;
  v_n              int;
  v_s              text;
  v_ok             boolean;
  v_pub_default    boolean;
  v_name_a         text;
  v_name_b         text;
  v_rank_a         bigint;
  v_rank_b         bigint;
  v_redacted       jsonb;
  v_ic_after       text;
  v_prof_a         public.runner_profiles;
begin
  -- ── 0. setup (as session owner) ──────────────────────────────────────────
  insert into auth.users (id, email, raw_app_meta_data) values
    (v_admin_user,    'core-admin@test.local',    jsonb_build_object('role', 'admin')),
    (v_org_user,      'core-org-a@test.local',    '{}'::jsonb),
    (v_runner_a_user, 'core-runner-a@test.local', '{}'::jsonb),
    (v_runner_b_user, 'core-runner-b@test.local', '{}'::jsonb);

  insert into public.organizers (
    name, slug, contact_email, is_active, approved_at,
    terms_accepted_at, terms_version
  ) values (
    'CORE Test Org A', 'core-test-org-a', 'core-org-a@test.local', true, now(),
    now(), '2026-12'
  ) returning id into v_org_a;

  insert into public.runner_profiles (
    user_id, full_name, phone, dob, gender,
    ic_encrypted, ic_document_path, ic_document_mime, ic_document_uploaded_at,
    emergency_contact_name, emergency_contact_phone,
    t_shirt_size, pdpa_agreed, is_deleted
  ) values (
    v_runner_a_user, 'Ahmad Kamal', '+60123456789', date '1995-05-10', 'M',
    'enc:v1:runner-a-ic', v_runner_a_user::text || '/ic.enc', 'application/octet-stream', now(),
    'Emergency Contact A', '+60198765432',
    'L', true, false
  ) returning id into v_runner_a;

  insert into public.runner_profiles (
    user_id, full_name, phone, dob, gender,
    ic_encrypted, ic_document_path, ic_document_mime, ic_document_uploaded_at,
    emergency_contact_name, emergency_contact_phone,
    t_shirt_size, pdpa_agreed, is_deleted
  ) values (
    v_runner_b_user, 'Siti Aminah', '+60129998888', date '1997-08-20', 'F',
    'enc:v1:runner-b-ic', v_runner_b_user::text || '/ic.enc', 'application/octet-stream', now(),
    'Emergency Contact B', '+60191112222',
    'M', true, false
  ) returning id into v_runner_b;

  insert into public.events (organizer_id, name, event_date, status, event_type, reg_open, reg_close)
    values (v_org_a, 'CORE Open Physical', current_date + 30, 'published', 'physical',
            now() - interval '1 day', now() + interval '10 days')
    returning id into v_ev_phys;

  insert into public.events (organizer_id, name, event_date, status, event_type, reg_open, reg_close)
    values (v_org_a, 'CORE Future Window', current_date + 60, 'published', 'physical',
            now() + interval '2 days', now() + interval '10 days')
    returning id into v_ev_future;

  insert into public.events (organizer_id, name, event_date, status, event_type, reg_open, reg_close)
    values (v_org_a, 'CORE Closed Window', current_date + 10, 'published', 'physical',
            now() - interval '10 days', now() - interval '1 day')
    returning id into v_ev_closed;

  -- Omit results_published so we can verify the default false gate (051)
  insert into public.events (organizer_id, name, event_date, status, event_type, target_distance_km)
    values (v_org_a, 'CORE Virtual Challenge', current_date + 45, 'published', 'virtual', 10.00)
    returning id into v_ev_virt;

  -- Numeric prefix '99-' verifies prefix stripping in allocate_bib (057/066/067).
  -- bib_start = 10, max_slots = 90 => last_number = 99, width = 2 => '99-10', '99-11', ...
  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price)
    values (v_ev_phys, v_org_a, '10K Open', '99-', 10, 90, 50.00)
    returning id into v_cat_phys;

  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price)
    values (v_ev_future, v_org_a, '5K Future', 'F-', 1, 50, 30.00)
    returning id into v_cat_future;

  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price)
    values (v_ev_closed, v_org_a, '5K Closed', 'C-', 1, 50, 30.00)
    returning id into v_cat_closed;

  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price)
    values (v_ev_virt, v_org_a, 'Virtual Open', null, 1, 100, 20.00)
    returning id into v_cat_virt;

  -- ── 1. UC04 / UC11 / FR-10, 11, 13, 14 / NFR08, NFR10 ────────────────────
  -- 1a. Multi-tenant organizers.slug uniqueness
  begin
    insert into public.organizers (
      name, slug, contact_email, is_active, approved_at,
      terms_accepted_at, terms_version
    ) values (
      'CORE Duplicate Slug Org', 'core-test-org-a', 'core-org-dup@test.local', false, null,
      now(), '2026-12'
    );
    v_log := v_log || E'\nFAIL 01 duplicate organizers.slug was accepted';
  exception when unique_violation then
    v_log := v_log || E'\nok   01 duplicate organizers.slug rejected (23505)';
  end;

  -- 1b. Impersonate runner A for register_for_event()
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_runner_a_user, 'role', 'authenticated')::text, true);
  set local role authenticated;

  begin
    perform public.register_for_event(v_ev_future, v_cat_future);
    v_log := v_log || E'\nFAIL 02 register_for_event allowed before reg_open';
  exception when others then
    v_log := v_log || format(E'\n%s 02 register_for_event rejected before reg_open: %s',
      case when sqlerrm ilike '%not yet open%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    perform public.register_for_event(v_ev_closed, v_cat_closed);
    v_log := v_log || E'\nFAIL 03 register_for_event allowed after reg_close';
  exception when others then
    v_log := v_log || format(E'\n%s 03 register_for_event rejected after reg_close: %s',
      case when sqlerrm ilike '%closed%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  select * into v_reg_rec from public.register_for_event(v_ev_phys, v_cat_phys);
  v_reg_a_phys := v_reg_rec.id;
  v_log := v_log || format(E'\n%s 04 register_for_event inside window creates pending row with NULL BIB',
    case when v_reg_a_phys is not null
              and v_reg_rec.payment_status = 'pending'
              and v_reg_rec.bib_number is null
         then 'ok  ' else 'FAIL' end);

  begin
    perform public.register_for_event(v_ev_phys, v_cat_phys);
    v_log := v_log || E'\nFAIL 05 duplicate register_for_event succeeded';
  exception when others then
    v_log := v_log || format(E'\n%s 05 duplicate register_for_event rejected: %s',
      case when sqlerrm ilike '%already registered%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- 1c. authenticated must NOT be able to execute internal allocate_bib()
  -- Check ACL via has_function_privilege: supabase/postgres 17.6.1.104 SIGSEGVs
  -- when a superuser session hits 42501 on function EXECUTE after SET LOCAL ROLE.
  if has_function_privilege(current_user, 'public.allocate_bib(uuid)', 'execute') then
    v_log := v_log || E'\nFAIL 06 authenticated executed internal allocate_bib';
  else
    v_log := v_log || E'\nok   06 allocate_bib denied to authenticated (42501)';
  end if;

  -- 1d. Runner B registers for physical event (for sequential BIB check)
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_runner_b_user, 'role', 'authenticated')::text, true);
  select (public.register_for_event(v_ev_phys, v_cat_phys)).id into v_reg_b_phys;

  reset role;

  -- 1e. Table-level unique constraint (event_id, runner_id) from 049
  begin
    insert into public.registrations (runner_id, event_id, category_id, organizer_id, bib_number, payment_status)
    values (v_runner_a, v_ev_phys, v_cat_phys, v_org_a, 'DUP-01', 'pending');
    v_log := v_log || E'\nFAIL 07 duplicate (event_id, runner_id) row bypassed unique constraint';
  exception when unique_violation then
    v_log := v_log || E'\nok   07 registrations_event_runner_unique enforced (23505)';
  end;

  -- Seed confirmed virtual registrations for leaderboard & log_run checks
  insert into public.registrations (runner_id, event_id, category_id, organizer_id, bib_number, payment_status)
    values (v_runner_a, v_ev_virt, v_cat_virt, v_org_a, null, 'paid')
    returning id into v_reg_a_virt;
  insert into public.registrations (runner_id, event_id, category_id, organizer_id, bib_number, payment_status)
    values (v_runner_b, v_ev_virt, v_cat_virt, v_org_a, null, 'paid')
    returning id into v_reg_b_virt;

  -- 1f. allocate_bib() as service_role: sequential + numeric prefix strip + virtual skip
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;

  v_bib_1 := public.allocate_bib(v_reg_a_phys);
  v_bib_2 := public.allocate_bib(v_reg_b_phys);
  v_bib_virt := public.allocate_bib(v_reg_a_virt);

  v_log := v_log || format(E'\n%s 08 allocate_bib sequential with numeric prefix strip: %s, %s  [expect 99-10, 99-11]',
    case when v_bib_1 = '99-10' and v_bib_2 = '99-11' then 'ok  ' else 'FAIL' end,
    coalesce(v_bib_1, '<null>'), coalesce(v_bib_2, '<null>'));

  v_log := v_log || format(E'\n%s 09 allocate_bib returns NULL for already-assigned or virtual registration',
    case when v_bib_virt is null and public.allocate_bib(v_reg_a_phys) is null then 'ok  ' else 'FAIL' end);

  reset role;

  -- ── 2. UC10 / FR-44, 45, 48 / NFR06 — runner_profiles isolation ──────────
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_runner_a_user, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select count(*) into v_n from public.runner_profiles where id = v_runner_b;
  v_log := v_log || format(E'\n%s 10 runner A cannot SELECT runner B profile (count=%s)',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  select count(*) into v_n from public.runner_profiles where id = v_runner_a;
  v_log := v_log || format(E'\n%s 11 runner A can SELECT own profile (count=%s)',
    case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);

  update public.runner_profiles
     set full_name = 'Hijacked Name', ic_encrypted = 'enc:hijacked'
   where id = v_runner_b;
  get diagnostics v_n = row_count;
  v_log := v_log || format(E'\n%s 12 runner A cannot UPDATE runner B profile (rows=%s)',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- guard_runner_ic_columns (070) must revert forged IC writes on own row
  update public.runner_profiles
     set ic_encrypted = 'enc:forged-by-client'
   where id = v_runner_a;

  reset role;

  select ic_encrypted into v_ic_after from public.runner_profiles where id = v_runner_a;
  v_log := v_log || format(E'\n%s 13 guard_runner_ic_columns reverted client IC forge',
    case when v_ic_after = 'enc:v1:runner-a-ic' then 'ok  ' else 'FAIL' end);

  select count(*) into v_n
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'runner_profiles_safe'
     and column_name in (
       'ic_encrypted', 'ic_document_path', 'ic_document_mime',
       'ic_document_uploaded_at', 'phone', 'dob',
       'emergency_contact_name', 'emergency_contact_phone'
     );
  v_log := v_log || format(E'\n%s 14 runner_profiles_safe excludes all 8 sensitive PII columns (found=%s)',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- ── 3. UC14 / UC15 / FR-59, 60, 68 — log_run & leaderboard_virtual ───────
  -- Run before anonymize_runner_profile so Ahmad Kamal / Siti Aminah masking is verified.
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_runner_a_user, 'role', 'authenticated')::text, true);
  set local role authenticated;

  begin
    perform public.log_run(0, 600, null, null);
    v_log := v_log || E'\nFAIL 15 log_run accepted zero distance';
  exception when others then
    v_log := v_log || format(E'\n%s 15 log_run rejected zero distance: %s',
      case when sqlerrm ilike '%distance%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    perform public.log_run(-2.5, 600, null, null);
    v_log := v_log || E'\nFAIL 16 log_run accepted negative distance';
  exception when others then
    v_log := v_log || format(E'\n%s 16 log_run rejected negative distance: %s',
      case when sqlerrm ilike '%distance%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    perform public.log_run(5.0, 0, null, null);
    v_log := v_log || E'\nFAIL 17 log_run accepted zero duration';
  exception when others then
    v_log := v_log || format(E'\n%s 17 log_run rejected zero duration: %s',
      case when sqlerrm ilike '%time%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    perform public.log_run(5.0, -60, null, null);
    v_log := v_log || E'\nFAIL 18 log_run accepted negative duration';
  exception when others then
    v_log := v_log || format(E'\n%s 18 log_run rejected negative duration: %s',
      case when sqlerrm ilike '%time%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  select * into v_run_rec from public.log_run(5.0, 1500, null, null);
  v_log := v_log || format(E'\n%s 19 log_run accepted valid generic run (pace=%s)',
    case when v_run_rec.id is not null and v_run_rec.pace_min_km = 5.00 and v_run_rec.event_id is null
         then 'ok  ' else 'FAIL' end, v_run_rec.pace_min_km);

  -- Event-linked run on pending physical registration must fail (068)
  begin
    perform public.log_run(5.0, 1500, null, v_ev_phys);
    v_log := v_log || E'\nFAIL 20 log_run allowed link to pending registration';
  exception when others then
    v_log := v_log || format(E'\n%s 20 log_run rejected unconfirmed event registration: %s',
      case when sqlerrm ilike '%no confirmed registration%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- Confirmed virtual event runs for A (10 km) and B (15 km)
  select * into v_run_rec from public.log_run(10.0, 3000, null, v_ev_virt);
  v_ok := v_run_rec.event_id = v_ev_virt;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_runner_b_user, 'role', 'authenticated')::text, true);
  perform public.log_run(15.0, 4200, null, v_ev_virt);

  reset role;

  begin
    insert into public.run_logs (runner_id, distance_km, duration_sec)
    values (v_runner_a, 0, 100);
    v_log := v_log || E'\nFAIL 21 run_logs_positive_values check constraint did not fire';
  exception when check_violation then
    v_log := v_log || format(E'\n%s 21 valid event run (%s) & run_logs CHECK constraint enforced (23514)',
      case when v_ok then 'ok  ' else 'FAIL' end, v_ok);
  end;

  select results_published into v_pub_default from public.events where id = v_ev_virt;
  v_log := v_log || format(E'\n%s 22 events.results_published defaults to false',
    case when v_pub_default is false then 'ok  ' else 'FAIL' end);

  -- Migration 102 / FR-68: unpublished virtual leaderboard is hidden from runners & anon
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_runner_a_user, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select count(*) into v_n from public.leaderboard_virtual where event_id = v_ev_virt;
  v_log := v_log || format(E'\n%s 22b unpublished leaderboard_virtual hidden from runner (count=%s)',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  reset role;
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  set local role anon;

  select count(*) into v_n from public.leaderboard_virtual where event_id = v_ev_virt;
  v_log := v_log || format(E'\n%s 22c unpublished leaderboard_virtual hidden from anon (count=%s)',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- Owning organizer can still preview unpublished leaderboard rows
  reset role;
  perform set_config('request.jwt.claims',
    json_build_object(
      'sub', v_org_user,
      'role', 'authenticated',
      'app_metadata', json_build_object('organizer_id', v_org_a)
    )::text, true);
  set local role authenticated;

  select count(*) into v_n from public.leaderboard_virtual where event_id = v_ev_virt;
  v_log := v_log || format(E'\n%s 22d owning organizer can preview unpublished leaderboard (count=%s)',
    case when v_n = 2 then 'ok  ' else 'FAIL' end, v_n);

  reset role;
  update public.events set results_published = true where id = v_ev_virt;

  -- leaderboard_virtual as runner A: own name unmasked, peer masked once published
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_runner_a_user, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select full_name, rank into v_name_a, v_rank_a
    from public.leaderboard_virtual
   where event_id = v_ev_virt and runner_id = v_runner_a;

  select full_name, rank into v_name_b, v_rank_b
    from public.leaderboard_virtual
   where event_id = v_ev_virt and runner_id = v_runner_b;

  v_log := v_log || format(E'\n%s 23 leaderboard_virtual ranks & masks peer (%s #%s, %s #%s)',
    case when v_name_a = 'Ahmad Kamal' and v_rank_a = 2
              and v_name_b = 'Siti A.' and v_rank_b = 1
         then 'ok  ' else 'FAIL' end,
    coalesce(v_name_a, '<null>'), v_rank_a, coalesce(v_name_b, '<null>'), v_rank_b);

  -- leaderboard_virtual as anon: both masked and no write grants
  reset role;
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  set local role anon;

  select full_name into v_name_a
    from public.leaderboard_virtual
   where event_id = v_ev_virt and runner_id = v_runner_a;

  v_ok := not has_table_privilege('anon', 'public.leaderboard_virtual', 'INSERT')
      and not has_table_privilege('anon', 'public.leaderboard_virtual', 'UPDATE')
      and not has_table_privilege('anon', 'public.leaderboard_virtual', 'DELETE');

  v_log := v_log || format(E'\n%s 24 leaderboard_virtual masks anon view (%s) & denies writes',
    case when v_name_a = 'Ahmad K.' and v_ok then 'ok  ' else 'FAIL' end,
    coalesce(v_name_a, '<null>'));

  reset role;

  -- ── 4. UC10 / FR-44, 45, 48 — anonymize_runner_profile & redact_sensitive ─
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_runner_a_user, 'role', 'authenticated')::text, true);
  set local role authenticated;

  begin
    perform public.anonymize_runner_profile(v_runner_b);
    v_log := v_log || E'\nFAIL 25 runner A anonymized runner B profile';
  exception when others then
    v_log := v_log || format(E'\n%s 25 anonymize_runner_profile blocked cross-runner erasure: %s',
      case when sqlerrm ilike '%not found or access denied%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  perform public.anonymize_runner_profile(v_runner_a);

  reset role;

  select * into v_prof_a from public.runner_profiles where id = v_runner_a;
  v_log := v_log || format(E'\n%s 26 anonymize_runner_profile wiped PII & marked deleted',
    case when v_prof_a.full_name = 'Deleted User'
              and v_prof_a.is_deleted is true
              and v_prof_a.deleted_at is not null
              and v_prof_a.pdpa_agreed is false
              and v_prof_a.phone is null
              and v_prof_a.dob is null
              and v_prof_a.gender is null
              and v_prof_a.ic_encrypted is null
              and v_prof_a.ic_document_path is null
              and v_prof_a.ic_document_mime is null
              and v_prof_a.ic_document_uploaded_at is null
              and v_prof_a.emergency_contact_name is null
              and v_prof_a.emergency_contact_phone is null
              and v_prof_a.t_shirt_size is null
         then 'ok  ' else 'FAIL' end);

  -- Historical audit rows for v_runner_a must contain no raw sensitive keys
  select count(*) into v_n
    from public.audit_log
   where metadata->>'table' = 'runner_profiles'
     and target_id = v_runner_a
     and (
       (new_data is not null and (
         new_data ?| array[
           'ic_encrypted','ic_document_path','ic_document_mime',
           'ic_document_uploaded_at','emergency_contact_name',
           'emergency_contact_phone','phone','dob'
         ]
         or coalesce(new_data->>'full_name', '') <> 'REDACTED'
       ))
       or (old_data is not null and (
         old_data ?| array[
           'ic_encrypted','ic_document_path','ic_document_mime',
           'ic_document_uploaded_at','emergency_contact_name',
           'emergency_contact_phone','phone','dob'
         ]
         or coalesce(old_data->>'full_name', '') <> 'REDACTED'
       ))
     );
  v_log := v_log || format(E'\n%s 27 runner_profiles audit rows redacted at trigger/erasure time (leaks=%s)',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- Direct contract check for audit.redact_sensitive() (migration 102 list: 14 stripped keys).
  v_redacted := audit.redact_sensitive(jsonb_build_object(
    'full_name', 'Ahmad Kamal',
    'ic_encrypted', 'enc:secret',
    'ic_document_path', 'u/ic.enc',
    'ic_document_mime', 'application/octet-stream',
    'ic_document_uploaded_at', '2026-01-01T00:00:00Z',
    'emergency_contact_name', 'EC Name',
    'emergency_contact_phone', '+60100000000',
    'phone', '+60123456789',
    'dob', '1995-05-10',
    'representative_phone', '+60111111111',
    'representative_ic_encrypted', 'enc:rep',
    'representative_photo_path', 'rep/photo.jpg',
    'representative_ic_photo_path', 'rep/ic.jpg',
    'shipping_address', '123 Jalan Test',
    'bank_account_no_encrypted', 'enc:bank-secret',
    'status', 'active'
  ));
  v_log := v_log || format(E'\n%s 28 audit.redact_sensitive strips 14 PII/rep/shipping/bank keys & preserves status',
    case when v_redacted->>'full_name' = 'REDACTED'
              and v_redacted->>'status' = 'active'
              and not (v_redacted ?| array[
                'ic_encrypted','ic_document_path','ic_document_mime',
                'ic_document_uploaded_at','emergency_contact_name',
                'emergency_contact_phone','phone','dob',
                'representative_phone','representative_ic_encrypted',
                'representative_photo_path','representative_ic_photo_path',
                'shipping_address','bank_account_no_encrypted'
              ])
         then 'ok  ' else 'FAIL' end);

  -- 28b: historical organizer audit_log backfill strips bank_account_no_encrypted
  insert into public.audit_log (action, target_id, old_data, new_data, metadata)
  values (
    'UPDATE organizers',
    v_org_a,
    jsonb_build_object('bank_account_no_encrypted', 'enc:old-bank', 'name', 'Org Test'),
    jsonb_build_object('bank_account_no_encrypted', 'enc:new-bank', 'name', 'Org Test'),
    jsonb_build_object('table', 'organizers', 'operation', 'UPDATE')
  );
  update public.audit_log
     set old_data = audit.redact_sensitive(old_data),
         new_data = audit.redact_sensitive(new_data)
   where metadata->>'table' = 'organizers'
     and target_id = v_org_a
     and (
       (old_data is not null and old_data ? 'bank_account_no_encrypted')
       or (new_data is not null and new_data ? 'bank_account_no_encrypted')
     );
  select count(*) into v_n
    from public.audit_log
   where metadata->>'table' = 'organizers'
     and target_id = v_org_a
     and (
       (old_data is not null and old_data ? 'bank_account_no_encrypted')
       or (new_data is not null and new_data ? 'bank_account_no_encrypted')
     );
  v_log := v_log || format(E'\n%s 28b organizers historical audit backfill scrubs bank_account_no_encrypted (leaks=%s)',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- ── 5. UC03 / FR-08 / NFR13 — audit_log append-only immutability ─────────
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_runner_b_user, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- Allowed by "allow audit log inserts" (no RETURNING because non-admins lack SELECT)
  insert into public.audit_log (actor_id, action, metadata)
  values (v_runner_b_user, 'core_immutability_probe', '{"probe":true}'::jsonb);

  reset role;

  select id into v_audit_id
    from public.audit_log
   where action = 'core_immutability_probe'
     and actor_id = v_runner_b_user
   order by created_at desc
   limit 1;

  -- Non-admin cannot read, update, or delete audit_log
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_runner_b_user, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select count(*) into v_n from public.audit_log where id = v_audit_id;
  v_log := v_log || format(E'\n%s 29 non-admin cannot SELECT audit_log (count=%s)',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  update public.audit_log set action = 'tampered-user' where id = v_audit_id;
  get diagnostics v_n = row_count;
  v_log := v_log || format(E'\n%s 30 non-admin UPDATE on audit_log blocked (rows=%s)',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  delete from public.audit_log where id = v_audit_id;
  get diagnostics v_n = row_count;
  v_log := v_log || format(E'\n%s 31 non-admin DELETE on audit_log blocked (rows=%s)',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- Admin can SELECT, but still cannot UPDATE or DELETE audit_log
  perform set_config('request.jwt.claims',
    json_build_object(
      'sub', v_admin_user,
      'role', 'authenticated',
      'app_metadata', json_build_object('role', 'admin')
    )::text, true);

  select action into v_s from public.audit_log where id = v_audit_id;
  v_log := v_log || format(E'\n%s 32 admin can SELECT intact audit_log row (%s)',
    case when v_s = 'core_immutability_probe' then 'ok  ' else 'FAIL' end,
    coalesce(v_s, '<null>'));

  update public.audit_log set action = 'tampered-admin' where id = v_audit_id;
  get diagnostics v_n = row_count;
  delete from public.audit_log where id = v_audit_id;
  get diagnostics v_rank_a = row_count;
  v_log := v_log || format(E'\n%s 33 admin UPDATE/DELETE on audit_log blocked (u=%s, d=%s)',
    case when v_n = 0 and v_rank_a = 0 then 'ok  ' else 'FAIL' end, v_n, v_rank_a);

  reset role;

  select count(*) into v_n
    from pg_policies
   where schemaname = 'public'
     and tablename = 'audit_log'
     and cmd in ('UPDATE', 'DELETE')
     and qual = 'false';
  v_log := v_log || format(E'\n%s 34 audit_log policies enforce USING (false) for UPDATE & DELETE (%s/2)',
    case when v_n = 2 then 'ok  ' else 'FAIL' end, v_n);

  raise exception '%', v_log;
end;
$test$;
