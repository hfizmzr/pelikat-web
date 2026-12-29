-- ============================================================================
-- Migration 114: Registrations are only changed through the database functions
--
-- Update: the policy "organizer updates event registrations" (019) only checks
-- who owns the entry. Through the Data API an organizer could set any column:
-- mark an unpaid entry 'paid', undo a refund, change a BIB, or flip checked_in
-- without a collection record or a shirt being counted.
--
-- Delete: the policy "runners can cancel own registration" (036, 110) let a
-- runner delete a pending or waived entry directly, without the
-- 'registration_cancelled' audit entry that cancel_registration writes.
--
-- Nothing needs either policy: payment (confirm_payment, apply_payment_refund,
-- confirm_free_registration), BIB (allocate_bib), check-in
-- (repc_check_in_core), guest claiming (claim_guest_registrations) and
-- cancelling (cancel_registration) are all SECURITY DEFINER, and the admin API
-- uses the service role. Drop both, and take away the table privileges too, as
-- 113 does for inserts.
-- ============================================================================

drop policy if exists "organizer updates event registrations" on public.registrations;
drop policy if exists "runners can cancel own registration" on public.registrations;

revoke update, delete on table public.registrations from public, anon, authenticated;

-- ── ROLLBACK REFERENCE ──────────────────────────────────────────────────────
-- grant update, delete on table public.registrations to authenticated;
-- create policy "organizer updates event registrations" on public.registrations
--   for update using (organizer_id = public.get_my_organizer_id());
-- then recreate "runners can cancel own registration" from migration 110.
