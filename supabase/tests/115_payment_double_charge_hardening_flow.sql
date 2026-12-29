-- 115_payment_double_charge_hardening_flow.sql
-- Verifies migration 115 guards inside a transaction that ALWAYS rolls back.
-- Run with execute_sql or psql against a database with migrations up to 115.

BEGIN;

DO $$
DECLARE
  v_event_id   uuid;
  v_cat_id     uuid;
  v_runner_id  uuid;
  v_reg_paid   uuid;
  v_reg_waived uuid;
  v_pr_real    text := 'test-115-real-' || gen_random_uuid()::text;
  v_pr_dup     text := 'test-115-dup-' || gen_random_uuid()::text;
  v_pr_norm    text := 'test-115-norm-' || gen_random_uuid()::text;
  v_status     text;
  v_raised     boolean;
BEGIN
  -- Borrow one runner profile, then create an isolated event + category inside
  -- this rollback transaction so registrations_event_runner_unique can never collide.
  select id into v_runner_id from public.runner_profiles limit 1;
  if v_runner_id is null then
    raise exception 'Need at least one runner_profile to run test 115';
  end if;

  insert into public.events (name, event_date, event_type)
  values ('Test 115 Isolated Event ' || gen_random_uuid()::text, current_date + 30, 'physical')
  returning id into v_event_id;

  insert into public.race_categories (event_id, name, price)
  values (v_event_id, 'Test 115 10K', 50.00)
  returning id into v_cat_id;

  -- 1. Create a temporary paid registration with a real payment + duplicate payment.
  insert into public.registrations (event_id, category_id, runner_id, payment_status)
  values (v_event_id, v_cat_id, v_runner_id, 'paid')
  returning id into v_reg_paid;

  insert into public.payments (
    order_type, registration_id, runner_id, provider, provider_request_id,
    amount, currency, status, settlement_status
  ) values
    ('registration', v_reg_paid, v_runner_id, 'hitpay', v_pr_real, 50.00, 'MYR', 'completed', 'unsettled'),
    ('registration', v_reg_paid, v_runner_id, 'hitpay', v_pr_dup,  50.00, 'MYR', 'completed', 'not_applicable');

  -- Temporarily mark the real payment refunded so NO other completed payment
  -- exists — proving the duplicate guard (settlement_status <> 'not_applicable')
  -- alone prevents the registration from becoming 'refunded'.
  update public.payments set status = 'refunded', refunded_amount = 50.00 where provider_request_id = v_pr_real;

  -- Refunding the duplicate payment MUST leave the registration 'paid'.
  perform public.apply_payment_refund(v_pr_dup, 50.00, 'ref-dup', null);

  select payment_status into v_status from public.registrations where id = v_reg_paid;
  if v_status <> 'paid' then
    raise exception 'FAIL: refunding duplicate payment changed registration status to %', v_status;
  end if;

  select status into v_status from public.payments where provider_request_id = v_pr_dup;
  if v_status <> 'refunded' then
    raise exception 'FAIL: duplicate payment row should be refunded, got %', v_status;
  end if;

  -- Restore the real payment to completed, then refund it (no other active
  -- completed payment left) — MUST mark registration 'refunded'.
  update public.payments set status = 'completed', refunded_amount = 0.00 where provider_request_id = v_pr_real;
  perform public.apply_payment_refund(v_pr_real, 50.00, 'ref-real', null);

  select payment_status into v_status from public.registrations where id = v_reg_paid;
  if v_status <> 'refunded' then
    raise exception 'FAIL: refunding real payment should mark registration refunded, got %', v_status;
  end if;

  -- 2. Test claim_payment_slot rejects an already-paid registration (reuse v_reg_paid).
  v_reg_waived := v_reg_paid;
  update public.registrations set payment_status = 'paid' where id = v_reg_waived;

  v_raised := false;
  begin
    perform * from public.claim_payment_slot(
      'registration', v_reg_waived, null, null, v_runner_id, 50.00, 'MYR', null, null
    );
  exception when others then
    if sqlstate = 'P0001' and sqlerrm like '%Registration is already paid%' then
      v_raised := true;
    else
      raise;
    end if;
  end;
  if not v_raised then
    raise exception 'FAIL: claim_payment_slot allowed a paid registration';
  end if;

  -- 3. Test claim_payment_slot rejects a waived registration.
  update public.registrations set payment_status = 'waived' where id = v_reg_waived;
  v_raised := false;
  begin
    perform * from public.claim_payment_slot(
      'registration', v_reg_waived, null, null, v_runner_id, 50.00, 'MYR', null, null
    );
  exception when others then
    if sqlstate = 'P0001' and sqlerrm like '%Registration is already paid%' then
      v_raised := true;
    else
      raise;
    end if;
  end;
  if not v_raised then
    raise exception 'FAIL: claim_payment_slot allowed a waived registration';
  end if;

  -- 4. Test claim_payment_slot rejects a pending registration that already has a completed payment.
  update public.registrations set payment_status = 'pending' where id = v_reg_waived;
  insert into public.payments (
    order_type, registration_id, runner_id, provider, provider_request_id,
    amount, currency, status, settlement_status
  ) values (
    'registration', v_reg_waived, v_runner_id, 'hitpay', v_pr_norm, 50.00, 'MYR', 'completed', 'unsettled'
  );
  v_raised := false;
  begin
    perform * from public.claim_payment_slot(
      'registration', v_reg_waived, null, null, v_runner_id, 50.00, 'MYR', null, null
    );
  exception when others then
    if sqlstate = 'P0001' and sqlerrm like '%Registration is already paid%' then
      v_raised := true;
    else
      raise;
    end if;
  end;
  if not v_raised then
    raise exception 'FAIL: claim_payment_slot allowed a registration with a completed payment';
  end if;

  raise notice 'PASS: migration 115 payment double-charge hardening checks all passed';
END;
$$;

ROLLBACK;
