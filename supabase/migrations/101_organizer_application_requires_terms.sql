-- ── ORGANIZER APPLICATIONS MUST RECORD TERMS ACCEPTANCE (101) ───────────────
-- Follow-up to 096 (Track 1), from the CodeRabbit review of pelikat-api #30.
--
-- 096's "public can submit organizer application" insert policy only checks
-- the status columns, so a direct table-API insert (anon or authenticated)
-- could store an application without terms_accepted_at / terms_version. The
-- app's apply action (src/lib/actions/organizer.ts) inserts with the service
-- role and always sets both, so it is unaffected; this closes the direct
-- path. Existing rows are not touched.

drop policy if exists "public can submit organizer application" on public.organizers;
create policy "public can submit organizer application" on public.organizers
  for insert
  to anon, authenticated
  with check (
    is_active = false
    and approved_at is null
    and rejected_at is null
    and terms_accepted_at is not null
    and terms_version is not null
    and btrim(terms_version) <> ''
  );
