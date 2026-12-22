-- ============================================================================
-- Migration 104: a link on every race photo (extends Track 5, migration 100)
--
-- The photo worker prints one link line at the bottom of each watermarked copy:
--   third_party → the photographer's contact link (as entered at upload)
--   organizer   → the organizer's own link, or the event's Pelikat page
--   pelikat     → the event's Pelikat page
-- The worker builds the Pelikat page URL from PUBLIC_SITE_URL + events.slug, so
-- only links somebody typed are stored here.
--
--   1. Organizer photos may carry external_contact_url (never a note). The
--      runner gallery already returns it as contact_url.
--   2. photo_normalize_owner(): keeps an organizer's optional link.
--   3. claim_photo_batch_items(): also returns contact_url and event_slug.
--
-- Safe to apply before or after the API deploy: an old worker ignores the new
-- columns, and a new worker without them prints no link.
-- ============================================================================

-- ── 1. CONTACT RULE ──────────────────────────────────────────────────────────
alter table public.event_photos
  drop constraint if exists event_photos_contact_check,
  add constraint event_photos_contact_check check (
    case owner_type
      when 'third_party' then external_contact_url is not null or external_contact_note is not null
      when 'organizer'   then external_contact_note is null
      else external_contact_url is null and external_contact_note is null
    end
  );

-- ── 2. OWNER VALIDATION (100 + the organizer's optional link) ────────────────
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
    if v_url is not null and (v_url !~ '^https://\S{4,}$' or char_length(v_url) > 300) then
      raise exception 'Your link must start with https://' using errcode = '22023';
    end if;
    return jsonb_build_object('type', 'organizer', 'name', v_name, 'contact_url', v_url, 'contact_note', null);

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

-- ── 3. CLAIM (100 + link columns) ────────────────────────────────────────────
-- The return type changes, so the function is dropped and granted again.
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
  watermarked_path text,
  contact_url      text,
  event_slug       text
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
         ep.id, ep.owner_type, ep.owner_name, ep.original_path, ep.watermarked_path,
         ep.external_contact_url, e.slug
    from claimed c
    join public.photo_batches b on b.id = c.batch_id
    left join public.events e on e.id = c.event_id
    left join public.event_photos ep
      on ep.event_id = c.event_id and ep.storage_path = c.storage_path;
end;
$$;

revoke execute on function public.claim_photo_batch_items(integer) from public, anon, authenticated;
grant execute on function public.claim_photo_batch_items(integer) to service_role;
