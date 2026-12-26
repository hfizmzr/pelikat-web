-- 110_hitpay_only_and_refund_sync.sql
--
-- 1. Drop legacy mock payment RPC (confirm_dummy_payment) so all paid
--    checkouts must go through HitPay.
-- 2. Harden cancel_registration() and the runner DELETE policy so paid
--    registrations cannot be deleted directly without refunding via HitPay
--    (deleting a paid registration previously nulled payments.registration_id
--    and stranded the transaction from both refunds and payouts).
-- 3. Add service_role-only apply_payment_refund() RPC so HitPay refunds
--    atomically update payments (including split merch_checkout parents &
--    children), mark registrations refunded, cancel/restock merch orders,
--    and write the audit log. Photo unlocks are automatically revoked by
--    photo_purchase_payment_ok() once payments.status = 'refunded'.

-- ── 1. DROP MOCK RPC ─────────────────────────────────────────────────────────
drop function if exists public.confirm_dummy_payment(uuid);

-- ── 2. HARDEN RUNNER REGISTRATION CANCELLATION ───────────────────────────────
create or replace function public.cancel_registration(
  p_registration_id uuid
) returns boolean
  language plpgsql
  security definer
  set search_path = ''
  as $$
declare
  v_runner_id  uuid;
  v_reg        record;
  v_user_email text;
begin
  select id into v_runner_id
  from public.runner_profiles
  where user_id = auth.uid();

  if v_runner_id is null then
    raise exception 'Runner profile not found';
  end if;

  select * into v_reg
  from public.registrations
  where id = p_registration_id
    and runner_id = v_runner_id
  for update;

  if not found then
    raise exception 'Registration not found or not yours';
  end if;

  if v_reg.checked_in then
    raise exception 'Cannot cancel after check-in';
  end if;

  if v_reg.payment_status = 'paid' then
    raise exception 'Paid registrations must be refunded through HitPay instead of deleted directly';
  end if;

  if v_reg.payment_status = 'refunded' then
    raise exception 'Refunded registrations cannot be deleted';
  end if;

  select email into v_user_email
  from auth.users where id = auth.uid();

  insert into public.audit_log (actor_id, action, target_id, metadata, actor_email)
  values (
    auth.uid(),
    'registration_cancelled',
    p_registration_id,
    jsonb_build_object(
      'event_id', v_reg.event_id,
      'bib_number', v_reg.bib_number,
      'category_id', v_reg.category_id,
      'payment_status', v_reg.payment_status
    ),
    v_user_email
  );

  delete from public.registrations where id = p_registration_id;

  return true;
end;
$$;

drop policy if exists "runners can cancel own registration" on public.registrations;

create policy "runners can cancel own registration"
  on public.registrations
  for delete
  using (
    runner_id = public.my_runner_id()
    and checked_in = false
    and payment_status in ('pending', 'waived')
  );

-- ── 3. ATOMIC REFUND SYNC RPC (service_role ONLY) ────────────────────────────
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

  -- Full refund of a registration payment: mark registration refunded (keep row & BIB record).
  if v_is_full and v_payment.order_type = 'registration' and v_payment.registration_id is not null then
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
  is '110: atomic refund sync across payments (incl. split merch_checkout parent/children), registrations, merch_orders/checkouts (restock), and audit_log. Photo unlocks revoke dynamically via photo_purchase_payment_ok(). service_role only.';
