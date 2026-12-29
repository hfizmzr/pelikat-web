-- 115_payment_double_charge_hardening.sql
--
-- Hardens two payment RPCs against rare double-charge / refund edge cases:
-- 1. apply_payment_refund(): when a duplicate registration payment
--    (settlement_status = 'not_applicable') is refunded, leave the
--    registration's payment_status as 'paid' (and likewise if another
--    completed non-duplicate registration payment exists for the same
--    registration). Applies to both admin refunds and HitPay dashboard
--    refund webhooks.
-- 2. claim_payment_slot(): after acquiring the advisory lock, reject new
--    registration payment slots when the registration is already 'paid' or
--    'waived', or already has a completed registration payment row.

-- ── 1. HARDEN apply_payment_refund (from 110) ────────────────────────────────
create or replace function public.apply_payment_refund(
  p_provider_request_id text,
  p_refund_amount       numeric,
  p_refund_id           text default null,
  p_actor_id            uuid default null
) returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $$
declare
  v_payment             public.payments;
  v_parent              public.payments;
  v_order               record;
  v_total_refunded      numeric(10,2);
  v_parent_refunded     numeric(10,2);
  v_has_unrefunded      boolean;
  v_is_full             boolean;
  v_new_status          text;
  v_restock_ids         uuid[];
  v_target_id           uuid;
begin
  if p_refund_amount is null or p_refund_amount <= 0 then
    raise exception 'Refund amount must be positive';
  end if;

  select * into v_payment
  from public.payments
  where provider_request_id = p_provider_request_id
  for update;

  if not found then
    raise exception 'Payment not found';
  end if;

  v_total_refunded := least(
    round(coalesce(v_payment.refunded_amount, 0) + p_refund_amount, 2),
    v_payment.amount
  );
  v_is_full := (v_total_refunded >= v_payment.amount - 0.01);
  v_new_status := case when v_is_full then 'refunded' else 'partially_refunded' end;

  update public.payments
  set status                = v_new_status,
      refunded_amount       = v_total_refunded,
      refund_blocked_reason = null,
      updated_at            = now()
  where id = v_payment.id;

  -- Split merch_checkout child row: keep parent aggregate in sync.
  if v_payment.parent_payment_id is not null then
    select * into v_parent
    from public.payments
    where id = v_payment.parent_payment_id
    for update;

    if found then
      v_parent_refunded := least(
        round(coalesce(v_parent.refunded_amount, 0) + p_refund_amount, 2),
        v_parent.amount
      );
      select exists (
        select 1
        from public.payments
        where parent_payment_id = v_parent.id
          and status <> 'refunded'
      ) into v_has_unrefunded;

      update public.payments
      set status = case
            when (not v_has_unrefunded) or v_parent_refunded >= v_parent.amount - 0.01 then 'refunded'
            else 'partially_refunded'
          end,
          refunded_amount       = v_parent_refunded,
          refund_blocked_reason = null,
          updated_at            = now()
      where id = v_parent.id;
    end if;
  end if;

  -- Full refund of a merch_checkout parent: mark all children refunded,
  -- cancel non-cancelled orders, restock eligible ones, cancel checkout.
  if v_payment.order_type = 'merch_checkout' and v_is_full then
    update public.payments
    set status                = 'refunded',
        refunded_amount       = amount,
        refund_blocked_reason = null,
        updated_at            = now()
    where parent_payment_id = v_payment.id
      and status <> 'refunded';

    if v_payment.merch_checkout_id is not null then
      select coalesce(array_agg(mo.id) filter (where mo.status in ('pending', 'confirmed', 'ready')), '{}')
      into v_restock_ids
      from (
        select id, status
        from public.merch_orders
        where checkout_id = v_payment.merch_checkout_id
          and status <> 'cancelled'
        for update
      ) mo;

      update public.merch_orders
      set status        = 'cancelled',
          cancelled_at  = now(),
          cancel_reason = 'refunded',
          expires_at    = null,
          updated_at    = now()
      where checkout_id = v_payment.merch_checkout_id
        and status <> 'cancelled';

      if cardinality(v_restock_ids) > 0 then
        perform public.merch_restock_orders(v_restock_ids);
      end if;

      update public.merch_checkouts
      set status        = 'cancelled',
          cancelled_at  = now(),
          cancel_reason = 'refunded',
          expires_at    = null,
          updated_at    = now()
      where id = v_payment.merch_checkout_id
        and status <> 'cancelled';
    end if;
  end if;

  -- Full refund of a registration payment: mark registration refunded ONLY when
  -- the refunded payment is the real (non-duplicate) payment AND no other
  -- completed non-duplicate registration payment remains for the entry.
  if v_is_full
     and v_payment.order_type = 'registration'
     and v_payment.registration_id is not null
     and coalesce(v_payment.settlement_status, '') <> 'not_applicable'
     and not exists (
       select 1
       from public.payments p2
       where p2.registration_id = v_payment.registration_id
         and p2.order_type = 'registration'
         and p2.id <> v_payment.id
         and p2.status = 'completed'
         and coalesce(p2.settlement_status, '') <> 'not_applicable'
     ) then
    update public.registrations
    set payment_status = 'refunded'
    where id = v_payment.registration_id
      and payment_status = 'paid';
  end if;

  -- Full refund of a merch order (legacy or split child): cancel order and restock if eligible.
  if v_is_full and v_payment.order_type = 'merch' and v_payment.merch_order_id is not null then
    select id, checkout_id, status into v_order
    from public.merch_orders
    where id = v_payment.merch_order_id
    for update;

    if found and v_order.status <> 'cancelled' then
      update public.merch_orders
      set status        = 'cancelled',
          cancelled_at  = now(),
          cancel_reason = 'refunded',
          expires_at    = null,
          updated_at    = now()
      where id = v_order.id;

      if v_order.status in ('pending', 'confirmed', 'ready') then
        perform public.merch_restock_orders(array[v_order.id]);
      end if;
    end if;

    if found and v_order.checkout_id is not null then
      if not exists (
        select 1
        from public.merch_orders
        where checkout_id = v_order.checkout_id
          and status <> 'cancelled'
      ) then
        update public.merch_checkouts
        set status        = 'cancelled',
            cancelled_at  = now(),
            cancel_reason = 'refunded',
            expires_at    = null,
            updated_at    = now()
        where id = v_order.checkout_id
          and status <> 'cancelled';
      end if;
    end if;
  end if;

  v_target_id := coalesce(
    v_payment.registration_id,
    v_payment.merch_checkout_id,
    v_payment.merch_order_id,
    v_payment.photo_purchase_id,
    v_payment.organizer_id
  );

  insert into public.audit_log (actor_id, action, target_id, metadata)
  values (
    p_actor_id,
    'payment_refunded',
    v_target_id,
    jsonb_build_object(
      'provider_request_id', p_provider_request_id,
      'refund_id', p_refund_id,
      'amount', round(p_refund_amount, 2),
      'total_refunded', v_total_refunded,
      'status', v_new_status,
      'order_type', v_payment.order_type,
      'payment_rail', v_payment.payment_rail
    )
  );

  return jsonb_build_object(
    'status', v_new_status,
    'refunded_amount', v_total_refunded,
    'order_type', v_payment.order_type
  );
end;
$$;

revoke execute on function public.apply_payment_refund(text, numeric, text, uuid) from public;
revoke execute on function public.apply_payment_refund(text, numeric, text, uuid) from anon;
revoke execute on function public.apply_payment_refund(text, numeric, text, uuid) from authenticated;
grant execute on function public.apply_payment_refund(text, numeric, text, uuid) to service_role;

comment on function public.apply_payment_refund(text, numeric, text, uuid)
  is '110/115: atomic refund sync across payments (incl. split merch_checkout parent/children), registrations (skips duplicate not_applicable payments or when another completed non-duplicate payment exists), merch_orders/checkouts (restock), and audit_log. Photo unlocks revoke dynamically via photo_purchase_payment_ok(). service_role only.';

-- ── 2. HARDEN claim_payment_slot (from 100) ──────────────────────────────────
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

  -- 115: never open a fresh HitPay PR for a registration that is already paid
  -- or waived, or already has a completed registration payment row.
  if p_order_type = 'registration' and p_registration_id is not null then
    if exists (
      select 1
      from public.registrations r
      where r.id = p_registration_id
        and r.payment_status in ('paid', 'waived')
    ) or exists (
      select 1
      from public.payments p
      where p.registration_id = p_registration_id
        and p.order_type = 'registration'
        and p.status = 'completed'
    ) then
      raise exception 'Registration is already paid' using errcode = 'P0001';
    end if;
  end if;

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
  is '115: serialized claim-or-reuse of the pending payments row (A-3, since 062; tri-state since 063). Rejects already-paid/waived registrations (P0001). service_role only.';
