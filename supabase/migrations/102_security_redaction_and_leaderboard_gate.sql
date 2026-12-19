-- ============================================================================
-- Migration 102: Redact encrypted organizer bank numbers & gate leaderboard
--
-- Fixes two security/requirement gaps surfaced during UC/FR/NFR testing:
--   1. NFR06 / PDPA: audit.redact_sensitive() (last replaced in 099) now also
--      strips bank_account_no_encrypted (added in 096).
--   2. FR-68 (UC15): public.leaderboard_virtual enforces events.results_published
--      at the SQL view layer so anon/runners cannot read unpublished virtual
--      rankings directly via PostgREST, while admins, the owning organizer,
--      and service_role retain preview/backend access.
-- ============================================================================

-- ── 1. audit.redact_sensitive(): add bank_account_no_encrypted ──────────────
create or replace function audit.redact_sensitive(p_json jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case
    when p_json is null then null
    when p_json ? 'full_name' then
      (p_json - array[
        'ic_encrypted','ic_document_path','ic_document_mime',
        'ic_document_uploaded_at','emergency_contact_name',
        'emergency_contact_phone','phone','dob',
        'representative_phone','representative_ic_encrypted',
        'representative_photo_path','representative_ic_photo_path',
        'shipping_address','bank_account_no_encrypted'
      ]::text[]) || jsonb_build_object('full_name', 'REDACTED')
    else
      p_json - array[
        'ic_encrypted','ic_document_path','ic_document_mime',
        'ic_document_uploaded_at','emergency_contact_name',
        'emergency_contact_phone','phone','dob',
        'representative_phone','representative_ic_encrypted',
        'representative_photo_path','representative_ic_photo_path',
        'shipping_address','bank_account_no_encrypted'
      ]::text[]
  end;
$$;

-- One-time backfill: scrub historical organizer audit rows written between
-- migrations 096 and 102 that still carry bank_account_no_encrypted.
update public.audit_log
   set old_data = audit.redact_sensitive(old_data),
       new_data = audit.redact_sensitive(new_data)
 where metadata->>'table' = 'organizers'
   and (
     (old_data is not null and old_data ? 'bank_account_no_encrypted')
     or (new_data is not null and new_data ? 'bank_account_no_encrypted')
   );

-- ── 2. public.leaderboard_virtual: enforce results_published gate (FR-68) ───
-- Stays definer-mode (security_invoker = false) so published leaderboards keep
-- aggregating across all runners' run_logs/registrations (see migration 069).
create or replace view public.leaderboard_virtual
with (security_invoker = false) as
  select
    case
      when lb.user_id = (select auth.uid()) then lb.name
      when lb.name is null or btrim(lb.name) = '' then 'Deleted User'
      when strpos(btrim(lb.name), ' ') = 0 then left(btrim(lb.name), 1) || '.'
      else split_part(btrim(lb.name), ' ', 1)
           || ' ' || left(split_part(btrim(lb.name), ' ', 2), 1) || '.'
    end as full_name,
    lb.runner_id, lb.gender, lb.event_id, lb.total_km,
    lb.rank, lb.category_id, lb.category_name
  from (
    select
      rp.full_name as name,
      rp.user_id as user_id,
      rp.id as runner_id,
      rp.gender,
      r.event_id,
      sum(rl.distance_km) as total_km,
      rank() over (partition by r.event_id order by sum(rl.distance_km) desc) as rank,
      r.category_id,
      rc.name as category_name
    from public.run_logs rl
    join public.runner_profiles rp on rp.id = rl.runner_id
    join public.registrations r on r.runner_id = rl.runner_id and r.event_id = rl.event_id
    join public.events e on e.id = r.event_id
    left join public.race_categories rc on rc.id = r.category_id
    where e.results_published = true
       or public.is_admin()
       or e.organizer_id = public.get_my_organizer_id()
       or coalesce(
         nullif(current_setting('request.jwt.claim.role', true), ''),
         nullif(
           case
             when nullif(current_setting('request.jwt.claims', true), '') ~ '^\{'
             then (current_setting('request.jwt.claims', true)::jsonb ->> 'role')
             else null
           end,
           ''
         ),
         current_setting('role', true)
       ) = 'service_role'
    group by rp.full_name, rp.user_id, rp.id, rp.gender, r.event_id, r.category_id, rc.name
  ) lb;

grant select on public.leaderboard_virtual to anon, authenticated;
revoke insert, update, delete, truncate, references, trigger
  on public.leaderboard_virtual from anon, authenticated;
