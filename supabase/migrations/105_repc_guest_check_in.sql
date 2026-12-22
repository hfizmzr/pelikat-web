-- ============================================================================
-- Migration 105: check in invited guests who have no Pelikat account
--
-- Complimentary entries (066) may have runner_id NULL and only a guest_name.
-- The check-in functions matched on runner_id, so these runners could never be
-- checked in. A NULL p_runner_id now means "the guest entry with this BIB":
--   1. repc_check_in_core(): matches guest entries, names them by guest_name,
--      and audits the registration id (there is no runner id).
--   2. repc_check_in_with_merch(): skips the merch hand-over for guests, who
--      cannot have orders (the hand-over raises for an unknown runner).
--   3. repc_preview_check_in(): same match and name.
--
-- Organizer and admin sessions only. Part-timer scanner links still need the
-- runner's own QR code, which a guest does not have.
--
-- Bodies are otherwise unchanged from 103 (core) and 099 (the other two); the
-- signatures and grants are the same. Safe to apply before or after the web
-- deploy: the current web app never sends a NULL runner id, and the new one
-- reports "Registration not found" for guests until this is applied.
-- ============================================================================

-- ── 1. CHECK-IN CORE ────────────────────────────────────────────────────────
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
    coalesce(rp.full_name, r.guest_name) as full_name,
    nullif(rp.t_shirt_size, '') as t_shirt_size
  into v_reg
  from public.registrations r
  left join public.runner_profiles rp on rp.id = r.runner_id
  where r.event_id = p_event_id
    and r.bib_number = p_bib_number
    and (r.runner_id = p_runner_id
         -- a guest without an account: organizer or admin session only
         or (p_runner_id is null and r.runner_id is null and p_scanner_token_id is null))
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
    coalesce(v_reg.runner_id, v_reg.id),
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

-- ── 2. SESSION CHECK-IN ─────────────────────────────────────────────────────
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

  -- Guests have no account, so they never have merch orders to hand over.
  if coalesce(v_check.success, false) and p_runner_id is not null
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

-- ── 3. PREVIEW ──────────────────────────────────────────────────────────────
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

  select r.id, r.organizer_id, r.bib_number, r.checked_in,
         coalesce(rp.full_name, r.guest_name) as full_name,
         nullif(rp.t_shirt_size, '') as t_shirt_size,
         rc.collection_method, rc.collected_at
  into v_reg
  from public.registrations r
  left join public.runner_profiles rp on rp.id = r.runner_id
  left join public.repc_collections rc on rc.registration_id = r.id
  where r.event_id = p_event_id and r.bib_number = p_bib_number
    and (r.runner_id = p_runner_id
         or (p_runner_id is null and r.runner_id is null and p_token_hash is null));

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
