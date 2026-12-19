-- ============================================================================
-- 099 — Track 4: part-timer REPC scanner links + representative proof
-- Spec: docs/2026-12-13-track-4-repc-scanner-links-representative-proof-spec.md
--
-- 1. repc_scanner_tokens: time-limited, revocable, event-scoped links. Only
--    sha256(token) is stored; scanner RPCs are service-role only and validate
--    the token under a row lock in the same transaction as the check-in.
-- 2. repc_collections: collection_method self | proxy_consent | proxy_qr_proof
--    ('proxy' rows migrate to proxy_consent), representative proof columns,
--    scanner/staff attribution, read policies for owner organizer + admin.
-- 3. One internal check-in core used by organizer sessions
--    (repc_check_in_with_merch / repc_check_in_registration) and scanner links
--    (repc_scanner_check_in). Collector verification, consent-code use and the
--    audit row now happen inside the transaction: the old route-side
--    `update repc_collections` matched 0 rows (RLS on, no policies).
-- 4. merch_collect_for_runner split into merch_collect_core + wrapper.
-- 5. Private bucket repc-proxy-proofs (encrypted blobs written by pelikat-api;
--    no storage policies) and a daily 30-days-after-event purge.
-- 6. audit.redact_sensitive drops the representative proof fields (and merch
--    shipping addresses) from audit_log snapshots.
-- ============================================================================

-- ── 1. SCANNER TOKENS ───────────────────────────────────────────────────────
create table public.repc_scanner_tokens (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references public.events(id) on delete cascade,
  organizer_id  uuid not null references public.organizers(id) on delete cascade,
  token_hash    text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  label         text not null check (char_length(label) between 1 and 60),
  expires_at    timestamptz not null,
  revoked_at    timestamptz,
  revoked_by    uuid,
  created_by    uuid not null,
  last_used_at  timestamptz,
  scan_count    integer not null default 0 check (scan_count >= 0),
  created_at    timestamptz not null default now(),
  constraint repc_scanner_tokens_lifetime check (
    expires_at > created_at and expires_at <= created_at + interval '7 days'
  )
);

create index repc_scanner_tokens_event_idx on public.repc_scanner_tokens (event_id, expires_at desc);

alter table public.repc_scanner_tokens enable row level security;

create policy "organizer reads own scanner links" on public.repc_scanner_tokens
  for select to authenticated
  using (organizer_id = public.get_my_organizer_id());

create policy "admin reads scanner links" on public.repc_scanner_tokens
  for select to authenticated
  using (coalesce(public.is_admin(), false));

-- No client writes; the hash column is never readable by clients.
revoke all on public.repc_scanner_tokens from public, anon, authenticated;
grant select (id, event_id, organizer_id, label, expires_at, revoked_at, revoked_by,
              created_by, last_used_at, scan_count, created_at)
  on public.repc_scanner_tokens to authenticated;
grant all on public.repc_scanner_tokens to service_role;

-- ── 2. REPC COLLECTIONS ─────────────────────────────────────────────────────
alter table public.repc_collections
  drop constraint if exists repc_collections_collection_method_check;

update public.repc_collections set collection_method = 'proxy_consent' where collection_method = 'proxy';

alter table public.repc_collections
  add column representative_name text,
  add column representative_phone text,
  add column representative_ic_encrypted text,
  add column representative_photo_path text,
  add column representative_ic_photo_path text,
  add column proof_captured_at timestamptz,
  add column proof_purged_at timestamptz,
  add column scanner_token_id uuid references public.repc_scanner_tokens(id) on delete set null,
  add column staff_label text;

alter table public.repc_collections
  add constraint repc_collections_collection_method_check
    check (collection_method in ('self', 'proxy_consent', 'proxy_qr_proof')),
  add constraint repc_collections_representative_proof check (
    case collection_method
      when 'proxy_qr_proof' then
        representative_name is not null and representative_phone is not null
        and proof_captured_at is not null
        and (
          (representative_photo_path is not null and representative_ic_photo_path is not null)
          or proof_purged_at is not null
        )
      else
        representative_name is null and representative_phone is null
        and representative_ic_encrypted is null and representative_photo_path is null
        and representative_ic_photo_path is null and proof_captured_at is null
        and proof_purged_at is null
    end
  ),
  add constraint repc_collections_consent_proxy check (
    collection_method <> 'proxy_consent'
    or (consent_code_id is not null and collector_registration_id is not null)
  ) not valid;

-- Validate only if the live 'proxy' rows already carry both ids; otherwise the
-- constraint stays NOT VALID (enforced for new rows only).
do $$
begin
  if not exists (
    select 1 from public.repc_collections
    where collection_method = 'proxy_consent'
      and (consent_code_id is null or collector_registration_id is null)
  ) then
    alter table public.repc_collections validate constraint repc_collections_consent_proxy;
  end if;
end $$;

create index if not exists repc_collections_scanner_token_idx on public.repc_collections (scanner_token_id);

create policy "organizer reads own collections" on public.repc_collections
  for select to authenticated
  using (organizer_id = public.get_my_organizer_id());

create policy "admin reads collections" on public.repc_collections
  for select to authenticated
  using (coalesce(public.is_admin(), false));

-- Reads only, and never the encrypted IC; all writes go through the RPCs.
revoke all on public.repc_collections from public, anon, authenticated;
grant select (id, registration_id, organizer_id, collected_by, collected_at, is_proxy,
              consent_code_id, shirt_size, shirt_inventory_id, collected_by_user_id,
              event_id, runner_id, bib_number, runner_name, collector_registration_id,
              collector_runner_id, collector_bib_number, collector_name, collection_method,
              qr_verified_at, remaining_qty_after, staff_email, notes,
              representative_name, representative_phone, proof_captured_at, proof_purged_at,
              scanner_token_id, staff_label)
  on public.repc_collections to authenticated;
grant all on public.repc_collections to service_role;

-- ── 3. AUDIT REDACTION ──────────────────────────────────────────────────────
create or replace function audit.redact_sensitive(p_json jsonb)
returns jsonb
language sql
stable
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
        'shipping_address'
      ]::text[]) || jsonb_build_object('full_name', 'REDACTED')
    else
      p_json - array[
        'ic_encrypted','ic_document_path','ic_document_mime',
        'ic_document_uploaded_at','emergency_contact_name',
        'emergency_contact_phone','phone','dob',
        'representative_phone','representative_ic_encrypted',
        'representative_photo_path','representative_ic_photo_path',
        'shipping_address'
      ]::text[]
  end;
$$;

-- ── 4. TOKEN HELPERS ────────────────────────────────────────────────────────
-- Errors a scanner page should turn into its "link not usable" screen carry
-- SQLSTATE RS401 so the route can tell them apart from check-in failures.
create or replace function public.repc_scanner_token_check(p_token_hash text, p_lock boolean default false)
  returns public.repc_scanner_tokens
  language plpgsql
  security definer
  set search_path = ''
  as $$
declare
  v_token public.repc_scanner_tokens;
begin
  if p_lock then
    select t.* into v_token from public.repc_scanner_tokens t
    where t.token_hash = lower(coalesce(p_token_hash, '')) for update of t;
  else
    select t.* into v_token from public.repc_scanner_tokens t
    where t.token_hash = lower(coalesce(p_token_hash, ''));
  end if;

  if v_token.id is null then
    raise exception 'This scanner link is not valid' using errcode = 'RS401';
  end if;
  if v_token.revoked_at is not null then
    raise exception 'This scanner link was revoked' using errcode = 'RS401';
  end if;
  if v_token.expires_at <= now() then
    raise exception 'This scanner link has expired' using errcode = 'RS401';
  end if;
  if not exists (
    select 1 from public.events e
    join public.organizers o on o.id = e.organizer_id
    where e.id = v_token.event_id
      and e.organizer_id = v_token.organizer_id
      and e.status <> 'draft'
      and o.is_active
  ) then
    raise exception 'This scanner link is no longer available' using errcode = 'RS401';
  end if;

  return v_token;
end;
$$;

revoke all on function public.repc_scanner_token_check(text, boolean) from public, anon, authenticated;

create or replace function public.repc_scanner_session(p_token_hash text)
  returns table(status text, token_id uuid, event_id uuid, event_name text, event_date date,
                label text, expires_at timestamptz, shirt_stock jsonb)
  language plpgsql
  security definer
  set search_path = ''
  as $$
declare
  v_token public.repc_scanner_tokens;
  v_status text := 'valid';
begin
  begin
    v_token := public.repc_scanner_token_check(p_token_hash, false);
  exception when sqlstate 'RS401' then
    v_status := case
      when sqlerrm like '%revoked%' then 'revoked'
      when sqlerrm like '%expired%' then 'expired'
      when sqlerrm like '%not valid%' then 'invalid'
      else 'unavailable'
    end;
  end;

  if v_status <> 'valid' then
    return query select v_status, null::uuid, null::uuid, null::text, null::date,
                        null::text, null::timestamptz, null::jsonb;
    return;
  end if;

  return query
  select 'valid'::text, v_token.id, e.id, e.name, e.event_date, v_token.label, v_token.expires_at,
         coalesce((
           select jsonb_agg(jsonb_build_object('size', esi.size,
                                               'remaining', esi.initial_qty - esi.claimed_qty)
                            order by array_position(array['XS','S','M','L','XL','XXL','3XL'], esi.size), esi.size)
           from public.event_shirt_inventory esi where esi.event_id = e.id
         ), '[]'::jsonb)
  from public.events e where e.id = v_token.event_id;
end;
$$;

revoke all on function public.repc_scanner_session(text) from public, anon, authenticated;
grant execute on function public.repc_scanner_session(text) to service_role;

create or replace function public.repc_create_scanner_token(
  p_event_id uuid,
  p_label text,
  p_expires_at timestamptz,
  p_token_hash text
) returns table(id uuid, label text, expires_at timestamptz, created_at timestamptz)
  language plpgsql
  security definer
  set search_path = ''
  as $$
declare
  v_org uuid := public.get_my_organizer_id();
  v_admin boolean := coalesce(public.is_admin(), false);
  v_event record;
  v_label text := btrim(coalesce(p_label, ''));
  v_row public.repc_scanner_tokens;
begin
  select e.id, e.organizer_id, e.status into v_event from public.events e where e.id = p_event_id;
  if v_event.id is null or (not v_admin and (v_org is null or v_event.organizer_id <> v_org)) then
    raise exception 'Event not found';
  end if;
  if not exists (select 1 from public.organizers o where o.id = v_event.organizer_id and o.is_active) then
    raise exception 'Organizer account is not active';
  end if;
  if v_event.status = 'draft' then
    raise exception 'Publish the event before sharing a scanner link';
  end if;
  if char_length(v_label) not between 1 and 60 then
    raise exception 'Give the link a name (up to 60 characters)';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid scanner token';
  end if;
  if p_expires_at is null or p_expires_at <= now() + interval '1 minute' then
    raise exception 'The link must expire in the future';
  end if;
  if p_expires_at > now() + interval '7 days' then
    raise exception 'A scanner link can last at most 7 days';
  end if;

  perform 1 from public.events e where e.id = p_event_id for update;
  if (select count(*) from public.repc_scanner_tokens t
      where t.event_id = p_event_id and t.revoked_at is null and t.expires_at > now()) >= 20 then
    raise exception 'This event already has 20 active scanner links. Revoke one first.';
  end if;

  insert into public.repc_scanner_tokens (event_id, organizer_id, token_hash, label, expires_at, created_by)
  values (p_event_id, v_event.organizer_id, p_token_hash, v_label, p_expires_at, auth.uid())
  returning * into v_row;

  insert into public.audit_log (actor_id, actor_email, action, target_id, metadata)
  values (auth.uid(), auth.jwt() ->> 'email', 'repc_scanner_link_created', v_row.id,
          jsonb_build_object('event_id', p_event_id, 'label', v_label, 'expires_at', p_expires_at));

  return query select v_row.id, v_row.label, v_row.expires_at, v_row.created_at;
end;
$$;

revoke all on function public.repc_create_scanner_token(uuid, text, timestamptz, text) from public, anon;
grant execute on function public.repc_create_scanner_token(uuid, text, timestamptz, text) to authenticated;

create or replace function public.repc_revoke_scanner_token(p_token_id uuid)
  returns boolean
  language plpgsql
  security definer
  set search_path = ''
  as $$
declare
  v_org uuid := public.get_my_organizer_id();
  v_admin boolean := coalesce(public.is_admin(), false);
  v_token public.repc_scanner_tokens;
begin
  select t.* into v_token from public.repc_scanner_tokens t where t.id = p_token_id for update;
  if v_token.id is null or (not v_admin and (v_org is null or v_token.organizer_id <> v_org)) then
    return false;
  end if;
  if v_token.revoked_at is not null then
    return true;
  end if;

  update public.repc_scanner_tokens
  set revoked_at = now(), revoked_by = auth.uid()
  where id = p_token_id;

  insert into public.audit_log (actor_id, actor_email, action, target_id, metadata)
  values (auth.uid(), auth.jwt() ->> 'email', 'repc_scanner_link_revoked', p_token_id,
          jsonb_build_object('event_id', v_token.event_id, 'label', v_token.label,
                             'scan_count', v_token.scan_count));
  return true;
end;
$$;

revoke all on function public.repc_revoke_scanner_token(uuid) from public, anon;
grant execute on function public.repc_revoke_scanner_token(uuid) to authenticated;

-- ── 5. MERCH HAND-OVER CORE ─────────────────────────────────────────────────
-- p_organizer_id null = admin (any organizer). Body otherwise unchanged from 098.
create or replace function public.merch_collect_core(
  p_organizer_id uuid,
  p_event_id uuid,
  p_runner_id uuid,
  p_actor_user_id uuid,
  p_actor_email text,
  p_scanner_token_id uuid
)
  returns table(order_id uuid, order_number text, item_count integer, collected boolean)
  language plpgsql
  security definer
  set search_path = ''
  as $function$
declare
  v_event_organizer uuid;
  v_collected uuid[];
begin
  select e.organizer_id into v_event_organizer
  from public.events e
  where e.id = p_event_id;

  if v_event_organizer is null
     or (p_organizer_id is not null and v_event_organizer <> p_organizer_id) then
    raise exception 'Not allowed to hand over merch for this event';
  end if;

  if p_organizer_id is not null and not exists (
    select 1 from public.organizers o where o.id = p_organizer_id and o.is_active
  ) then
    raise exception 'Organizer account is not active';
  end if;

  perform 1
  from public.registrations r
  where r.event_id = p_event_id
    and r.runner_id = p_runner_id
    and r.checked_in
  for update of r;

  if not found then
    raise exception 'Runner has not checked in at REPC for this event';
  end if;

  with done as (
    update public.merch_orders mo
    set status       = 'collected',
        collected_at = now(),
        updated_at   = now()
    where mo.event_id = p_event_id
      and mo.runner_id = p_runner_id
      and mo.fulfillment_method = 'pickup'
      and mo.status = 'ready'
    returning mo.id
  )
  select coalesce(array_agg(done.id), '{}') into v_collected from done;

  if cardinality(v_collected) > 0 then
    insert into public.audit_log (actor_id, actor_email, action, target_id, metadata)
    values (p_actor_user_id, p_actor_email, 'merch.collected_at_repc', p_runner_id,
            jsonb_strip_nulls(jsonb_build_object('event_id', p_event_id, 'order_ids', to_jsonb(v_collected),
                                                 'scanner_token_id', p_scanner_token_id)));
  end if;

  return query
  select mo.id, mo.order_number,
         coalesce((select sum(oi.quantity)::int from public.merch_order_items oi
                   where oi.order_id = mo.id), 0),
         mo.id = any(v_collected)
  from public.merch_orders mo
  where mo.event_id = p_event_id
    and mo.runner_id = p_runner_id
    and mo.fulfillment_method = 'pickup'
    and (mo.id = any(v_collected) or mo.status = 'confirmed')
  order by mo.created_at;
end;
$function$;

revoke all on function public.merch_collect_core(uuid, uuid, uuid, uuid, text, uuid) from public, anon, authenticated;

create or replace function public.merch_collect_for_runner(
  p_event_id uuid,
  p_runner_id uuid
)
  returns table(order_id uuid, order_number text, item_count integer, collected boolean)
  language plpgsql
  security definer
  set search_path = ''
  as $function$
declare
  v_organizer_id uuid := public.get_my_organizer_id();
  v_is_admin boolean := coalesce(public.is_admin(), false);
begin
  if not v_is_admin and v_organizer_id is null then
    raise exception 'Not allowed to hand over merch for this event';
  end if;

  return query
  select * from public.merch_collect_core(
    case when v_is_admin then null else v_organizer_id end,
    p_event_id, p_runner_id, auth.uid(), auth.jwt() ->> 'email', null);
end;
$function$;

revoke all on function public.merch_collect_for_runner(uuid, uuid) from public, anon, authenticated;

-- ── 6. CHECK-IN CORE ────────────────────────────────────────────────────────
-- p_organizer_id null = admin. Returns one row; never raises for business
-- rule failures (callers map success=false to a message).
create or replace function public.repc_check_in_core(
  p_organizer_id uuid,
  p_actor_user_id uuid,
  p_actor_email text,
  p_actor_label text,
  p_scanner_token_id uuid,
  p_event_id uuid,
  p_runner_id uuid,
  p_bib_number text,
  p_method text,
  p_consent_code text,
  p_collector_registration_id uuid,
  p_representative jsonb
)
  returns table(success boolean, message text, registration_id uuid, bib_number text,
                runner_name text, shirt_size text, remaining_qty integer, already_checked_in boolean)
  language plpgsql
  security definer
  set search_path = ''
  as $function$
declare
  v_reg record;
  v_col_id uuid;
  v_col_runner uuid;
  v_col_bib text;
  v_col_name text;
  v_inventory_id uuid;
  v_remaining integer;
  v_consent_id uuid;
  v_method text := coalesce(p_method, 'self');
  v_rep_name text;
  v_rep_phone text;
  v_rep_ic text;
  v_rep_face text;
  v_rep_ic_photo text;
  v_prefix text;
  v_notes text;
begin
  if v_method not in ('self', 'proxy_consent', 'proxy_qr_proof') then
    return query select false, 'Unknown collection method'::text, null::uuid, null::text, null::text, null::text, null::integer, false;
    return;
  end if;

  select
    r.id,
    r.event_id,
    r.organizer_id,
    r.runner_id,
    r.bib_number,
    r.checked_in,
    rp.full_name,
    nullif(rp.t_shirt_size, '') as t_shirt_size
  into v_reg
  from public.registrations r
  left join public.runner_profiles rp on rp.id = r.runner_id
  where r.event_id = p_event_id
    and r.runner_id = p_runner_id
    and r.bib_number = p_bib_number
  for update of r;

  if not found then
    return query select false, 'Registration not found'::text, null::uuid, null::text, null::text, null::text, null::integer, false;
    return;
  end if;

  if p_organizer_id is not null and v_reg.organizer_id is distinct from p_organizer_id then
    return query select false, 'Not allowed to check in this registration'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, null::integer, false;
    return;
  end if;

  if p_organizer_id is not null and not exists (
    select 1 from public.organizers o where o.id = p_organizer_id and o.is_active
  ) then
    return query select false, 'Organizer account is not active'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, null::integer, false;
    return;
  end if;

  if v_reg.checked_in then
    select esi.initial_qty - esi.claimed_qty
    into v_remaining
    from public.event_shirt_inventory esi
    where esi.event_id = v_reg.event_id
      and esi.size = v_reg.t_shirt_size;

    return query select true, 'Runner is already checked in'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, v_remaining, true;
    return;
  end if;

  if v_method = 'proxy_consent' then
    if p_consent_code is null or btrim(p_consent_code) = '' then
      return query select false, 'Proxy collection requires a consent code'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, null::integer, false;
      return;
    end if;

    if p_collector_registration_id is null then
      return query select false, 'Scan the collector''s own QR code first'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, null::integer, false;
      return;
    end if;

    select r.id, r.runner_id, r.bib_number, rp.full_name
    into v_col_id, v_col_runner, v_col_bib, v_col_name
    from public.registrations r
    left join public.runner_profiles rp on rp.id = r.runner_id
    where r.id = p_collector_registration_id
      and r.event_id = v_reg.event_id;

    if v_col_id is null then
      return query select false, 'Collector must be a registered participant in the same event'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, null::integer, false;
      return;
    end if;

    if v_col_runner = v_reg.runner_id then
      return query select false, 'Use normal QR check-in when the runner is collecting their own race pack'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, null::integer, false;
      return;
    end if;

    select cc.id
    into v_consent_id
    from public.repc_consent_codes cc
    where cc.registration_id = v_reg.id
      and cc.code = upper(btrim(p_consent_code))
      and cc.is_used = false
      and cc.expires_at > clock_timestamp()
    for update of cc;

    if not found then
      return query select false, 'Invalid or expired consent code'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, null::integer, false;
      return;
    end if;
  end if;

  if v_method = 'proxy_qr_proof' then
    v_rep_name := btrim(coalesce(p_representative ->> 'name', ''));
    v_rep_phone := nullif(regexp_replace(coalesce(p_representative ->> 'phone', ''), '[\s-]', '', 'g'), '');
    v_rep_ic := nullif(btrim(coalesce(p_representative ->> 'ic_encrypted', '')), '');
    v_rep_face := p_representative ->> 'photo_path';
    v_rep_ic_photo := p_representative ->> 'ic_photo_path';
    v_prefix := v_reg.event_id::text || '/' || v_reg.id::text || '/';

    if char_length(v_rep_name) not between 2 and 80 then
      return query select false, 'Enter the representative''s full name'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, null::integer, false;
      return;
    end if;
    if v_rep_phone is null or v_rep_phone !~ '^\+?[0-9]{9,15}$' then
      return query select false, 'Enter a valid phone number for the representative'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, null::integer, false;
      return;
    end if;
    if v_rep_face is null or v_rep_ic_photo is null
       or left(v_rep_face, char_length(v_prefix)) <> v_prefix
       or left(v_rep_ic_photo, char_length(v_prefix)) <> v_prefix
       or substr(v_rep_face, char_length(v_prefix) + 1) !~ '^[0-9]{10,16}-face\.enc$'
       or substr(v_rep_ic_photo, char_length(v_prefix) + 1) !~ '^[0-9]{10,16}-ic\.enc$' then
      return query select false, 'Take the representative''s face photo and IC photo'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, null::integer, false;
      return;
    end if;
    if v_rep_ic is not null and char_length(v_rep_ic) > 2000 then
      return query select false, 'Invalid IC number'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, null::integer, false;
      return;
    end if;
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'repc-proxy-proofs' and o.name = v_rep_face
    ) or not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'repc-proxy-proofs' and o.name = v_rep_ic_photo
    ) then
      return query select false, 'Representative proof photos have not been uploaded'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, null::integer, false;
      return;
    end if;
  end if;

  if v_reg.t_shirt_size is not null then
    select esi.id, esi.initial_qty - esi.claimed_qty
    into v_inventory_id, v_remaining
    from public.event_shirt_inventory esi
    where esi.event_id = v_reg.event_id
      and esi.size = v_reg.t_shirt_size
    for update of esi;

    if not found then
      return query select false, 'No shirt inventory configured for this size'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, null::integer, false;
      return;
    end if;

    if v_remaining <= 0 then
      return query select false, 'No shirts remaining for this size'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, 0, false;
      return;
    end if;

    update public.event_shirt_inventory
    set claimed_qty = claimed_qty + 1
    where id = v_inventory_id
    returning initial_qty - claimed_qty into v_remaining;
  end if;

  update public.registrations
  set checked_in = true,
      checked_in_at = now()
  where id = v_reg.id;

  v_notes := case v_method
    when 'proxy_consent' then 'Proxy collection by ' || coalesce(v_col_name, 'collector')
                              || ' (BIB ' || v_col_bib || ')'
    when 'proxy_qr_proof' then 'Representative collection by ' || v_rep_name
    else null
  end;

  insert into public.repc_collections (
    registration_id, organizer_id, collected_by, collected_at, is_proxy, consent_code_id,
    shirt_size, shirt_inventory_id, collected_by_user_id, event_id, runner_id, bib_number,
    runner_name, collector_registration_id, collector_runner_id, collector_bib_number,
    collector_name, collection_method, qr_verified_at, remaining_qty_after, staff_email, notes,
    representative_name, representative_phone, representative_ic_encrypted,
    representative_photo_path, representative_ic_photo_path, proof_captured_at,
    scanner_token_id, staff_label
  )
  values (
    v_reg.id, v_reg.organizer_id, coalesce(p_actor_label, p_actor_user_id::text), now(),
    v_method <> 'self', v_consent_id,
    v_reg.t_shirt_size, v_inventory_id, p_actor_user_id, v_reg.event_id, v_reg.runner_id, v_reg.bib_number,
    v_reg.full_name, v_col_id, v_col_runner, v_col_bib,
    v_col_name, v_method, now(), v_remaining, p_actor_email, v_notes,
    case when v_method = 'proxy_qr_proof' then v_rep_name end,
    case when v_method = 'proxy_qr_proof' then v_rep_phone end,
    case when v_method = 'proxy_qr_proof' then v_rep_ic end,
    case when v_method = 'proxy_qr_proof' then v_rep_face end,
    case when v_method = 'proxy_qr_proof' then v_rep_ic_photo end,
    case when v_method = 'proxy_qr_proof' then now() end,
    p_scanner_token_id, p_actor_label
  )
  on conflict on constraint repc_collections_registration_id_unique do update set
    organizer_id = excluded.organizer_id,
    collected_by = excluded.collected_by,
    collected_at = excluded.collected_at,
    is_proxy = excluded.is_proxy,
    consent_code_id = excluded.consent_code_id,
    shirt_size = excluded.shirt_size,
    shirt_inventory_id = excluded.shirt_inventory_id,
    collected_by_user_id = excluded.collected_by_user_id,
    collector_registration_id = excluded.collector_registration_id,
    collector_runner_id = excluded.collector_runner_id,
    collector_bib_number = excluded.collector_bib_number,
    collector_name = excluded.collector_name,
    collection_method = excluded.collection_method,
    qr_verified_at = excluded.qr_verified_at,
    remaining_qty_after = excluded.remaining_qty_after,
    staff_email = excluded.staff_email,
    notes = excluded.notes,
    representative_name = excluded.representative_name,
    representative_phone = excluded.representative_phone,
    representative_ic_encrypted = excluded.representative_ic_encrypted,
    representative_photo_path = excluded.representative_photo_path,
    representative_ic_photo_path = excluded.representative_ic_photo_path,
    proof_captured_at = excluded.proof_captured_at,
    proof_purged_at = null,
    scanner_token_id = excluded.scanner_token_id,
    staff_label = excluded.staff_label;

  if v_consent_id is not null then
    update public.repc_consent_codes
    set is_used = true,
        used_at = now(),
        used_by_runner_id = v_col_runner,
        used_by_registration_id = v_col_id
    where id = v_consent_id;
  end if;

  insert into public.audit_log (actor_id, actor_email, actor_name, action, target_id, metadata)
  values (
    p_actor_user_id, p_actor_email, p_actor_label,
    case v_method when 'self' then 'runner_check_in'
                  when 'proxy_consent' then 'runner_proxy_check_in'
                  else 'runner_representative_check_in' end,
    v_reg.runner_id,
    jsonb_strip_nulls(jsonb_build_object(
      'event_id', v_reg.event_id,
      'bib_number', v_reg.bib_number,
      'registration_id', v_reg.id,
      'method', v_method,
      'scanner_token_id', p_scanner_token_id,
      'collector_runner_id', v_col_runner,
      'collector_bib_number', v_col_bib,
      'representative_name', case when v_method = 'proxy_qr_proof' then v_rep_name end
    ))
  );

  return query select true, 'Check-in successful'::text, v_reg.id, v_reg.bib_number, v_reg.full_name, v_reg.t_shirt_size, v_remaining, false;
end;
$function$;

revoke all on function public.repc_check_in_core(uuid, uuid, text, text, uuid, uuid, uuid, text, text, text, uuid, jsonb)
  from public, anon, authenticated;

-- ── 7. SESSION WRAPPERS ─────────────────────────────────────────────────────
create or replace function public.repc_check_in_registration(
  p_event_id uuid,
  p_runner_id uuid,
  p_bib_number text,
  p_is_proxy boolean default false,
  p_consent_code text default null::text,
  p_collected_by text default null::text
)
  returns table(success boolean, message text, registration_id uuid, bib_number text, runner_name text, shirt_size text, remaining_qty integer, already_checked_in boolean)
  language plpgsql
  security definer
  set search_path = ''
  as $function$
declare
  v_org_id uuid := public.get_my_organizer_id();
  v_is_admin boolean := coalesce(public.is_admin(), false);
begin
  if not v_is_admin and v_org_id is null then
    return query select false, 'Not allowed to check in this registration'::text, null::uuid, null::text, null::text, null::text, null::integer, false;
    return;
  end if;

  -- Consent-code proxy now needs the collector's registration, which this
  -- legacy signature cannot carry: use repc_check_in_with_merch for proxies.
  return query
  select * from public.repc_check_in_core(
    case when v_is_admin then null else v_org_id end,
    auth.uid(), auth.jwt() ->> 'email',
    coalesce(nullif(btrim(p_collected_by), ''), auth.jwt() ->> 'email', auth.uid()::text),
    null, p_event_id, p_runner_id, p_bib_number,
    case when p_is_proxy then 'proxy_consent' else 'self' end,
    p_consent_code, null, null);
end;
$function$;

revoke all on function public.repc_check_in_registration(uuid, uuid, text, boolean, text, text) from public, anon;
grant execute on function public.repc_check_in_registration(uuid, uuid, text, boolean, text, text) to authenticated;

drop function if exists public.repc_check_in_with_merch(uuid, uuid, text, boolean, text, text);

create or replace function public.repc_check_in_with_merch(
  p_event_id uuid,
  p_runner_id uuid,
  p_bib_number text,
  p_is_proxy boolean default false,
  p_consent_code text default null,
  p_collected_by text default null,
  p_method text default null,
  p_collector_registration_id uuid default null,
  p_representative jsonb default null
)
  returns table(success boolean, message text, registration_id uuid, bib_number text, runner_name text,
                shirt_size text, remaining_qty integer, already_checked_in boolean, merch jsonb)
  language plpgsql
  security definer
  set search_path = ''
  as $function$
declare
  v_org_id uuid := public.get_my_organizer_id();
  v_is_admin boolean := coalesce(public.is_admin(), false);
  v_scope uuid;
  v_check record;
  v_merch jsonb;
begin
  if not v_is_admin and v_org_id is null then
    return query select false, 'Not allowed to check in this registration'::text, null::uuid, null::text,
                        null::text, null::text, null::integer, false, null::jsonb;
    return;
  end if;
  v_scope := case when v_is_admin then null else v_org_id end;

  select c.* into v_check
  from public.repc_check_in_core(
    v_scope, auth.uid(), auth.jwt() ->> 'email',
    coalesce(nullif(btrim(p_collected_by), ''), auth.jwt() ->> 'email', auth.uid()::text),
    null, p_event_id, p_runner_id, p_bib_number,
    coalesce(p_method, case when p_is_proxy then 'proxy_consent' else 'self' end),
    p_consent_code, p_collector_registration_id, p_representative
  ) c;

  if coalesce(v_check.success, false)
     and (not coalesce(v_check.already_checked_in, false)
          or coalesce(p_method, case when p_is_proxy then 'proxy_consent' else 'self' end) = 'self') then
    select coalesce(jsonb_agg(jsonb_build_object(
             'order_number', m.order_number, 'item_count', m.item_count, 'collected', m.collected)), '[]'::jsonb)
    into v_merch
    from public.merch_collect_core(v_scope, p_event_id, p_runner_id, auth.uid(), auth.jwt() ->> 'email', null) m;
  end if;

  return query select
    v_check.success, v_check.message, v_check.registration_id, v_check.bib_number,
    v_check.runner_name, v_check.shirt_size, v_check.remaining_qty,
    v_check.already_checked_in, v_merch;
end;
$function$;

revoke all on function public.repc_check_in_with_merch(uuid, uuid, text, boolean, text, text, text, uuid, jsonb) from public, anon;
grant execute on function public.repc_check_in_with_merch(uuid, uuid, text, boolean, text, text, text, uuid, jsonb) to authenticated;

-- ── 8. SCANNER LINK CHECK-IN ────────────────────────────────────────────────
create or replace function public.repc_scanner_check_in(
  p_token_hash text,
  p_runner_id uuid,
  p_bib_number text,
  p_method text default 'self',
  p_consent_code text default null,
  p_collector_registration_id uuid default null,
  p_representative jsonb default null,
  p_staff_name text default null
)
  returns table(success boolean, message text, registration_id uuid, bib_number text, runner_name text,
                shirt_size text, remaining_qty integer, already_checked_in boolean, merch jsonb)
  language plpgsql
  security definer
  set search_path = ''
  as $function$
declare
  v_token public.repc_scanner_tokens;
  v_label text;
  v_staff text := nullif(left(btrim(coalesce(p_staff_name, '')), 60), '');
  v_check record;
  v_merch jsonb;
begin
  v_token := public.repc_scanner_token_check(p_token_hash, true);

  update public.repc_scanner_tokens
  set scan_count = scan_count + 1, last_used_at = now()
  where id = v_token.id;

  v_label := 'Scanner link: ' || v_token.label || coalesce(' · ' || v_staff, '');

  select c.* into v_check
  from public.repc_check_in_core(
    v_token.organizer_id, null, null, v_label, v_token.id,
    v_token.event_id, p_runner_id, p_bib_number, coalesce(p_method, 'self'),
    p_consent_code, p_collector_registration_id, p_representative
  ) c;

  if coalesce(v_check.success, false)
     and (not coalesce(v_check.already_checked_in, false) or coalesce(p_method, 'self') = 'self') then
    select coalesce(jsonb_agg(jsonb_build_object(
             'order_number', m.order_number, 'item_count', m.item_count, 'collected', m.collected)), '[]'::jsonb)
    into v_merch
    from public.merch_collect_core(v_token.organizer_id, v_token.event_id, p_runner_id, null, null, v_token.id) m;
  end if;

  return query select
    v_check.success, v_check.message, v_check.registration_id, v_check.bib_number,
    v_check.runner_name, v_check.shirt_size, v_check.remaining_qty,
    v_check.already_checked_in, v_merch;
end;
$function$;

revoke all on function public.repc_scanner_check_in(text, uuid, text, text, text, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.repc_scanner_check_in(text, uuid, text, text, text, uuid, jsonb, text) to service_role;

-- ── 9. PREVIEW (verify, then confirm) ───────────────────────────────────────
-- Read-only. Session callers are scoped by their organizer; a token hash is
-- only honoured for the service role (the scanner routes).
create or replace function public.repc_preview_check_in(
  p_event_id uuid,
  p_runner_id uuid,
  p_bib_number text,
  p_token_hash text default null
)
  returns table(success boolean, message text, registration_id uuid, runner_name text, bib_number text,
                shirt_size text, already_checked_in boolean, collection_method text,
                collected_at timestamptz, pending_merch integer)
  language plpgsql
  security definer
  set search_path = ''
  as $function$
declare
  v_scope uuid;
  v_token public.repc_scanner_tokens;
  v_reg record;
begin
  if p_token_hash is not null then
    if coalesce(auth.role(), '') <> 'service_role' then
      raise exception 'Not allowed';
    end if;
    v_token := public.repc_scanner_token_check(p_token_hash, false);
    if v_token.event_id <> p_event_id then
      return query select false, 'QR code belongs to a different event'::text, null::uuid, null::text,
                          null::text, null::text, false, null::text, null::timestamptz, 0;
      return;
    end if;
    v_scope := v_token.organizer_id;
  elsif coalesce(public.is_admin(), false) then
    v_scope := null;
  else
    v_scope := public.get_my_organizer_id();
    if v_scope is null then
      return query select false, 'Not allowed to check in this registration'::text, null::uuid, null::text,
                          null::text, null::text, false, null::text, null::timestamptz, 0;
      return;
    end if;
    if not exists (select 1 from public.organizers o where o.id = v_scope and o.is_active) then
      return query select false, 'Organizer account is not active'::text, null::uuid, null::text,
                          null::text, null::text, false, null::text, null::timestamptz, 0;
      return;
    end if;
  end if;

  select r.id, r.organizer_id, r.bib_number, r.checked_in, rp.full_name,
         nullif(rp.t_shirt_size, '') as t_shirt_size,
         rc.collection_method, rc.collected_at
  into v_reg
  from public.registrations r
  left join public.runner_profiles rp on rp.id = r.runner_id
  left join public.repc_collections rc on rc.registration_id = r.id
  where r.event_id = p_event_id and r.runner_id = p_runner_id and r.bib_number = p_bib_number;

  if v_reg.id is null then
    return query select false, 'Registration not found'::text, null::uuid, null::text, null::text,
                        null::text, false, null::text, null::timestamptz, 0;
    return;
  end if;
  if v_scope is not null and v_reg.organizer_id <> v_scope then
    return query select false, 'Not allowed to check in this registration'::text, null::uuid, null::text,
                        null::text, null::text, false, null::text, null::timestamptz, 0;
    return;
  end if;

  return query select
    true,
    case when v_reg.checked_in then 'Runner is already checked in' else 'Ready to check in' end,
    v_reg.id, v_reg.full_name, v_reg.bib_number, v_reg.t_shirt_size, coalesce(v_reg.checked_in, false),
    v_reg.collection_method, v_reg.collected_at,
    (select count(*)::int from public.merch_orders mo
     where mo.event_id = p_event_id and mo.runner_id = p_runner_id
       and mo.fulfillment_method = 'pickup' and mo.status in ('ready', 'confirmed'));
end;
$function$;

revoke all on function public.repc_preview_check_in(uuid, uuid, text, text) from public, anon;
grant execute on function public.repc_preview_check_in(uuid, uuid, text, text) to authenticated, service_role;

-- ── 10. PROOF VIEWER ────────────────────────────────────────────────────────
create or replace function public.repc_proof_path(p_collection_id uuid, p_kind text)
  returns table(registration_id uuid, path text, purged boolean)
  language plpgsql
  security definer
  set search_path = ''
  as $function$
declare
  v_org uuid := public.get_my_organizer_id();
  v_admin boolean := coalesce(public.is_admin(), false);
  v_row public.repc_collections;
  v_event_date date;
  v_expired boolean;
begin
  if p_kind is null or p_kind not in ('face', 'ic') then
    raise exception 'Unknown proof kind';
  end if;

  select rc.*
  into v_row
  from public.repc_collections rc
  where rc.id = p_collection_id;
  if v_row.id is null or v_row.collection_method is distinct from 'proxy_qr_proof'
     or (not v_admin and (v_org is null or v_row.organizer_id is distinct from v_org)) then
    return;
  end if;

  select e.event_date
  into v_event_date
  from public.events e
  where e.id = v_row.event_id;
  if v_event_date is null then
    return;
  end if;

  v_expired := (v_row.proof_purged_at is not null)
    or (v_event_date + 30 <= (now() at time zone 'Asia/Kuala_Lumpur')::date);

  if v_expired then
    return query select v_row.registration_id, null::text, true;
    return;
  end if;

  insert into public.audit_log (actor_id, actor_email, action, target_id, metadata)
  values (auth.uid(), auth.jwt() ->> 'email', 'repc_proof_viewed', v_row.id,
          jsonb_build_object('event_id', v_row.event_id, 'registration_id', v_row.registration_id, 'kind', p_kind));

  return query select v_row.registration_id,
    case p_kind when 'face' then v_row.representative_photo_path else v_row.representative_ic_photo_path end,
    false;
end;
$function$;

revoke all on function public.repc_proof_path(uuid, text) from public, anon;
grant execute on function public.repc_proof_path(uuid, text) to authenticated;

-- ── 11. STORAGE BUCKET ──────────────────────────────────────────────────────
-- Encrypted envelopes (JSON, base64) written by pelikat-api with the service
-- role. No storage.objects policies: clients can never list, read or write.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('repc-proxy-proofs', 'repc-proxy-proofs', false, 10485760, array['application/octet-stream'])
on conflict (id) do nothing;

-- ── 12. 30-DAY PURGE ────────────────────────────────────────────────────────
-- Step 1 (rows) is synchronous. Step 2 (files) re-reads storage.objects every
-- run, so failed deletes and orphaned uploads are retried until gone.
create or replace function public.repc_purge_expired_proofs()
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $function$
declare
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_scrubbed int := 0;
  v_requests int := 0;
  v_batch_count int;
  v_last_name text := '';
  v_base text;
  v_authn text;
  v_object record;
begin
  -- Immediately scrub encrypted IC numbers once 30 days post-event have elapsed.
  update public.repc_collections rc
  set representative_ic_encrypted = null
  from public.events e
  where e.id = rc.event_id
    and rc.collection_method = 'proxy_qr_proof'
    and rc.representative_ic_encrypted is not null
    and e.event_date + 30 <= v_today;

  select decrypted_secret into v_base from vault.decrypted_secrets where name = 'pdpa-storage-base-url' limit 1;
  select decrypted_secret into v_authn from vault.decrypted_secrets where name = 'pdpa-storage-service-key' limit 1;

  if v_base is null or btrim(v_base) = '' or v_authn is null or v_authn = '' then
    raise notice 'repc-proof-purge: vault secrets not set; skipped file deletes';
    return jsonb_build_object('scrubbed', 0, 'delete_requests', 0, 'files_skipped', true);
  end if;
  v_base := rtrim(btrim(v_base), '/');

  -- Drain expired storage objects in bounded 200-item batches (cap 5000/run).
  while v_requests < 5000 loop
    v_batch_count := 0;
    for v_object in
      select o.name
      from storage.objects o
      where o.bucket_id = 'repc-proxy-proofs'
        and o.name > v_last_name
        and o.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f-]{36}/[0-9]{10,16}-(face|ic)\.enc$'
        and not exists (
          select 1 from public.events e
          where e.id = split_part(o.name, '/', 1)::uuid
            and e.event_date + 30 > v_today
        )
      order by o.name
      limit 200
    loop
      v_last_name := v_object.name;
      v_batch_count := v_batch_count + 1;
      perform net.http_delete(
        url => v_base || '/storage/v1/object/repc-proxy-proofs/' || v_object.name,
        headers => jsonb_build_object('Authorization', 'Bearer ' || v_authn, 'apikey', v_authn)
      );
      v_requests := v_requests + 1;
    end loop;
    exit when v_batch_count < 200;
  end loop;

  -- Mark rows purged only once both Storage objects are confirmed gone.
  update public.repc_collections rc
  set representative_ic_encrypted = null,
      representative_photo_path = null,
      representative_ic_photo_path = null,
      proof_purged_at = now()
  from public.events e
  where e.id = rc.event_id
    and rc.collection_method = 'proxy_qr_proof'
    and rc.proof_purged_at is null
    and e.event_date + 30 <= v_today
    and not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'repc-proxy-proofs'
        and o.name in (rc.representative_photo_path, rc.representative_ic_photo_path)
    );
  get diagnostics v_scrubbed = row_count;

  return jsonb_build_object('scrubbed', v_scrubbed, 'delete_requests', v_requests, 'files_skipped', false);
end;
$function$;

revoke all on function public.repc_purge_expired_proofs() from public, anon, authenticated;

select cron.schedule(
  'repc-proof-retention-purge',
  '41 3 * * *',
  'select public.repc_purge_expired_proofs()'
);
