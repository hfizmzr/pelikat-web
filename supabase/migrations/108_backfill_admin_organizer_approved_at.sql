-- ── 108: BACKFILL approved_at FOR ADMIN-CREATED ORGANIZERS (UAT #2) ──────────
-- Admin-created organizers inserted by src/components/admin/organizer-form.tsx
-- omitted `approved_at`. When later deactivated (`is_active = false`), the
-- /admin/organizers page treated `is_active = false AND approved_at IS NULL
-- AND rejected_at IS NULL` as a pending public application.
--
-- Distinguish admin-created rows safely from public applications and rejected
-- rows:
--   - Exclude rows already approved (`approved_at IS NOT NULL`)
--   - Exclude rejected rows (`rejected_at IS NOT NULL`)
--   - Exclude public applications that accepted T&C (`terms_accepted_at IS NOT NULL`),
--     which also protects seeded rows like JB Ultras that intentionally keep
--     `approved_at IS NULL`.
--   - Only backfill when the row is currently active (`is_active = true`) OR
--     the immutable audit trigger (032) recorded its INSERT with
--     `is_active = true`. Public applications (RLS 029/096/101 and
--     src/lib/actions/organizer.ts) always insert with `is_active = false`, so
--     neither pre-096 nor post-096 pending applications are touched.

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
