-- ── PHOTO MANAGER: COUNT PHOTOS, NOT BIB TAGS ──
-- photo_tags has one row per bib found, so a photo with three runners counted
-- as three. get_event_photo_summary() now also returns "photos" (distinct
-- uploads), and each batch's count is its number of photos. The other counts
-- stay per tag. Safe to run again.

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
      count(distinct coalesce(storage_path, id::text))::int as photos,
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
      count(distinct coalesce(storage_path, id::text))::int as count,
      max(created_at) as created_at
    from public.photo_tags
    where event_id = p_event_id
      and batch_id is not null
    group by batch_id
    order by max(created_at) desc nulls last
    limit 100
  )
  select jsonb_build_object(
    'photos', c.photos,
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
