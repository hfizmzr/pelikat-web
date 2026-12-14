-- ── TRACK 5: WATERMARKED PHOTOS, HD UNLOCK BUNDLES & OWNERSHIP (100) ──────────
-- Spec: docs/2026-12-14-track-5-watermarked-photos-bundles-ownership-spec.md
--
--  1. Storage: race-photos becomes the private originals tier (runner read
--     policy dropped; uploads limited to organizers/admins). New private
--     race-photos-watermarked bucket holds the copies runners see.
--  2. event_photos: one row per photo (owner, watermark state, paths), created
--     by enqueue_photo_batch. photo_tags keeps joining on (event_id, storage_path).
--  3. Ownership: organizer / pelikat / third_party, chosen per upload batch.
--     Pelikat-owned batches need an admin uploader (checked against auth.users).
--  4. HD pricing per (event, seller) pool: event_photo_pricing (single price)
--     and event_photo_bundles (N-photo packs, or "all my photos").
--  5. photo_purchases / photo_unlocks; payments.order_type 'photo_unlock'.
--     confirm_payment marks the purchase paid, unlocks the photos chosen at
--     checkout and snapshots the fee: Pelikat pool = 100% Pelikat
--     (not_applicable); organizer pool = coalesce(event.photo_fee_pct,
--     default_photo_fee_pct), unsettled.
--  6. generate_ready_payouts: photo_sales branch, payable once the event date
--     has passed and the sale is at least 7 days old.
--  7. Backfill event_photos for photos that already have tags or queue items
--     (watermark_status 'pending'; pelikat-api `manage.py watermark_photos
--     --pending` renders them after deploy).

-- ── 1. STORAGE ───────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('race-photos-watermarked', 'race-photos-watermarked', false, 10485760, array['image/jpeg'])
on conflict (id) do nothing;

-- Runners never read clean originals again (NFR07).
drop policy if exists "runner reads tagged race photos" on storage.objects;

-- Uploads: own uid folder, as before (069), and only organizers / admins.
drop policy if exists "organizer uploads race photos" on storage.objects;
create policy "organizer uploads race photos" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'race-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (
      (select public.get_my_organizer_id()) is not null
      or coalesce((select public.is_admin()), false)
    )
  );

-- ── 2. EVENT PHOTOS ──────────────────────────────────────────────────────────
create table if not exists public.event_photos (
  id                    uuid primary key default gen_random_uuid(),
  event_id              uuid not null references public.events(id) on delete cascade,
  organizer_id          uuid not null references public.organizers(id) on delete cascade,
  batch_id              uuid references public.photo_batches(id) on delete set null,
  -- upload path in race-photos; the photo's identity (= photo_tags.storage_path)
  storage_path          text not null,
  owner_type            text not null default 'organizer'
    check (owner_type in ('organizer', 'pelikat', 'third_party')),
  owner_name            text not null check (char_length(owner_name) between 1 and 60),
  external_contact_url  text check (external_contact_url is null
                                    or (external_contact_url ~ '^https://\S{4,}$' and char_length(external_contact_url) <= 300)),
  external_contact_note text check (external_contact_note is null or char_length(external_contact_note) <= 280),
  -- clean original in race-photos; null once a third-party upload is purged
  original_path         text,
  watermarked_path      text,
  watermark_status      text not null default 'pending'
    check (watermark_status in ('pending', 'ready', 'failed')),
  watermark_error       text,
  width                 integer,
  height                integer,
  created_at            timestamptz not null default now(),
  watermarked_at        timestamptz,
  unique (event_id, storage_path),
  constraint event_photos_contact_check check (
    case when owner_type = 'third_party'
         then external_contact_url is not null or external_contact_note is not null
         else external_contact_url is null and external_contact_note is null
    end
  ),
  constraint event_photos_original_check check (owner_type = 'third_party' or original_path is not null),
  constraint event_photos_ready_check check (watermark_status <> 'ready' or watermarked_path is not null)
);

create index if not exists event_photos_event_owner_idx on public.event_photos (event_id, owner_type);
create index if not exists event_photos_batch_idx on public.event_photos (batch_id);
create unique index if not exists event_photos_watermarked_path_key
  on public.event_photos (watermarked_path) where watermarked_path is not null;

alter table public.event_photos enable row level security;
revoke all on public.event_photos from anon, authenticated;
grant select on public.event_photos to authenticated;

drop policy if exists "organizer reads own event photos" on public.event_photos;
create policy "organizer reads own event photos" on public.event_photos
  for select to authenticated
  using (
    event_id in (
      select id from public.events where organizer_id = (select public.get_my_organizer_id())
    )
  );

drop policy if exists "admin reads event photos" on public.event_photos;
create policy "admin reads event photos" on public.event_photos
  for select to authenticated
  using (coalesce((select public.is_admin()), false));

-- Runners can't select event_photos, so their storage policy goes through a
-- definer helper: the object must be the watermarked copy of a photo the
-- runner is tagged on (auto / confirmed, the gallery rule from 086).
create or replace function public.runner_can_read_watermark(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.event_photos ep
    join public.photo_tags pt
      on pt.event_id = ep.event_id and pt.storage_path = ep.storage_path
    where ep.watermarked_path = p_name
      and pt.status in ('auto', 'confirmed')
      and pt.runner_id = public.my_runner_id()
  )
$$;

revoke execute on function public.runner_can_read_watermark(text) from public, anon;
grant execute on function public.runner_can_read_watermark(text) to authenticated;

drop policy if exists "runner reads own watermarked photos" on storage.objects;
create policy "runner reads own watermarked photos" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'race-photos-watermarked'
    and public.runner_can_read_watermark(name)
  );

drop policy if exists "organizer reads own event watermarked photos" on storage.objects;
create policy "organizer reads own event watermarked photos" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'race-photos-watermarked'
    and exists (
      select 1
      from public.event_photos ep
      where ep.watermarked_path = storage.objects.name
        and ep.event_id in (
          select id from public.events where organizer_id = (select public.get_my_organizer_id())
        )
    )
  );

drop policy if exists "admin reads watermarked photos" on storage.objects;
create policy "admin reads watermarked photos" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'race-photos-watermarked'
    and coalesce((select public.is_admin()), false)
  );

-- ── 3. PHOTO BATCHES: ownership copy for the batch list ──────────────────────
alter table public.photo_batches
  add column if not exists owner_type text not null default 'organizer',
  add column if not exists owner_name text;

alter table public.photo_batches
  drop constraint if exists photo_batches_owner_type_check,
  add constraint photo_batches_owner_type_check
    check (owner_type in ('organizer', 'pelikat', 'third_party'));

-- Admins upload Pelikat-owned photos for any event (/admin/events/[id]/photos)
-- and follow their batches there.
drop policy if exists "admin reads photo batches" on public.photo_batches;
create policy "admin reads photo batches" on public.photo_batches
  for select to authenticated
  using (coalesce((select public.is_admin()), false));

-- ── 4. PRICING ───────────────────────────────────────────────────────────────
create table if not exists public.event_photo_pricing (
  event_id     uuid not null references public.events(id) on delete cascade,
  seller       text not null check (seller in ('organizer', 'pelikat')),
  -- null = single photos are not for sale in this pool
  single_price numeric(10,2) check (single_price is null or single_price between 1.00 and 500.00),
  updated_at   timestamptz not null default now(),
  updated_by   uuid,
  primary key (event_id, seller)
);

create table if not exists public.event_photo_bundles (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events(id) on delete cascade,
  seller      text not null check (seller in ('organizer', 'pelikat')),
  name        text not null check (char_length(name) between 1 and 40),
  -- null = "all my photos" in this pool
  photo_count integer check (photo_count is null or photo_count between 2 and 50),
  price       numeric(10,2) not null check (price between 1.00 and 2000.00),
  is_active   boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists event_photo_bundles_event_idx on public.event_photo_bundles (event_id, seller);
create unique index if not exists event_photo_bundles_active_size_key
  on public.event_photo_bundles (event_id, seller, coalesce(photo_count, 0)) where is_active;

alter table public.event_photo_pricing enable row level security;
alter table public.event_photo_bundles enable row level security;
revoke all on public.event_photo_pricing, public.event_photo_bundles from anon, authenticated;
grant select on public.event_photo_pricing, public.event_photo_bundles to authenticated;

drop policy if exists "organizer or admin reads photo pricing" on public.event_photo_pricing;
create policy "organizer or admin reads photo pricing" on public.event_photo_pricing
  for select to authenticated
  using (
    coalesce((select public.is_admin()), false)
    or event_id in (select id from public.events where organizer_id = (select public.get_my_organizer_id()))
  );

drop policy if exists "organizer or admin reads photo bundles" on public.event_photo_bundles;
create policy "organizer or admin reads photo bundles" on public.event_photo_bundles
  for select to authenticated
  using (
    coalesce((select public.is_admin()), false)
    or event_id in (select id from public.events where organizer_id = (select public.get_my_organizer_id()))
  );

-- ── 5. PURCHASES & UNLOCKS ───────────────────────────────────────────────────
create sequence if not exists public.photo_purchase_number_seq;

create table if not exists public.photo_purchases (
  id                 uuid primary key default gen_random_uuid(),
  purchase_number    text not null unique
    default public.next_padded_code('PP-', 'public.photo_purchase_number_seq'::regclass),
  runner_id          uuid not null references public.runner_profiles(id),
  event_id           uuid not null references public.events(id) on delete restrict,
  seller             text not null check (seller in ('organizer', 'pelikat')),
  organizer_id       uuid references public.organizers(id) on delete set null,
  kind               text not null check (kind in ('single', 'bundle', 'all')),
  bundle_id          uuid references public.event_photo_bundles(id) on delete set null,
  bundle_name        text,
  amount             numeric(10,2) not null check (amount > 0),
  credits_total      integer check (credits_total is null or credits_total > 0),
  credits_used       integer not null default 0 check (credits_used >= 0),
  selected_photo_ids uuid[] not null default '{}',
  status             text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  expires_at         timestamptz not null default now() + interval '30 minutes',
  paid_at            timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint photo_purchases_credits_check check (credits_total is null or credits_used <= credits_total),
  constraint photo_purchases_all_check check ((kind = 'all') = (credits_total is null))
);

create index if not exists photo_purchases_runner_event_idx on public.photo_purchases (runner_id, event_id, seller, status);
create index if not exists photo_purchases_event_idx on public.photo_purchases (event_id);

create table if not exists public.photo_unlocks (
  id          uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.photo_purchases(id) on delete cascade,
  runner_id   uuid not null references public.runner_profiles(id),
  event_id    uuid not null references public.events(id) on delete cascade,
  photo_id    uuid not null references public.event_photos(id) on delete cascade,
  unlocked_at timestamptz not null default now(),
  unique (runner_id, photo_id)
);

create index if not exists photo_unlocks_purchase_idx on public.photo_unlocks (purchase_id);
create index if not exists photo_unlocks_event_idx on public.photo_unlocks (event_id);

alter table public.photo_purchases enable row level security;
alter table public.photo_unlocks enable row level security;
revoke all on public.photo_purchases, public.photo_unlocks from anon, authenticated;
grant select on public.photo_purchases, public.photo_unlocks to authenticated;

drop policy if exists "runner reads own photo purchases" on public.photo_purchases;
create policy "runner reads own photo purchases" on public.photo_purchases
  for select to authenticated
  using (runner_id = (select public.my_runner_id()));

drop policy if exists "organizer reads own event photo purchases" on public.photo_purchases;
create policy "organizer reads own event photo purchases" on public.photo_purchases
  for select to authenticated
  using (
    coalesce((select public.is_admin()), false)
    or event_id in (select id from public.events where organizer_id = (select public.get_my_organizer_id()))
  );

drop policy if exists "runner reads own photo unlocks" on public.photo_unlocks;
create policy "runner reads own photo unlocks" on public.photo_unlocks
  for select to authenticated
  using (runner_id = (select public.my_runner_id()));

drop policy if exists "organizer reads own event photo unlocks" on public.photo_unlocks;
create policy "organizer reads own event photo unlocks" on public.photo_unlocks
  for select to authenticated
  using (
    coalesce((select public.is_admin()), false)
    or event_id in (select id from public.events where organizer_id = (select public.get_my_organizer_id()))
  );

-- ── 6. PAYMENTS ──────────────────────────────────────────────────────────────
alter table public.payments drop constraint if exists payments_order_type_check;
alter table public.payments
  add constraint payments_order_type_check
    check (order_type in ('registration', 'merch', 'merch_checkout', 'organizer_subscription', 'photo_unlock'));

alter table public.payments
  add column if not exists photo_purchase_id uuid references public.photo_purchases(id) on delete set null;

create index if not exists payments_photo_purchase_id_idx on public.payments (photo_purchase_id);

-- ── 7. OWNER VALIDATION ──────────────────────────────────────────────────────
-- Normalizes an upload batch's owner object:
--   {type: organizer|pelikat|third_party, name?, contact_url?, contact_note?}
-- organizer → the organizer's name; pelikat → 'Pelikat' (the uploader must be
-- an admin); third_party → the photographer's name (2–60 chars) and an https
-- contact link and/or a note (≤ 280 chars).
create or replace function public.photo_normalize_owner(
  p_owner        jsonb,
  p_organizer_id uuid,
  p_created_by   uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_type text := coalesce(nullif(btrim(p_owner->>'type'), ''), 'organizer');
  v_name text := nullif(btrim(p_owner->>'name'), '');
  v_url  text := nullif(btrim(p_owner->>'contact_url'), '');
  v_note text := nullif(btrim(p_owner->>'contact_note'), '');
begin
  if v_type = 'organizer' then
    select left(o.name, 60) into v_name from public.organizers o where o.id = p_organizer_id;
    if v_name is null or v_name = '' then
      raise exception 'Organizer not found' using errcode = '22023';
    end if;
    return jsonb_build_object('type', 'organizer', 'name', v_name, 'contact_url', null, 'contact_note', null);

  elsif v_type = 'pelikat' then
    if p_created_by is null or not exists (
      select 1 from auth.users u
      where u.id = p_created_by and u.raw_app_meta_data->>'role' = 'admin'
    ) then
      raise exception 'Only Pelikat admins can upload Pelikat-owned photos' using errcode = '42501';
    end if;
    return jsonb_build_object('type', 'pelikat', 'name', 'Pelikat', 'contact_url', null, 'contact_note', null);

  elsif v_type = 'third_party' then
    if v_name is null or char_length(v_name) < 2 or char_length(v_name) > 60 then
      raise exception 'Photographer name must be 2–60 characters' using errcode = '22023';
    end if;
    if v_url is not null and (v_url !~ '^https://\S{4,}$' or char_length(v_url) > 300) then
      raise exception 'Contact link must start with https://' using errcode = '22023';
    end if;
    if v_note is not null and char_length(v_note) > 280 then
      raise exception 'Contact instructions must be at most 280 characters' using errcode = '22023';
    end if;
    if v_url is null and v_note is null then
      raise exception 'Add a contact link or instructions for the photographer' using errcode = '22023';
    end if;
    return jsonb_build_object('type', 'third_party', 'name', v_name, 'contact_url', v_url, 'contact_note', v_note);
  end if;

  raise exception 'Unknown photo owner: %', v_type using errcode = '22023';
end;
$$;

revoke execute on function public.photo_normalize_owner(jsonb, uuid, uuid) from public, anon, authenticated;
grant execute on function public.photo_normalize_owner(jsonb, uuid, uuid) to service_role;

-- ── 8. ENQUEUE (087 + owner) ─────────────────────────────────────────────────
-- New photos get an event_photos row with the batch's owner. A reprocess
-- never changes an existing photo's owner. Reprocess batches also pick up
-- photos under the prefix whose clean original was purged (third party):
-- storage listing can't see them, but the worker re-reads their watermarked copy.
drop function if exists public.enqueue_photo_batch(uuid, uuid, uuid, uuid, text, text, text[]);

create or replace function public.enqueue_photo_batch(
  p_batch_id     uuid,
  p_event_id     uuid,
  p_organizer_id uuid,
  p_created_by   uuid,
  p_source       text,
  p_prefix       text,
  p_paths        text[],
  p_owner        jsonb default null
)
returns setof public.photo_batches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total integer;
  v_owner jsonb;
  v_paths text[];
begin
  if exists (select 1 from public.photo_batches where id = p_batch_id) then
    return query select * from public.photo_batches where id = p_batch_id;
    return;
  end if;

  if not exists (
    select 1 from public.events e where e.id = p_event_id and e.organizer_id = p_organizer_id
  ) then
    raise exception 'Event does not belong to this organizer' using errcode = '22023';
  end if;

  v_owner := public.photo_normalize_owner(p_owner, p_organizer_id, p_created_by);

  select coalesce(array_agg(distinct p), '{}') into v_paths
    from (
      select btrim(x) as p from unnest(coalesce(p_paths, '{}')) as x
      union
      select ep.storage_path
        from public.event_photos ep
       where coalesce(p_source, 'upload') = 'reprocess'
         and coalesce(btrim(p_prefix, '/'), '') <> ''
         and ep.event_id = p_event_id
         and ep.original_path is null
         and ep.storage_path like btrim(p_prefix, '/') || '/%'
    ) s
   where coalesce(p, '') <> '';

  v_total := coalesce(array_length(v_paths, 1), 0);
  if v_total = 0 then
    raise exception 'No photos to process.' using errcode = '22023';
  end if;

  insert into public.photo_batches (id, event_id, organizer_id, created_by, source, prefix, total,
                                    owner_type, owner_name)
  values (p_batch_id, p_event_id, p_organizer_id, p_created_by,
          coalesce(p_source, 'upload'), p_prefix, v_total,
          v_owner->>'type', v_owner->>'name');

  insert into public.photo_batch_items (batch_id, event_id, storage_path)
  select p_batch_id, p_event_id, p from unnest(v_paths) as p;

  insert into public.event_photos (event_id, organizer_id, batch_id, storage_path, owner_type, owner_name,
                                   external_contact_url, external_contact_note, original_path)
  select p_event_id, p_organizer_id, p_batch_id, p,
         v_owner->>'type', v_owner->>'name', v_owner->>'contact_url', v_owner->>'contact_note', p
    from unnest(v_paths) as p
  on conflict (event_id, storage_path) do update
    set batch_id = excluded.batch_id;

  return query select * from public.photo_batches where id = p_batch_id;
end;
$$;

revoke execute on function public.enqueue_photo_batch(uuid, uuid, uuid, uuid, text, text, text[], jsonb)
  from public, anon, authenticated;
grant execute on function public.enqueue_photo_batch(uuid, uuid, uuid, uuid, text, text, text[], jsonb)
  to service_role;

-- ── 9. CLAIM (087 + photo / owner columns) ───────────────────────────────────
drop function if exists public.claim_photo_batch_items(integer);

create or replace function public.claim_photo_batch_items(p_limit integer default 1)
returns table (
  id               uuid,
  batch_id         uuid,
  event_id         uuid,
  organizer_id     uuid,
  storage_path     text,
  attempts         integer,
  photo_id         uuid,
  owner_type       text,
  owner_name       text,
  original_path    text,
  watermarked_path text
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_stale_id uuid;
begin
  for v_stale_id in
    select s.id
      from public.photo_batch_items s
     where s.status = 'processing'
       and s.attempts >= 3
       and s.locked_at < now() - interval '15 minutes'
     for update skip locked
  loop
    perform public.finish_photo_batch_item(v_stale_id, null, 'Processing timed out after 3 attempts.', 0);
  end loop;

  return query
  with picked as (
    select q.id
      from public.photo_batch_items q
     where q.status = 'queued'
        or (q.status = 'processing' and q.attempts < 3
            and q.locked_at < now() - interval '15 minutes')
     order by q.created_at, q.storage_path
     limit greatest(1, least(coalesce(p_limit, 1), 50))
     for update skip locked
  ),
  claimed as (
    update public.photo_batch_items i
       set status = 'processing',
           locked_at = now(),
           attempts = i.attempts + 1
      from picked
     where i.id = picked.id
    returning i.id, i.batch_id, i.event_id, i.storage_path, i.attempts
  ),
  started as (
    update public.photo_batches b
       set status = 'processing',
           started_at = coalesce(b.started_at, now())
     where b.id in (select c.batch_id from claimed c)
       and b.status = 'queued'
  )
  select c.id, c.batch_id, c.event_id, b.organizer_id, c.storage_path, c.attempts,
         ep.id, ep.owner_type, ep.owner_name, ep.original_path, ep.watermarked_path
    from claimed c
    join public.photo_batches b on b.id = c.batch_id
    left join public.event_photos ep
      on ep.event_id = c.event_id and ep.storage_path = c.storage_path;
end;
$$;

revoke execute on function public.claim_photo_batch_items(integer) from public, anon, authenticated;
grant execute on function public.claim_photo_batch_items(integer) to service_role;

-- ── 10. WATERMARK STATE (worker / backfill command) ──────────────────────────
-- ready:  path + size recorded.
-- failed: a photo that already has a watermarked copy stays 'ready' (a failed
--         re-render must not hide it); the error is kept either way.
-- purged: third party only, after the worker deleted the clean upload.
create or replace function public.photo_set_watermark(
  p_photo_id        uuid,
  p_status          text,
  p_path            text default null,
  p_width           integer default null,
  p_height          integer default null,
  p_error           text default null
)
returns public.event_photos
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_photo public.event_photos;
begin
  select * into v_photo from public.event_photos where id = p_photo_id for update;
  if not found then
    raise exception 'Photo not found' using errcode = '22023';
  end if;

  if p_status = 'ready' then
    if coalesce(btrim(p_path), '') = '' then
      raise exception 'A ready photo needs its watermarked path' using errcode = '22023';
    end if;
    update public.event_photos
       set watermark_status = 'ready',
           watermarked_path = p_path,
           width = p_width,
           height = p_height,
           watermark_error = null,
           watermarked_at = now()
     where id = p_photo_id
    returning * into v_photo;
  elsif p_status = 'failed' then
    update public.event_photos
       set watermark_status = case when watermarked_path is not null then 'ready' else 'failed' end,
           watermark_error = left(coalesce(p_error, 'Watermark failed'), 500)
     where id = p_photo_id
    returning * into v_photo;
  elsif p_status = 'purged' then
    -- the clean upload of a third-party photo was deleted after watermarking
    if v_photo.owner_type <> 'third_party' then
      raise exception 'Only third-party originals are purged' using errcode = '22023';
    end if;
    if v_photo.watermark_status <> 'ready' then
      raise exception 'Purge only after the watermark is ready' using errcode = '22023';
    end if;
    update public.event_photos set original_path = null where id = p_photo_id
    returning * into v_photo;
  else
    raise exception 'Unknown watermark status: %', p_status using errcode = '22023';
  end if;

  return v_photo;
end;
$$;

revoke execute on function public.photo_set_watermark(uuid, text, text, integer, integer, text)
  from public, anon, authenticated;
grant execute on function public.photo_set_watermark(uuid, text, text, integer, integer, text)
  to service_role;

-- ── 11. PRICING RPC ──────────────────────────────────────────────────────────
-- Replaces one pool's pricing. Bundles are upserted by id; a bundle left out
-- is deactivated, never deleted (purchases reference it). Organizer pool:
-- the owning organizer or an admin. Pelikat pool: admins only.
create or replace function public.photo_save_pricing(
  p_event_id     uuid,
  p_seller       text,
  p_single_price numeric,
  p_bundles      jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event   record;
  v_admin   boolean := coalesce(public.is_admin(), false);
  v_bundle  jsonb;
  v_idx     integer := 0;
  v_active  integer := 0;
  v_id      uuid;
  v_name    text;
  v_count   integer;
  v_price   numeric(10,2);
  v_on      boolean;
  v_ids     uuid[] := '{}';
begin
  if p_seller not in ('organizer', 'pelikat') then
    raise exception 'Unknown photo seller: %', p_seller using errcode = '22023';
  end if;

  select e.id, e.organizer_id, e.event_type into v_event
    from public.events e where e.id = p_event_id;
  if not found then
    raise exception 'Event not found' using errcode = '22023';
  end if;

  if p_seller = 'pelikat' and not v_admin then
    raise exception 'Only Pelikat admins can price Pelikat photos' using errcode = '42501';
  end if;
  if p_seller = 'organizer' and not v_admin
     and v_event.organizer_id is distinct from public.get_my_organizer_id() then
    raise exception 'You can only price photos for your own events' using errcode = '42501';
  end if;
  if v_event.event_type = 'virtual' then
    raise exception 'Virtual events have no race photos' using errcode = '22023';
  end if;

  if p_single_price is not null and (p_single_price < 1.00 or p_single_price > 500.00) then
    raise exception 'Single photo price must be between RM 1 and RM 500' using errcode = '22023';
  end if;
  if p_bundles is null or jsonb_typeof(p_bundles) <> 'array' then
    p_bundles := '[]'::jsonb;
  end if;
  if jsonb_array_length(p_bundles) > 12 then
    raise exception 'At most 12 bundles per event' using errcode = '22023';
  end if;

  insert into public.event_photo_pricing (event_id, seller, single_price, updated_at, updated_by)
  values (p_event_id, p_seller, p_single_price, now(), auth.uid())
  on conflict (event_id, seller) do update
    set single_price = excluded.single_price, updated_at = now(), updated_by = excluded.updated_by;

  -- Deactivate first so re-ordering active sizes never trips the unique index.
  update public.event_photo_bundles
     set is_active = false, updated_at = now()
   where event_id = p_event_id and seller = p_seller and is_active;

  for v_bundle in select value from jsonb_array_elements(p_bundles)
  loop
    v_idx := v_idx + 1;
    v_name := nullif(btrim(v_bundle->>'name'), '');
    v_count := nullif(v_bundle->>'photo_count', '')::integer;
    v_price := nullif(v_bundle->>'price', '')::numeric;
    v_on := coalesce((v_bundle->>'is_active')::boolean, true);
    v_id := nullif(v_bundle->>'id', '')::uuid;

    if v_name is null or char_length(v_name) > 40 then
      raise exception 'Bundle % needs a name (up to 40 characters)', v_idx using errcode = '22023';
    end if;
    if v_count is not null and (v_count < 2 or v_count > 50) then
      raise exception 'Bundle "%" must hold 2–50 photos (or all photos)', v_name using errcode = '22023';
    end if;
    if v_price is null or v_price < 1.00 or v_price > 2000.00 then
      raise exception 'Bundle "%" price must be between RM 1 and RM 2000', v_name using errcode = '22023';
    end if;
    if v_on then
      v_active := v_active + 1;
    end if;

    if v_id is not null then
      update public.event_photo_bundles
         set name = v_name, photo_count = v_count, price = v_price, is_active = v_on,
             sort_order = v_idx, updated_at = now()
       where id = v_id and event_id = p_event_id and seller = p_seller;
      if not found then
        raise exception 'Bundle "%" does not belong to this event', v_name using errcode = '22023';
      end if;
    else
      insert into public.event_photo_bundles (event_id, seller, name, photo_count, price, is_active, sort_order)
      values (p_event_id, p_seller, v_name, v_count, v_price, v_on, v_idx)
      returning id into v_id;
    end if;
    v_ids := v_ids || v_id;
  end loop;

  if v_active > 6 then
    raise exception 'At most 6 active bundles per event' using errcode = '22023';
  end if;

  insert into public.audit_log (actor_id, actor_email, action, target_id, metadata)
  values (auth.uid(), auth.jwt()->>'email', 'photo_pricing_updated', p_event_id,
          jsonb_build_object('seller', p_seller, 'single_price', p_single_price, 'bundles', v_idx,
                             'active_bundles', v_active));

  return jsonb_build_object(
    'single_price', p_single_price,
    'bundles', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'photo_count', b.photo_count,
                                          'price', b.price, 'is_active', b.is_active) order by b.sort_order)
        from public.event_photo_bundles b
       where b.id = any(v_ids)
    ), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.photo_save_pricing(uuid, text, numeric, jsonb) from public, anon;
grant execute on function public.photo_save_pricing(uuid, text, numeric, jsonb) to authenticated;

-- ── 12. ENTITLEMENT ──────────────────────────────────────────────────────────
-- Seller pool of a photo: pelikat / organizer, null for third party.
create or replace function public.photo_seller(p_owner_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_owner_type when 'pelikat' then 'pelikat' when 'organizer' then 'organizer' end
$$;

-- A purchase whose HitPay payment still stands (not refunded in full).
create or replace function public.photo_purchase_payment_ok(p_purchase_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.payments p
    where p.photo_purchase_id = p_purchase_id
      and p.order_type = 'photo_unlock'
      and p.status in ('completed', 'partially_refunded')
  )
$$;

-- Unlocked = an unlock row, or a paid "all my photos" pack for the photo's
-- pool whose payment stands, while the runner is tagged on the photo (so the
-- pack also covers photos matched after the purchase).
create or replace function public.photo_is_unlocked(p_runner_id uuid, p_photo_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.photo_unlocks u
    where u.runner_id = p_runner_id
      and u.photo_id = p_photo_id
      and public.photo_purchase_payment_ok(u.purchase_id)
  )
  or exists (
    select 1
    from public.event_photos ep
    join public.photo_purchases pp
      on pp.event_id = ep.event_id
     and pp.seller = public.photo_seller(ep.owner_type)
     and pp.runner_id = p_runner_id
     and pp.kind = 'all'
     and pp.status = 'paid'
    where ep.id = p_photo_id
      and public.photo_purchase_payment_ok(pp.id)
      and exists (
        select 1 from public.photo_tags pt
        where pt.event_id = ep.event_id and pt.storage_path = ep.storage_path
          and pt.runner_id = p_runner_id and pt.status in ('auto', 'confirmed')
      )
  )
$$;

revoke execute on function public.photo_purchase_payment_ok(uuid) from public, anon, authenticated;
revoke execute on function public.photo_is_unlocked(uuid, uuid) from public, anon, authenticated;

-- Raises unless every photo is in the runner's gallery for this event and
-- pool: watermark ready, sellable owner, tagged to the runner. With
-- p_skip_unlocked = false an already-unlocked photo is an error too.
create or replace function public.photo_assert_sellable(
  p_runner_id     uuid,
  p_event_id      uuid,
  p_seller        text,
  p_photo_ids     uuid[],
  p_skip_unlocked boolean default false
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_photo uuid;
begin
  foreach v_photo in array coalesce(p_photo_ids, '{}')
  loop
    if not exists (
      select 1
      from public.event_photos ep
      join public.photo_tags pt
        on pt.event_id = ep.event_id and pt.storage_path = ep.storage_path
      where ep.id = v_photo
        and ep.event_id = p_event_id
        and public.photo_seller(ep.owner_type) = p_seller
        and ep.watermark_status = 'ready'
        and ep.original_path is not null
        and pt.runner_id = p_runner_id
        and pt.status in ('auto', 'confirmed')
    ) then
      raise exception 'One of the selected photos can''t be unlocked' using errcode = '22023';
    end if;
    if not p_skip_unlocked and public.photo_is_unlocked(p_runner_id, v_photo) then
      raise exception 'One of the selected photos is already unlocked' using errcode = '22023';
    end if;
  end loop;
end;
$$;

revoke execute on function public.photo_assert_sellable(uuid, uuid, text, uuid[], boolean) from public, anon, authenticated;

-- ── 13. RUNNER GALLERY ───────────────────────────────────────────────────────
create or replace function public.runner_event_gallery(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_runner uuid := public.my_runner_id();
begin
  if v_runner is null then
    raise exception 'Runner profile not found' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'photos', coalesce((
      select jsonb_agg(row_to_json(x) order by x.created_at desc, x.photo_id)
      from (
        select distinct on (ep.id)
          ep.id as photo_id,
          pt.id as tag_id,
          pt.bib_number,
          pt.confidence,
          ep.watermarked_path,
          ep.owner_type,
          ep.owner_name,
          ep.external_contact_url as contact_url,
          ep.external_contact_note as contact_note,
          ep.width,
          ep.height,
          (ep.original_path is not null and public.photo_is_unlocked(v_runner, ep.id)) as unlocked,
          pt.created_at
        from public.photo_tags pt
        join public.event_photos ep
          on ep.event_id = pt.event_id and ep.storage_path = pt.storage_path
        where pt.event_id = p_event_id
          and pt.runner_id = v_runner
          and pt.status in ('auto', 'confirmed')
          and ep.watermark_status = 'ready'
        order by ep.id, pt.created_at desc
      ) x
    ), '[]'::jsonb),
    'pricing', coalesce((
      select jsonb_object_agg(pr.seller, pr.single_price)
      from public.event_photo_pricing pr
      where pr.event_id = p_event_id
    ), '{}'::jsonb),
    'bundles', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'seller', b.seller, 'name', b.name,
                                          'photo_count', b.photo_count, 'price', b.price)
                       order by b.seller, b.sort_order)
      from public.event_photo_bundles b
      where b.event_id = p_event_id and b.is_active
    ), '[]'::jsonb),
    'credits', coalesce((
      select jsonb_agg(jsonb_build_object('purchase_id', pp.id, 'seller', pp.seller,
                                          'name', coalesce(pp.bundle_name, 'Single photos'),
                                          'remaining', pp.credits_total - pp.credits_used)
                       order by pp.paid_at)
      from public.photo_purchases pp
      where pp.runner_id = v_runner and pp.event_id = p_event_id
        and pp.status = 'paid' and pp.kind <> 'all'
        and pp.credits_used < pp.credits_total
        and public.photo_purchase_payment_ok(pp.id)
    ), '[]'::jsonb),
    'all_packs', coalesce((
      select jsonb_agg(distinct pp.seller)
      from public.photo_purchases pp
      where pp.runner_id = v_runner and pp.event_id = p_event_id
        and pp.status = 'paid' and pp.kind = 'all'
        and public.photo_purchase_payment_ok(pp.id)
    ), '[]'::jsonb),
    'pending_purchase', (
      select jsonb_build_object('id', pp.id, 'purchase_number', pp.purchase_number, 'seller', pp.seller,
                                'amount', pp.amount, 'expires_at', pp.expires_at)
      from public.photo_purchases pp
      where pp.runner_id = v_runner and pp.event_id = p_event_id and pp.status = 'pending'
      order by pp.created_at desc
      limit 1
    ),
    'pending_purchases', coalesce((
      select jsonb_agg(jsonb_build_object('id', sub.id, 'purchase_number', sub.purchase_number,
                                          'seller', sub.seller, 'amount', sub.amount,
                                          'expires_at', sub.expires_at))
      from (
        select distinct on (pp.seller)
               pp.id, pp.purchase_number, pp.seller, pp.amount, pp.expires_at
        from public.photo_purchases pp
        where pp.runner_id = v_runner and pp.event_id = p_event_id and pp.status = 'pending'
        order by pp.seller, pp.created_at desc
      ) sub
    ), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.runner_event_gallery(uuid) from public, anon;
grant execute on function public.runner_event_gallery(uuid) to authenticated;

-- ── 14. PURCHASE / CANCEL / REDEEM / HD ──────────────────────────────────────
-- p_bundle_id null = single photos (single_price × n, 1–20 photos).
-- A bundle with photo_count N: up to N photos now, the rest as credits.
-- A bundle without photo_count: the "all my photos" pack.
create or replace function public.photo_create_purchase(
  p_event_id  uuid,
  p_seller    text,
  p_bundle_id uuid default null,
  p_photo_ids uuid[] default '{}'
)
returns table (id uuid, purchase_number text, amount numeric, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_runner  uuid := public.my_runner_id();
  v_event   record;
  v_single  numeric(10,2);
  v_bundle  public.event_photo_bundles;
  v_ids     uuid[];
  v_n       integer;
  v_kind    text;
  v_amount  numeric(10,2);
  v_credits integer;
  v_row     public.photo_purchases;
begin
  if v_runner is null then
    raise exception 'Runner profile not found' using errcode = '42501';
  end if;
  if p_seller not in ('organizer', 'pelikat') then
    raise exception 'Unknown photo seller: %', p_seller using errcode = '22023';
  end if;

  select e.id, e.organizer_id, e.event_type, o.is_active as organizer_active
    into v_event
    from public.events e
    left join public.organizers o on o.id = e.organizer_id
   where e.id = p_event_id;
  if not found or v_event.event_type = 'virtual' then
    raise exception 'Event not found' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.registrations r where r.event_id = p_event_id and r.runner_id = v_runner
  ) then
    raise exception 'You are not registered for this event' using errcode = '42501';
  end if;
  if p_seller = 'organizer' and not coalesce(v_event.organizer_active, false) then
    raise exception 'This organizer isn''t selling photos right now' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(coalesce(p_photo_ids, '{}')) as x where x is not null;
  v_n := coalesce(array_length(v_ids, 1), 0);

  if p_bundle_id is null then
    select pr.single_price into v_single
      from public.event_photo_pricing pr where pr.event_id = p_event_id and pr.seller = p_seller;
    if v_single is null then
      raise exception 'Single HD photos aren''t for sale for this event' using errcode = '22023';
    end if;
    if v_n < 1 or v_n > 20 then
      raise exception 'Select 1–20 photos' using errcode = '22023';
    end if;
    v_kind := 'single';
    v_amount := v_single * v_n;
    v_credits := v_n;
  else
    select * into v_bundle from public.event_photo_bundles b
     where b.id = p_bundle_id and b.event_id = p_event_id and b.seller = p_seller and b.is_active;
    if not found then
      raise exception 'That bundle is no longer available' using errcode = '22023';
    end if;
    v_amount := v_bundle.price;
    if v_bundle.photo_count is null then
      v_kind := 'all';
      v_credits := null;
      v_ids := '{}';
      if exists (
        select 1 from public.photo_purchases pp
        where pp.runner_id = v_runner and pp.event_id = p_event_id and pp.seller = p_seller
          and pp.kind = 'all' and pp.status = 'paid' and public.photo_purchase_payment_ok(pp.id)
      ) then
        raise exception 'You already have all these photos unlocked' using errcode = '22023';
      end if;
    else
      if v_n > v_bundle.photo_count then
        raise exception 'This bundle holds % photos', v_bundle.photo_count using errcode = '22023';
      end if;
      v_kind := 'bundle';
      v_credits := v_bundle.photo_count;
    end if;
  end if;

  perform public.photo_assert_sellable(v_runner, p_event_id, p_seller, v_ids, false);

  -- One pending purchase per runner, event and pool (serialized per pool).
  perform pg_advisory_xact_lock(hashtextextended(v_runner::text || ':' || p_event_id::text || ':' || p_seller, 100));

  update public.photo_purchases pp
     set status = 'cancelled', updated_at = now()
   where pp.runner_id = v_runner and pp.event_id = p_event_id and pp.seller = p_seller
     and pp.status = 'pending';

  insert into public.photo_purchases (runner_id, event_id, seller, organizer_id, kind, bundle_id, bundle_name,
                                      amount, credits_total, selected_photo_ids)
  values (v_runner, p_event_id, p_seller, v_event.organizer_id, v_kind, p_bundle_id, v_bundle.name,
          v_amount, v_credits, v_ids)
  returning * into v_row;

  return query select v_row.id, v_row.purchase_number, v_row.amount, v_row.expires_at;
end;
$$;

revoke execute on function public.photo_create_purchase(uuid, text, uuid, uuid[]) from public, anon;
grant execute on function public.photo_create_purchase(uuid, text, uuid, uuid[]) to authenticated;

create or replace function public.photo_cancel_purchase(p_purchase_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.photo_purchases
     set status = 'cancelled', updated_at = now()
   where id = p_purchase_id
     and runner_id = public.my_runner_id()
     and status = 'pending';
  return found;
end;
$$;

revoke execute on function public.photo_cancel_purchase(uuid) from public, anon;
grant execute on function public.photo_cancel_purchase(uuid) to authenticated;

-- Spend credits of a paid single/bundle purchase. Already-unlocked photos
-- cost nothing; the call fails if the new ones exceed the remaining credits.
-- Returns the credits left.
create or replace function public.photo_redeem_credits(p_purchase_id uuid, p_photo_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase public.photo_purchases;
  v_ids      uuid[];
  v_new      integer;
begin
  select * into v_purchase from public.photo_purchases
   where id = p_purchase_id and runner_id = public.my_runner_id()
   for update;
  if not found then
    raise exception 'Purchase not found' using errcode = '22023';
  end if;
  if v_purchase.status <> 'paid' or v_purchase.kind = 'all'
     or not public.photo_purchase_payment_ok(v_purchase.id) then
    raise exception 'These credits can''t be used' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(coalesce(p_photo_ids, '{}')) as x where x is not null;
  if coalesce(array_length(v_ids, 1), 0) = 0 then
    raise exception 'Select at least one photo' using errcode = '22023';
  end if;

  perform public.photo_assert_sellable(v_purchase.runner_id, v_purchase.event_id, v_purchase.seller, v_ids, true);

  select count(*) into v_new
    from unnest(v_ids) as x
   where not public.photo_is_unlocked(v_purchase.runner_id, x);

  if v_purchase.credits_used + v_new > v_purchase.credits_total then
    raise exception 'Not enough credits: % left', v_purchase.credits_total - v_purchase.credits_used
      using errcode = '22023';
  end if;

  insert into public.photo_unlocks (purchase_id, runner_id, event_id, photo_id)
  select v_purchase.id, v_purchase.runner_id, v_purchase.event_id, x
    from unnest(v_ids) as x
   where not public.photo_is_unlocked(v_purchase.runner_id, x)
  on conflict (runner_id, photo_id) do update
    set purchase_id = excluded.purchase_id,
        unlocked_at = now()
    where not public.photo_purchase_payment_ok(public.photo_unlocks.purchase_id);
  get diagnostics v_new = row_count;

  update public.photo_purchases
     set credits_used = credits_used + v_new, updated_at = now()
   where id = v_purchase.id;

  return v_purchase.credits_total - v_purchase.credits_used - v_new;
end;
$$;

revoke execute on function public.photo_redeem_credits(uuid, uuid[]) from public, anon;
grant execute on function public.photo_redeem_credits(uuid, uuid[]) to authenticated;

-- The clean original's path for an unlocked photo. The web route signs it
-- with the service role for 60 s; runners have no storage policy on it.
create or replace function public.photo_hd_download_path(p_photo_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_runner uuid := public.my_runner_id();
  v_photo  public.event_photos;
begin
  if v_runner is null or not public.photo_is_unlocked(v_runner, p_photo_id) then
    raise exception 'This photo isn''t unlocked' using errcode = '42501';
  end if;

  select * into v_photo from public.event_photos where id = p_photo_id;
  if v_photo.original_path is null then
    raise exception 'The HD original isn''t available' using errcode = '22023';
  end if;

  insert into public.audit_log (actor_id, actor_email, action, target_id, metadata)
  values (auth.uid(), auth.jwt()->>'email', 'photo_hd_downloaded', p_photo_id,
          jsonb_build_object('event_id', v_photo.event_id, 'owner_type', v_photo.owner_type));

  return v_photo.original_path;
end;
$$;

revoke execute on function public.photo_hd_download_path(uuid) from public, anon;
grant execute on function public.photo_hd_download_path(uuid) to authenticated;

-- ── 15. CONFIRM PAYMENT (098 + photo_unlock branch) ──────────────────────────
create or replace function public.confirm_payment(
  p_provider_request_id text,
  p_provider_payment_id text,
  p_rail text
) returns uuid
  language plpgsql
  security definer
  set search_path = ''
  as $$
declare
  v_payment           public.payments;
  v_reg               record;
  v_cat               record;
  v_actor             uuid;
  v_org_email         text;
  v_sub_days          numeric;
  v_last_number       int;
  v_next_number       int;
  v_width             int;
  v_bib               text;
  v_attempt           int;
  v_organizer_id      uuid;
  v_default_reg_pct   numeric(5,2);
  v_default_merch_pct numeric(5,2);
  v_fee_pct           numeric(5,2) := 0.00;
  v_gross_amount      numeric(10,2);
  v_fee_amount        numeric(10,2);
  v_net_amount        numeric(10,2);
  v_settlement_status text := 'unsettled';
  v_checkout_status   text;
  v_order             record;
  v_children          int := 0;
  v_default_photo_pct numeric(5,2);
  v_purchase          public.photo_purchases;
  v_unlocked          int := 0;
begin
  select * into v_payment
  from public.payments
  where provider_request_id = p_provider_request_id
  for update;

  if not found then
    return null;
  end if;

  -- Idempotent no-op for repeat webhooks / retries.
  if v_payment.status <> 'pending' then
    return v_payment.id;
  end if;

  select least(greatest(coalesce((s.value #>> '{}')::numeric, 0.00), 0.00), 100.00)
  into v_default_reg_pct
  from public.platform_settings s
  where s.key = 'default_registration_fee_pct';

  select least(greatest(coalesce((s.value #>> '{}')::numeric, 0.00), 0.00), 100.00)
  into v_default_merch_pct
  from public.platform_settings s
  where s.key = 'default_merch_fee_pct';

  select least(greatest(coalesce((s.value #>> '{}')::numeric, 0.00), 0.00), 100.00)
  into v_default_photo_pct
  from public.platform_settings s
  where s.key = 'default_photo_fee_pct';

  v_default_reg_pct := coalesce(v_default_reg_pct, 0.00);
  v_default_merch_pct := coalesce(v_default_merch_pct, 0.00);
  v_organizer_id := v_payment.organizer_id;
  v_gross_amount := v_payment.amount;

  -- Audit actor: the runner behind the payment, when there is one.
  select user_id into v_actor
  from public.runner_profiles
  where id = v_payment.runner_id;

  if v_payment.order_type = 'registration' then
    if v_payment.registration_id is null then
      raise exception 'Payment % has no linked registration', v_payment.id;
    end if;

    select * into v_reg
    from public.registrations
    where id = v_payment.registration_id
    for update;

    if not found then
      raise exception 'Linked registration not found';
    end if;

    v_organizer_id := coalesce(v_organizer_id, v_reg.organizer_id);

    -- W-3 duplicate-charge guard: keep truth on payments, do not re-allocate BIB,
    -- and mark not_applicable so duplicate refundable charges are never paid out.
    if v_reg.payment_status = 'paid' then
      v_fee_pct := 0.00;
      v_fee_amount := 0.00;
      v_net_amount := 0.00;
      v_settlement_status := 'not_applicable';

      insert into public.audit_log (actor_id, action, target_id, metadata)
      values (
        v_actor,
        'payment_duplicate_detected',
        v_reg.id,
        jsonb_build_object(
          'registration_id', v_reg.id,
          'provider_request_id', v_payment.provider_request_id,
          'provider_payment_id', coalesce(p_provider_payment_id, v_payment.provider_payment_id),
          'amount', v_payment.amount,
          'currency', v_payment.currency
        )
      );
    else
      select
        c.bib_prefix,
        c.bib_start,
        c.max_slots,
        coalesce(c.platform_fee_pct, e.platform_fee_pct, v_default_reg_pct, 0.00) as effective_fee_pct,
        e.organizer_id as event_organizer_id
      into v_cat
      from public.race_categories c
      join public.events e on e.id = c.event_id
      where c.id = v_reg.category_id;

      v_organizer_id := coalesce(v_organizer_id, v_cat.event_organizer_id);
      v_fee_pct := least(greatest(coalesce(v_cat.effective_fee_pct, 0.00), 0.00), 100.00);
      v_fee_amount := round(v_gross_amount * v_fee_pct / 100.0, 2);
      v_net_amount := v_gross_amount - v_fee_amount;
      v_settlement_status := 'unsettled';

      v_cat.bib_start := coalesce(v_cat.bib_start, 1);
      v_cat.max_slots := coalesce(v_cat.max_slots, 9999);
      v_last_number := v_cat.bib_start + v_cat.max_slots - 1;
      v_width := length(v_last_number::text);

      for v_attempt in 1..3 loop
        select coalesce(max(
          nullif(regexp_replace(substr(bib_number, length(coalesce(v_cat.bib_prefix, '')) + 1), '\D', '', 'g'), '')::int
        ), v_cat.bib_start - 1) + 1
        into v_next_number
        from public.registrations
        where event_id = v_reg.event_id
          and category_id = v_reg.category_id;

        if v_next_number > v_last_number then
          raise exception 'Category is full';
        end if;

        v_bib := coalesce(v_cat.bib_prefix, '') || lpad(v_next_number::text, v_width, '0');

        begin
          update public.registrations
          set bib_number = v_bib,
              payment_status = 'paid'
          where id = v_reg.id;
          exit;
        exception
          when unique_violation then
            if v_attempt = 3 then
              raise exception 'Could not assign BIB, please try again';
            end if;
        end;
      end loop;

      insert into public.audit_log (actor_id, action, target_id, metadata)
      values (
        v_actor,
        'payment_confirmed',
        v_reg.id,
        jsonb_build_object(
          'event_id', v_reg.event_id,
          'bib_number', v_bib,
          'provider', v_payment.provider,
          'provider_request_id', v_payment.provider_request_id,
          'fee_pct_applied', v_fee_pct,
          'platform_fee_amount', v_fee_amount,
          'net_organizer_amount', v_net_amount
        )
      );
    end if;

  elsif v_payment.order_type = 'merch' then
    if v_payment.merch_order_id is not null then
      select coalesce(v_organizer_id, mo.organizer_id)
      into v_organizer_id
      from public.merch_orders mo
      where mo.id = v_payment.merch_order_id;

      select
        case
          when coalesce(sum(oi.quantity * oi.unit_price), 0) > 0 then
            round(
              sum(oi.quantity * oi.unit_price * least(greatest(coalesce(mp.platform_fee_pct, v_default_merch_pct, 0.00), 0.00), 100.00))
              / sum(oi.quantity * oi.unit_price),
              2
            )
          else v_default_merch_pct
        end
      into v_fee_pct
      from public.merch_order_items oi
      join public.merch_variants mv on mv.id = oi.variant_id
      join public.merch_products mp on mp.id = mv.product_id
      where oi.order_id = v_payment.merch_order_id;
    end if;

    v_fee_pct := least(greatest(coalesce(v_fee_pct, v_default_merch_pct, 0.00), 0.00), 100.00);
    v_fee_amount := round(v_gross_amount * v_fee_pct / 100.0, 2);
    v_net_amount := v_gross_amount - v_fee_amount;
    v_settlement_status := 'unsettled';

  elsif v_payment.order_type = 'merch_checkout' then
    -- 098: the parent row is only the HitPay anchor. Each organizer order
    -- gets a completed child 'merch' row carrying its own commission
    -- snapshot; Track 2 payouts and finance pages read those children.
    -- Commission is on the item subtotal only, never the delivery fee.
    if v_payment.merch_checkout_id is null then
      raise exception 'Payment % has no linked merch checkout', v_payment.id;
    end if;

    select c.status into v_checkout_status
    from public.merch_checkouts c
    where c.id = v_payment.merch_checkout_id
    for update;

    if not found then
      raise exception 'Linked merch checkout not found';
    end if;

    v_fee_amount := 0.00;
    v_net_amount := 0.00;

    if v_checkout_status = 'cancelled' then
      -- Paid after the reservation lapsed: nothing to fulfil or settle. The
      -- charge must be refunded by an admin.
      insert into public.audit_log (actor_id, action, target_id, metadata)
      values (
        v_actor,
        'merch_checkout_paid_after_cancel',
        v_payment.merch_checkout_id,
        jsonb_build_object(
          'provider_request_id', v_payment.provider_request_id,
          'amount', v_payment.amount,
          'currency', v_payment.currency
        )
      );
    else
      for v_order in
        select
          mo.id,
          mo.organizer_id,
          mo.total_amount,
          mo.delivery_fee,
          coalesce(sum(oi.quantity * oi.unit_price), 0)::numeric(12,2) as items_subtotal,
          round(coalesce(sum(
            oi.quantity * oi.unit_price
            * least(greatest(coalesce(mp.platform_fee_pct, v_default_merch_pct, 0.00), 0.00), 100.00)
            / 100.0
          ), 0), 2)::numeric(10,2) as fee_amount
        from public.merch_orders mo
        left join public.merch_order_items oi on oi.order_id = mo.id
        left join public.merch_variants mv on mv.id = oi.variant_id
        left join public.merch_products mp on mp.id = mv.product_id
        where mo.checkout_id = v_payment.merch_checkout_id
          and mo.status <> 'cancelled'
        group by mo.id
        order by mo.created_at, mo.id
      loop
        insert into public.payments (
          order_type, merch_order_id, merch_checkout_id, parent_payment_id,
          organizer_id, runner_id, provider, provider_request_id, provider_payment_id,
          amount, currency, status, payment_rail,
          gross_amount, fee_pct_applied, platform_fee_amount, net_organizer_amount,
          settlement_status
        ) values (
          'merch', v_order.id, v_payment.merch_checkout_id, v_payment.id,
          v_order.organizer_id, v_payment.runner_id, 'split',
          v_payment.provider_request_id || ':' || v_order.id::text,
          coalesce(p_provider_payment_id, v_payment.provider_payment_id),
          v_order.total_amount, v_payment.currency, 'completed',
          coalesce(p_rail, v_payment.payment_rail),
          v_order.total_amount,
          case when v_order.items_subtotal > 0
               then round(v_order.fee_amount * 100.0 / v_order.items_subtotal, 2)
               else 0.00 end,
          v_order.fee_amount,
          v_order.total_amount - v_order.fee_amount,
          'unsettled'
        )
        on conflict (merch_order_id) where parent_payment_id is not null do nothing;

        v_fee_amount := v_fee_amount + v_order.fee_amount;
        v_net_amount := v_net_amount + (v_order.total_amount - v_order.fee_amount);
        v_children := v_children + 1;
      end loop;

      insert into public.audit_log (actor_id, action, target_id, metadata)
      values (
        v_actor,
        'merch_checkout_payment_confirmed',
        v_payment.merch_checkout_id,
        jsonb_build_object(
          'provider_request_id', v_payment.provider_request_id,
          'orders', v_children,
          'platform_fee_amount', v_fee_amount,
          'net_organizer_amount', v_net_amount
        )
      );
    end if;

    v_fee_pct := case when v_gross_amount > 0
                      then least(round(v_fee_amount * 100.0 / v_gross_amount, 2), 100.00)
                      else 0.00 end;
    v_settlement_status := 'not_applicable';
    v_organizer_id := null;

  elsif v_payment.order_type = 'photo_unlock' then
    -- 100: HD photo unlock. Paying marks the purchase paid (even one the
    -- runner had replaced with a newer purchase: they paid for it), unlocks
    -- the photos chosen at checkout that are still valid and counts them as
    -- used credits. Pelikat pool: 100% Pelikat revenue, never settled.
    -- Organizer pool: event photo rate, else the platform default.
    if v_payment.photo_purchase_id is null then
      raise exception 'Payment % has no linked photo purchase', v_payment.id;
    end if;

    select * into v_purchase
    from public.photo_purchases
    where id = v_payment.photo_purchase_id
    for update;

    if not found then
      raise exception 'Linked photo purchase not found';
    end if;

    if v_purchase.status <> 'paid' then
      update public.photo_purchases
      set status = 'paid', paid_at = now(), updated_at = now()
      where id = v_purchase.id;

      if v_purchase.kind <> 'all' then
        insert into public.photo_unlocks (purchase_id, runner_id, event_id, photo_id)
        select v_purchase.id, v_purchase.runner_id, v_purchase.event_id, sel.photo_id
        from (
          select ep.id as photo_id
          from public.event_photos ep
          where ep.id = any(v_purchase.selected_photo_ids)
            and ep.event_id = v_purchase.event_id
            and public.photo_seller(ep.owner_type) = v_purchase.seller
            and ep.original_path is not null
            and exists (
              select 1 from public.photo_tags pt
              where pt.event_id = ep.event_id and pt.storage_path = ep.storage_path
                and pt.runner_id = v_purchase.runner_id and pt.status in ('auto', 'confirmed')
            )
          order by ep.id
          limit v_purchase.credits_total
        ) sel
        on conflict (runner_id, photo_id) do update
          set purchase_id = excluded.purchase_id,
              unlocked_at = now()
          where not public.photo_purchase_payment_ok(public.photo_unlocks.purchase_id);
        get diagnostics v_unlocked = row_count;

        update public.photo_purchases
        set credits_used = least(v_unlocked, credits_total)
        where id = v_purchase.id;
      end if;
    end if;

    if v_purchase.seller = 'pelikat' then
      v_fee_pct := 100.00;
      v_fee_amount := v_gross_amount;
      v_net_amount := 0.00;
      v_settlement_status := 'not_applicable';
      v_organizer_id := null;
    else
      select least(greatest(coalesce(e.photo_fee_pct, v_default_photo_pct, 0.00), 0.00), 100.00)
      into v_fee_pct
      from public.events e
      where e.id = v_purchase.event_id;

      v_fee_pct := coalesce(v_fee_pct, v_default_photo_pct, 0.00);
      v_fee_amount := round(v_gross_amount * v_fee_pct / 100.0, 2);
      v_net_amount := v_gross_amount - v_fee_amount;
      v_settlement_status := 'unsettled';
      v_organizer_id := v_purchase.organizer_id;
    end if;

    insert into public.audit_log (actor_id, action, target_id, metadata)
    values (
      v_actor,
      'photo_unlock_payment',
      v_purchase.id,
      jsonb_build_object(
        'provider_request_id', v_payment.provider_request_id,
        'purchase_number', v_purchase.purchase_number,
        'seller', v_purchase.seller,
        'kind', v_purchase.kind,
        'was_status', v_purchase.status,
        'photos_unlocked', v_unlocked,
        'amount', v_payment.amount,
        'platform_fee_amount', v_fee_amount
      )
    );

  elsif v_payment.order_type = 'organizer_subscription' then
    if v_payment.organizer_id is null then
      raise exception 'Payment % has no linked organizer', v_payment.id;
    end if;

    select nullif((s.value->>'duration_days')::numeric, 0)
    into v_sub_days
    from public.platform_settings s
    where s.key = 'organizer_subscription_price';

    update public.organizers
    set sub_expires_at = greatest(coalesce(sub_expires_at, now()), now())
          + least(greatest(coalesce(v_sub_days, 365), 1), 3650)::int * interval '1 day',
        is_active = true
    where id = v_payment.organizer_id;

    select contact_email into v_org_email
    from public.organizers
    where id = v_payment.organizer_id;

    v_fee_pct := 0.00;
    v_fee_amount := v_gross_amount;
    v_net_amount := 0.00;
    v_settlement_status := 'not_applicable';

    insert into public.audit_log (actor_id, action, target_id, metadata, actor_email)
    values (
      v_actor,
      'organizer_subscription_payment',
      v_payment.organizer_id,
      jsonb_build_object(
        'amount', v_payment.amount,
        'currency', v_payment.currency,
        'payment_provider', v_payment.provider,
        'payment_reference', v_payment.provider_request_id
      ),
      v_org_email
    );
  end if;

  update public.payments
  set status = 'completed',
      provider_payment_id = coalesce(p_provider_payment_id, provider_payment_id),
      payment_rail = coalesce(p_rail, payment_rail),
      organizer_id = coalesce(v_organizer_id, organizer_id),
      gross_amount = v_gross_amount,
      fee_pct_applied = v_fee_pct,
      platform_fee_amount = v_fee_amount,
      net_organizer_amount = v_net_amount,
      settlement_status = v_settlement_status,
      updated_at = now()
  where id = v_payment.id;

  return v_payment.id;
end;
$$;

revoke execute on function public.confirm_payment(text, text, text) from public;
revoke execute on function public.confirm_payment(text, text, text) from anon;
revoke execute on function public.confirm_payment(text, text, text) from authenticated;
grant execute on function public.confirm_payment(text, text, text) to service_role;

comment on function public.confirm_payment(text, text, text)
  is '059/090 webhook confirm; since 097 atomically snapshots gross_amount, fee_pct_applied, platform_fee_amount (percentage-only, no tax), net_organizer_amount, and settlement_status; since 098 a merch_checkout parent inserts one completed child merch row per organizer order (commission on items only, delivery fee passed through); since 100 a photo_unlock marks its photo purchase paid, unlocks the photos chosen at checkout and snapshots the fee (Pelikat pool 100% / not_applicable; organizer pool coalesce(event.photo_fee_pct, default_photo_fee_pct))';

-- ── 16. CLAIM PAYMENT SLOT (098 + p_photo_purchase_id) ───────────────────────
drop function if exists public.claim_payment_slot(text, uuid, uuid, uuid, uuid, numeric, text, uuid);

create or replace function public.claim_payment_slot(
  p_order_type text,
  p_registration_id uuid,
  p_merch_order_id uuid,
  p_organizer_id uuid,
  p_runner_id uuid,
  p_amount numeric,
  p_currency text default 'MYR',
  p_merch_checkout_id uuid default null,
  p_photo_purchase_id uuid default null
) returns table(provider_request_id text, is_reservation boolean, in_progress boolean)
  language plpgsql
  security definer
  set search_path = ''
  as $$
declare
  v_existing public.payments;
  v_new      public.payments;
  v_req      text;
  v_isres    boolean;
  v_prog     boolean;
begin
  if p_order_type not in ('registration','merch','merch_checkout','organizer_subscription','photo_unlock') then
    raise exception 'Invalid order type: %', p_order_type;
  end if;

  if p_order_type = 'merch_checkout' and p_merch_checkout_id is null then
    raise exception 'merch_checkout payments need a checkout id';
  end if;

  if p_order_type = 'photo_unlock' and p_photo_purchase_id is null then
    raise exception 'photo_unlock payments need a photo purchase id';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Invalid amount';
  end if;

  -- Serialize concurrent claims for the same logical order (A-3). Lock stays FIRST.
  perform pg_advisory_xact_lock(
    hashtextextended(
      coalesce(
        concat_ws(':', p_order_type, p_registration_id::text, p_merch_order_id::text,
                  p_organizer_id::text, p_merch_checkout_id::text,
                  p_photo_purchase_id::text),
        'x'
      ),
      0
    )
  );

  -- Reusable row = a REAL HitPay PR id (sentinels excluded, see 0635).
  select *
  into v_existing
  from public.payments
  where order_type = p_order_type
    and status = 'pending'
    and payments.provider_request_id not like 'pending:%'
    and (
      (p_registration_id is not null and registration_id = p_registration_id)
      or (p_merch_order_id is not null and merch_order_id = p_merch_order_id)
      or (p_merch_checkout_id is not null and merch_checkout_id = p_merch_checkout_id)
      or (p_photo_purchase_id is not null and photo_purchase_id = p_photo_purchase_id)
      or (p_organizer_id is not null and organizer_id = p_organizer_id)
    )
  order by created_at
  limit 1;

  if found then
    v_req := v_existing.provider_request_id; v_isres := false; v_prog := false;
  elsif exists (
    select 1
    from public.payments
    where order_type = p_order_type
      and status = 'pending'
      and payments.provider_request_id like 'pending:%'
      and (
        (p_registration_id is not null and registration_id = p_registration_id)
        or (p_merch_order_id is not null and merch_order_id = p_merch_order_id)
        or (p_merch_checkout_id is not null and merch_checkout_id = p_merch_checkout_id)
        or (p_photo_purchase_id is not null and photo_purchase_id = p_photo_purchase_id)
        or (p_organizer_id is not null and organizer_id = p_organizer_id)
      )
  ) then
    v_req := null; v_isres := false; v_prog := true;
  else
    v_new.provider_request_id := 'pending:' || gen_random_uuid()::text;

    insert into public.payments (
      order_type, registration_id, merch_order_id, merch_checkout_id, photo_purchase_id, organizer_id, runner_id,
      provider, provider_request_id, amount, currency, status
    ) values (
      p_order_type, p_registration_id, p_merch_order_id, p_merch_checkout_id, p_photo_purchase_id, p_organizer_id, p_runner_id,
      'hitpay', v_new.provider_request_id, p_amount, p_currency, 'pending'
    );

    v_req := v_new.provider_request_id; v_isres := true; v_prog := false;
  end if;

  return query select v_req, v_isres, v_prog;
end;
$$;

revoke execute on function public.claim_payment_slot(text, uuid, uuid, uuid, uuid, numeric, text, uuid, uuid) from public;
revoke execute on function public.claim_payment_slot(text, uuid, uuid, uuid, uuid, numeric, text, uuid, uuid) from anon;
revoke execute on function public.claim_payment_slot(text, uuid, uuid, uuid, uuid, numeric, text, uuid, uuid) from authenticated;
grant execute on function public.claim_payment_slot(text, uuid, uuid, uuid, uuid, numeric, text, uuid, uuid) to service_role;

comment on function public.claim_payment_slot(text, uuid, uuid, uuid, uuid, numeric, text, uuid, uuid)
  is 'serialized claim-or-reuse of the pending payments row (A-3, since 062; tri-state since 063 — see the 0635/065 comments for the sentinel runbook). 098 adds p_merch_checkout_id (merch_checkout), 100 adds p_photo_purchase_id (photo_unlock). service_role only';

-- ── 17. PAYOUTS (098 + photo_sales branch) ───────────────────────────────────
create or replace function public.generate_ready_payouts()
returns setof public.payout_batches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_group       record;
  v_batch       public.payout_batches;
  v_payment_ids uuid[];
  v_gross       numeric(12,2);
  v_fee         numeric(12,2);
  v_net         numeric(12,2);
begin
  perform pg_advisory_xact_lock(hashtextextended('generate_ready_payouts', 0));

  for v_group in
    with eligible_payments as (
      -- Event registrations eligible once events.reg_close < now() or event is closed
      select
        p.id as payment_id,
        coalesce(p.organizer_id, e.organizer_id) as organizer_id,
        'event_registration'::text as scope_type,
        e.id as event_id,
        coalesce(e.reg_close, now()) as period_closed_at,
        coalesce(p.gross_amount, p.amount) as gross_amount,
        coalesce(p.platform_fee_amount, 0.00) as fee_amount,
        coalesce(p.net_organizer_amount, p.amount - coalesce(p.platform_fee_amount, 0.00)) as net_amount
      from public.payments p
      join public.registrations r on r.id = p.registration_id
      join public.events e on e.id = r.event_id
      where p.order_type = 'registration'
        and p.status = 'completed'
        and p.settlement_status = 'unsettled'
        and (
          e.status = 'closed'
          or (e.reg_close is not null and e.reg_close < now())
        )
        and not exists (
          select 1 from public.payout_items pi where pi.payment_id = p.id
        )

      union all

      -- Merch orders (legacy single-order payments and 098 checkout child
      -- rows) eligible once every ordered product's order_deadline has
      -- passed and the order was not cancelled.
      select
        p.id as payment_id,
        coalesce(p.organizer_id, mo.organizer_id) as organizer_id,
        'merch_deadline'::text as scope_type,
        mo.event_id as event_id,
        dl.closed_at as period_closed_at,
        coalesce(p.gross_amount, p.amount) as gross_amount,
        coalesce(p.platform_fee_amount, 0.00) as fee_amount,
        coalesce(p.net_organizer_amount, p.amount - coalesce(p.platform_fee_amount, 0.00)) as net_amount
      from public.payments p
      join public.merch_orders mo on mo.id = p.merch_order_id
      join lateral (
        select
          bool_and(mp.order_deadline < now()) as all_closed,
          max(mp.order_deadline) as closed_at
        from public.merch_order_items oi
        join public.merch_variants mv on mv.id = oi.variant_id
        join public.merch_products mp on mp.id = mv.product_id
        where oi.order_id = mo.id
      ) dl on true
      where p.order_type = 'merch'
        and p.status = 'completed'
        and p.settlement_status = 'unsettled'
        and mo.status in ('confirmed', 'ready', 'collected', 'shipped', 'delivered')
        and dl.all_closed = true
        and dl.closed_at is not null
        and not exists (
          select 1 from public.payout_items pi where pi.payment_id = p.id
        )

      union all

      -- 100: organizer-owned photo sales, payable once the event date has
      -- passed and the sale is at least 7 days old (refund window). Pelikat
      -- photo sales are not_applicable and never reach this query.
      select
        p.id as payment_id,
        p.organizer_id,
        'photo_sales'::text as scope_type,
        pp.event_id as event_id,
        pp.paid_at + interval '7 days' as period_closed_at,
        coalesce(p.gross_amount, p.amount) as gross_amount,
        coalesce(p.platform_fee_amount, 0.00) as fee_amount,
        coalesce(p.net_organizer_amount, p.amount - coalesce(p.platform_fee_amount, 0.00)) as net_amount
      from public.payments p
      join public.photo_purchases pp on pp.id = p.photo_purchase_id
      join public.events e on e.id = pp.event_id
      where p.order_type = 'photo_unlock'
        and p.status = 'completed'
        and p.settlement_status = 'unsettled'
        and p.organizer_id is not null
        and pp.seller = 'organizer'
        and pp.paid_at is not null
        and pp.paid_at < now() - interval '7 days'
        and e.event_date < (now() at time zone 'Asia/Kuala_Lumpur')::date
        and not exists (
          select 1 from public.payout_items pi where pi.payment_id = p.id
        )
    )
    select
      ep.organizer_id,
      ep.scope_type,
      ep.event_id,
      max(ep.period_closed_at) as period_closed_at,
      sum(ep.gross_amount)::numeric(12,2) as gross_total,
      sum(ep.fee_amount)::numeric(12,2) as fee_total,
      sum(ep.net_amount)::numeric(12,2) as net_payout,
      array_agg(ep.payment_id) as payment_ids
    from eligible_payments ep
    where ep.organizer_id is not null
    group by ep.organizer_id, ep.scope_type, ep.event_id
    having count(*) > 0
  loop
    with locked as (
      select
        p.id,
        coalesce(p.gross_amount, p.amount) as gross_amount,
        coalesce(p.platform_fee_amount, 0.00) as fee_amount,
        coalesce(p.net_organizer_amount, p.amount - coalesce(p.platform_fee_amount, 0.00)) as net_amount
      from public.payments p
      left join public.merch_orders mo
        on v_group.scope_type = 'merch_deadline' and mo.id = p.merch_order_id
      where p.id = any(v_group.payment_ids)
        and p.status = 'completed'
        and p.settlement_status = 'unsettled'
        and (
          v_group.scope_type <> 'merch_deadline'
          or mo.status in ('confirmed', 'ready', 'collected', 'shipped', 'delivered')
        )
        and not exists (
          select 1 from public.payout_items pi where pi.payment_id = p.id
        )
      order by p.id
      for update of p
    )
    select
      coalesce(array_agg(l.id order by l.id), '{}'),
      coalesce(sum(l.gross_amount), 0.00)::numeric(12,2),
      coalesce(sum(l.fee_amount), 0.00)::numeric(12,2),
      coalesce(sum(l.net_amount), 0.00)::numeric(12,2)
    into v_payment_ids, v_gross, v_fee, v_net
    from locked l;

    if cardinality(v_payment_ids) = 0 then
      continue;
    end if;

    insert into public.payout_batches (
      organizer_id,
      scope_type,
      event_id,
      period_closed_at,
      gross_total,
      fee_total,
      net_payout,
      status
    ) values (
      v_group.organizer_id,
      v_group.scope_type,
      v_group.event_id,
      v_group.period_closed_at,
      v_gross,
      v_fee,
      v_net,
      'ready'
    )
    returning * into v_batch;

    insert into public.payout_items (
      payout_batch_id,
      payment_id,
      gross_amount,
      fee_amount,
      net_amount
    )
    select
      v_batch.id,
      p.id,
      coalesce(p.gross_amount, p.amount),
      coalesce(p.platform_fee_amount, 0.00),
      coalesce(p.net_organizer_amount, p.amount - coalesce(p.platform_fee_amount, 0.00))
    from public.payments p
    where p.id = any(v_payment_ids);

    update public.payments
    set settlement_status = 'queued',
        updated_at = now()
    where id = any(v_payment_ids);

    return next v_batch;
  end loop;

  return;
end;
$$;

revoke execute on function public.generate_ready_payouts() from public, anon, authenticated;
grant execute on function public.generate_ready_payouts() to service_role;

-- ── 18. BACKFILL ─────────────────────────────────────────────────────────────
-- Photos that already have tags or queue items become organizer-owned
-- event_photos rows, waiting for their watermark (hidden from runner
-- galleries until `manage.py watermark_photos --pending` has run).
insert into public.event_photos (event_id, organizer_id, batch_id, storage_path, owner_type, owner_name, original_path)
select distinct on (src.event_id, src.storage_path)
  src.event_id, e.organizer_id, b.id, src.storage_path, 'organizer', left(o.name, 60), src.storage_path
from (
  select t.event_id, t.storage_path, t.batch_id, t.created_at from public.photo_tags t
  union all
  select i.event_id, i.storage_path, i.batch_id, i.created_at from public.photo_batch_items i
) src
join public.events e on e.id = src.event_id
join public.organizers o on o.id = e.organizer_id
left join public.photo_batches b on b.id = src.batch_id
where src.event_id is not null
  and coalesce(src.storage_path, '') <> ''
  and coalesce(o.name, '') <> ''
order by src.event_id, src.storage_path, src.created_at desc
on conflict (event_id, storage_path) do nothing;
