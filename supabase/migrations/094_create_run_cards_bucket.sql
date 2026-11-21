-- 094 — run-cards storage bucket (Strava-style share cards)
--
-- Public-read bucket for auto-saved share-card PNGs, path
-- {runner_id}/{run_log_id}.png. Runners may write only into their own
-- auth.uid folder. Bucket-level limits: 5 MB, PNG only.
-- Public read comes from the `public = true` bucket flag (same pattern
-- as 054 merch-images; no anon SELECT policy needed).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('run-cards', 'run-cards', true, 5242880, array['image/png'])
on conflict (id) do nothing;

create policy "runner inserts own run card" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'run-cards'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Upsert (upload with upsert: true) needs UPDATE, not just INSERT
-- (same reasoning as 069 for ic-documents).
create policy "runner updates own run card" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'run-cards'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'run-cards'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
