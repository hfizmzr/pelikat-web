-- ── ORGANIZER PHOTO MANAGER: INDEXES, RLS INITPLAN & SUMMARY RPC ──
-- Speeds up /organizer/events/[id]/photos and background AI photo tag writes:
-- 1. Adds composite & FK indexes on photo_tags, events, registrations, and photo_batch_items.
-- 2. Wraps RLS helper calls in (select ...) initPlans and adds `to authenticated`.
-- 3. Adds get_event_photo_summary() to replace 7 photo_tags queries with 1 indexed RPC.

-- ── 1. INDEXES ───────────────────────────────────────────────────────
create index if not exists photo_tags_event_status_created_idx
  on public.photo_tags (event_id, status, created_at desc);

create index if not exists photo_tags_event_batch_status_created_idx
  on public.photo_tags (event_id, batch_id, status, created_at desc)
  where batch_id is not null;

-- Non-partial index (photo_tags_unique_photo_bib has WHERE bib_number IS NOT NULL)
create index if not exists photo_tags_event_storage_path_idx
  on public.photo_tags (event_id, storage_path);

create index if not exists photo_tags_storage_path_runner_idx
  on public.photo_tags (storage_path, runner_id)
  where status in ('auto', 'confirmed');

create index if not exists photo_tags_organizer_id_idx
  on public.photo_tags (organizer_id);

create index if not exists events_organizer_id_idx
  on public.events (organizer_id);

create index if not exists registrations_runner_event_idx
  on public.registrations (runner_id, event_id);

create index if not exists photo_batch_items_event_id_idx
  on public.photo_batch_items (event_id);

-- ── 2. RLS INITPLAN OPTIMIZATION ─────────────────────────────────────
drop policy if exists "organizer sees own event photos" on public.photo_tags;
create policy "organizer sees own event photos" on public.photo_tags
  for select to authenticated
  using (
    event_id in (
      select id from public.events where organizer_id = (select public.get_my_organizer_id())
    )
  );

drop policy if exists "runner sees own photos" on public.photo_tags;
create policy "runner sees own photos" on public.photo_tags
  for select to authenticated
  using (
    runner_id = (select public.my_runner_id())
    and status in ('auto', 'confirmed')
  );

drop policy if exists "organizer reads own event photo batches" on public.photo_batches;
create policy "organizer reads own event photo batches" on public.photo_batches
  for select to authenticated
  using (
    event_id in (
      select id from public.events where organizer_id = (select public.get_my_organizer_id())
    )
  );

drop policy if exists "runner reads tagged race photos" on storage.objects;
create policy "runner reads tagged race photos" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'race-photos'
    and exists (
      select 1
      from public.photo_tags pt
      where pt.storage_path = storage.objects.name
        and pt.status in ('auto', 'confirmed')
        and pt.runner_id = (select public.my_runner_id())
    )
  );

create or replace function public.organizer_can_read_runner_profile(runner_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.registrations r
    join public.events e on e.id = r.event_id
    where r.runner_id = runner_profile_id
      and e.organizer_id = (select public.get_my_organizer_id())
  )
$$;

-- ── 3. SINGLE-QUERY SUMMARY RPC ──────────────────────────────────────
-- Security invoker enforces caller RLS on public.photo_tags.
create or replace function public.get_event_photo_summary(
  p_event_id uuid,
  p_batch_id uuid default null
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with counts as (
    select
      count(*)::int as total,
      count(*) filter (where status = 'auto')::int as auto,
      count(*) filter (where status = 'review')::int as review,
      count(*) filter (where status = 'confirmed')::int as confirmed,
      count(*) filter (where status = 'discarded')::int as discarded
    from public.photo_tags
    where event_id = p_event_id
      and (p_batch_id is null or batch_id = p_batch_id)
  ),
  batches as (
    select
      batch_id as id,
      count(*)::int as count,
      max(created_at) as created_at
    from public.photo_tags
    where event_id = p_event_id
      and batch_id is not null
    group by batch_id
    order by max(created_at) desc nulls last
    limit 100
  )
  select jsonb_build_object(
    'total', c.total,
    'auto', c.auto,
    'review', c.review,
    'confirmed', c.confirmed,
    'discarded', c.discarded,
    'batches', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', b.id,
            'count', b.count,
            'created_at', b.created_at
          )
          order by b.created_at desc nulls last
        )
        from batches b
      ),
      '[]'::jsonb
    )
  )
  from counts c;
$$;

revoke execute on function public.get_event_photo_summary(uuid, uuid) from public, anon;
grant execute on function public.get_event_photo_summary(uuid, uuid) to authenticated;
