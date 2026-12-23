-- ============================================================================
-- Migration 108 flow test: backfill approved_at for admin-created organizers
-- ONLY — never real pending applications, seeded pending apps, or rejected.
--
-- Self-contained. Run in the Supabase SQL editor. One DO block that ends with
-- RAISE EXCEPTION, so everything is rolled back. Every line starts with
-- "ok" or "FAIL".
-- ============================================================================

do $test$
declare
  v_log text := '';
  v_admin_active uuid;
  v_admin_deactivated uuid;
  v_pending_post096 uuid;
  v_pending_pre096 uuid;
  v_seed_pending_active uuid;
  v_rejected uuid;
  v_already_approved uuid;
  v_orig_approved timestamptz := now() - interval '90 days';
  v_ts timestamptz;
begin
  -- 1. Admin-created, still active, no approved_at, no terms_accepted_at
  insert into public.organizers (name, slug, contact_email, is_active, approved_at, rejected_at, terms_accepted_at)
  values ('T108 Admin Active', 't108-admin-active', 't108-1@test.local', true, null, null, null)
  returning id into v_admin_active;

  -- 2. Admin-created (inserted is_active=true -> audit_log INSERT has true), then deactivated
  insert into public.organizers (name, slug, contact_email, is_active, approved_at, rejected_at, terms_accepted_at)
  values ('T108 Admin Deactivated', 't108-admin-deactivated', 't108-2@test.local', true, null, null, null)
  returning id into v_admin_deactivated;
  update public.organizers set is_active = false where id = v_admin_deactivated;

  -- 3. Post-096 real pending application (is_active=false, terms_accepted_at set)
  insert into public.organizers (name, slug, contact_email, is_active, approved_at, rejected_at, terms_accepted_at, terms_version)
  values ('T108 Pending Post096', 't108-pending-post096', 't108-3@test.local', false, null, null, now(), '2026-12-08-v1')
  returning id into v_pending_post096;

  -- 4. Pre-096 real pending application (is_active=false at INSERT, no terms)
  insert into public.organizers (name, slug, contact_email, is_active, approved_at, rejected_at, terms_accepted_at)
  values ('T108 Pending Pre096', 't108-pending-pre096', 't108-4@test.local', false, null, null, null)
  returning id into v_pending_pre096;

  -- 5. Seed-like row (JB Ultras shape: is_active=true, approved_at=null, terms_accepted_at set)
  insert into public.organizers (name, slug, contact_email, is_active, approved_at, rejected_at, terms_accepted_at, terms_version)
  values ('T108 Seed Pending', 't108-seed-pending', 't108-5@test.local', true, null, null, now(), '2026-12-08-v1')
  returning id into v_seed_pending_active;

  -- 6. Rejected organizer
  insert into public.organizers (name, slug, contact_email, is_active, approved_at, rejected_at, terms_accepted_at)
  values ('T108 Rejected', 't108-rejected', 't108-6@test.local', false, null, now() - interval '5 days', null)
  returning id into v_rejected;

  -- 7. Already approved organizer
  insert into public.organizers (name, slug, contact_email, is_active, approved_at, rejected_at, terms_accepted_at)
  values ('T108 Already Approved', 't108-already-approved', 't108-7@test.local', true, v_orig_approved, null, null)
  returning id into v_already_approved;

  -- Run the exact migration 108 backfill SQL
  update public.organizers o
  set approved_at = coalesce(o.created_at, now())
  where o.approved_at is null
    and o.rejected_at is null
    and o.terms_accepted_at is null
    and (
      o.is_active = true
      or exists (
        select 1
        from public.audit_log a
        where a.target_id = o.id
          and a.action = 'INSERT organizers'
          and coalesce((a.new_data ->> 'is_active')::boolean, false) = true
      )
    );

  select approved_at into v_ts from public.organizers where id = v_admin_active;
  v_log := v_log || format(E'\n%s 01 admin active backfilled: %s', case when v_ts is not null then 'ok  ' else 'FAIL' end, v_ts);

  select approved_at into v_ts from public.organizers where id = v_admin_deactivated;
  v_log := v_log || format(E'\n%s 02 admin deactivated backfilled: %s', case when v_ts is not null then 'ok  ' else 'FAIL' end, v_ts);

  select approved_at into v_ts from public.organizers where id = v_pending_post096;
  v_log := v_log || format(E'\n%s 03 post-096 pending untouched: %s', case when v_ts is null then 'ok  ' else 'FAIL' end, v_ts);

  select approved_at into v_ts from public.organizers where id = v_pending_pre096;
  v_log := v_log || format(E'\n%s 04 pre-096 pending untouched: %s', case when v_ts is null then 'ok  ' else 'FAIL' end, v_ts);

  select approved_at into v_ts from public.organizers where id = v_seed_pending_active;
  v_log := v_log || format(E'\n%s 05 seed pending with terms untouched: %s', case when v_ts is null then 'ok  ' else 'FAIL' end, v_ts);

  select approved_at into v_ts from public.organizers where id = v_rejected;
  v_log := v_log || format(E'\n%s 06 rejected untouched: %s', case when v_ts is null then 'ok  ' else 'FAIL' end, v_ts);

  select approved_at into v_ts from public.organizers where id = v_already_approved;
  v_log := v_log || format(E'\n%s 07 already approved preserved: %s', case when v_ts = v_orig_approved then 'ok  ' else 'FAIL' end, v_ts);

  raise exception 'TEST REPORT 108 (all changes rolled back):%', v_log;
end
$test$;
