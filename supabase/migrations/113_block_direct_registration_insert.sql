-- ============================================================================
-- Migration 113: Registrations are only created through the database functions
--
-- The insert policy "runner creates own registrations" (019, 027) checks the
-- runner, event and category, but not payment_status, bib_number or
-- checked_in, so it would let a runner insert an entry already marked 'paid'.
--
-- Today such an insert fails only by accident: this policy reads
-- race_categories, whose own policy reads registrations, and Postgres stops
-- with "infinite recursion detected in policy". Any later change that removes
-- that loop would open the gap. This closes it on purpose.
--
-- Nothing needs the policy: register_for_event (107) and
-- organizer_add_complimentary_registrations (066) are SECURITY DEFINER, and
-- the admin API uses the service role. Drop it, and take away the table
-- privilege too, so a later policy cannot open this path again by accident.
-- ============================================================================

drop policy if exists "runner creates own registrations" on public.registrations;

revoke insert on table public.registrations from public, anon, authenticated;

-- ── ROLLBACK REFERENCE ──────────────────────────────────────────────────────
-- grant insert on table public.registrations to authenticated;
-- then recreate the policy from migration 027 (this restores the risk above).
