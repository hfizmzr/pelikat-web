-- ============================================================================
-- Migration 103: Forward-apply REPC check-in & proof-path PL/pgSQL fixes
--
-- Migration 099 was repaired in place for fresh databases, so existing
-- deployments that already recorded migration 099 never re-run it. This
-- forward migration replaces both functions in place:
--   1. public.repc_check_in_core(): disambiguates ON CONFLICT target using
--      `on constraint repc_collections_registration_id_unique` instead of
--      `(registration_id)` (which collided with the RETURNS TABLE column).
--   2. public.repc_proof_path(): splits the multi-record SELECT ... INTO
--      (SQLSTATE 42601) into two SELECT ... INTO statements.
-- ============================================================================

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
