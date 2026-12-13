-- ============================================================================
-- Migration 098 flow test: unified merch marketplace, order deadlines,
-- delivery, split checkout → one payment → per-organizer child payments →
-- shipping → payouts.
--
-- Self-contained: creates its own users, organizers, events and products, so
-- it needs no seed data. Run in the Supabase SQL editor (or execute_sql with
-- write access) AFTER 098 is applied. One DO block that ends with RAISE
-- EXCEPTION, so everything is rolled back. The exception message is the test
-- report: every line starts with "ok" or "FAIL"; any FAIL is a bug.
-- Callers are impersonated with request.jwt.claims + SET LOCAL ROLE.
-- ============================================================================

do $test$
declare
  v_log text := '';
  -- fixtures
  v_org_a uuid; v_org_b uuid; v_org_c uuid;
  v_org_a_user uuid := gen_random_uuid();
  v_org_b_user uuid := gen_random_uuid();
  v_runner_user uuid := gen_random_uuid();
  v_runner uuid;
  v_ev_a1 uuid; v_ev_a2 uuid; v_ev_b_draft uuid;
  v_tee uuid; v_cap uuid; v_store uuid; v_bottle uuid; v_expired uuid; v_inactive uuid; v_draft uuid;
  v_tee_m uuid; v_cap_one uuid; v_store_one uuid; v_bottle_one uuid; v_expired_one uuid; v_inactive_one uuid; v_draft_one uuid;
  v_addr jsonb := jsonb_build_object(
    'recipient_name', 'Aina Test', 'phone', '012-345 6789', 'line1', '1 Jalan Ujian',
    'postcode', '50450', 'city', 'Kuala Lumpur', 'state', 'WP Kuala Lumpur');
  v_full jsonb;
  -- state
  r record;
  v_c1 uuid; v_c2 uuid; v_c3 uuid; v_c4 uuid; v_c5 uuid; v_legacy uuid;
  v_parent uuid;
  v_pickup_order uuid; v_delivery_a uuid; v_delivery_b uuid;
  v_n int; v_s text; v_num numeric; v_ok boolean;
begin
  -- ── setup (as session owner) ─────────────────────────────────────────────
  insert into auth.users (id, email, raw_app_meta_data) values
    (v_runner_user, 'runner-098@test.local', '{}'),
    (v_org_a_user, 'org-a-098@test.local', '{}'),
    (v_org_b_user, 'org-b-098@test.local', '{}');
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed)
    values (v_runner_user, 'Aina Test', true) returning id into v_runner;

  insert into public.organizers (name, slug, contact_email, is_active)
    values ('TEST098 Org A', 'test098-a', 'a098@test.local', true) returning id into v_org_a;
  insert into public.organizers (name, slug, contact_email, is_active)
    values ('TEST098 Org B', 'test098-b', 'b098@test.local', true) returning id into v_org_b;
  insert into public.organizers (name, slug, contact_email, is_active)
    values ('TEST098 Org C', 'test098-c', 'c098@test.local', false) returning id into v_org_c;

  insert into public.events (organizer_id, name, event_date, status)
    values (v_org_a, 'TEST098 A1', current_date + 30, 'published') returning id into v_ev_a1;
  insert into public.events (organizer_id, name, event_date, status)
    values (v_org_a, 'TEST098 A2', current_date + 60, 'published') returning id into v_ev_a2;
  insert into public.events (organizer_id, name, event_date, status)
    values (v_org_b, 'TEST098 B draft', current_date + 30, 'draft') returning id into v_ev_b_draft;

  update public.platform_settings set value = '5.00'::jsonb where key = 'default_merch_fee_pct';

  -- pickup at A1, no deadline given → defaults to the event day cut-off
  insert into public.merch_products (event_id, organizer_id, name, price, fulfillment_mode)
    values (v_ev_a1, v_org_a, 'TEST098 Tee', 50, 'pickup') returning id into v_tee;
  insert into public.merch_products (event_id, organizer_id, name, price, fulfillment_mode, delivery_fee, order_deadline)
    values (v_ev_a2, v_org_a, 'TEST098 Cap', 20, 'both', 5, now() + interval '7 days') returning id into v_cap;
  insert into public.merch_products (event_id, organizer_id, name, price, fulfillment_mode, delivery_fee, order_deadline, platform_fee_pct)
    values (null, v_org_a, 'TEST098 Store Tote', 30, 'delivery', 8, now() + interval '7 days', 10) returning id into v_store;
  insert into public.merch_products (event_id, organizer_id, name, price, fulfillment_mode, delivery_fee, order_deadline)
    values (null, v_org_b, 'TEST098 Bottle', 40, 'delivery', 6, now() + interval '7 days') returning id into v_bottle;
  insert into public.merch_products (event_id, organizer_id, name, price, fulfillment_mode, order_deadline)
    values (v_ev_a1, v_org_a, 'TEST098 Expired', 10, 'pickup', now() - interval '1 hour') returning id into v_expired;
  insert into public.merch_products (event_id, organizer_id, name, price, fulfillment_mode, delivery_fee, order_deadline)
    values (null, v_org_c, 'TEST098 Inactive Org', 10, 'delivery', 0, now() + interval '7 days') returning id into v_inactive;
  insert into public.merch_products (event_id, organizer_id, name, price, fulfillment_mode)
    values (v_ev_b_draft, v_org_b, 'TEST098 Draft Event', 10, 'pickup') returning id into v_draft;

  insert into public.merch_variants (product_id, size, stock) values (v_tee, 'M', 5) returning id into v_tee_m;
  insert into public.merch_variants (product_id, stock) values (v_cap, 5) returning id into v_cap_one;
  insert into public.merch_variants (product_id, stock) values (v_store, 5) returning id into v_store_one;
  insert into public.merch_variants (product_id, stock) values (v_bottle, 3) returning id into v_bottle_one;
  insert into public.merch_variants (product_id, stock) values (v_expired, 5) returning id into v_expired_one;
  insert into public.merch_variants (product_id, stock) values (v_inactive, 5) returning id into v_inactive_one;
  insert into public.merch_variants (product_id, stock) values (v_draft, 5) returning id into v_draft_one;

  select order_deadline = (current_date + 30 + time '23:59:59') at time zone 'Asia/Kuala_Lumpur'
    into v_ok from public.merch_products where id = v_tee;
  v_log := v_log || format(E'\n%s 00 deadline defaults to event-day cut-off', case when v_ok then 'ok  ' else 'FAIL' end);

  begin
    insert into public.merch_products (event_id, organizer_id, name, price, fulfillment_mode, order_deadline)
      values (null, v_org_a, 'TEST098 bad', 1, 'pickup', now() + interval '1 day');
    v_log := v_log || E'\nFAIL 01 pickup without event accepted';
  exception when check_violation then v_log := v_log || E'\nok   01 pickup without event rejected';
  end;

  begin
    insert into public.merch_products (event_id, organizer_id, name, price, fulfillment_mode)
      values (null, v_org_a, 'TEST098 bad', 1, 'delivery');
    v_log := v_log || E'\nFAIL 02 store-wide product without deadline accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 02 store-wide product without deadline rejected: %s',
      case when sqlerrm like '%order deadline%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  v_full := jsonb_build_array(
    jsonb_build_object('variant_id', v_tee_m, 'quantity', 1),
    jsonb_build_object('variant_id', v_cap_one, 'quantity', 2, 'fulfillment', 'delivery'),
    jsonb_build_object('variant_id', v_store_one, 'quantity', 1),
    jsonb_build_object('variant_id', v_bottle_one, 'quantity', 1));

  -- ── runner (not registered for any event) ────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_runner_user, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select count(*) into v_n from public.merch_products where name like 'TEST098%';
  v_log := v_log || format(E'\n%s 03 runner sees %s products  [expect 5: not inactive org, not draft event]',
    case when v_n = 5 then 'ok  ' else 'FAIL' end, v_n);

  select string_agg(organizer_name, ',' order by organizer_name) into v_s
    from public.merch_marketplace_sellers() where organizer_name like 'TEST098%';
  v_log := v_log || format(E'\n%s 04 sellers: %s', case when v_s = 'TEST098 Org A,TEST098 Org B' then 'ok  ' else 'FAIL' end, v_s);

  begin perform public.merch_checkout(v_full, 'fpx', null);
    v_log := v_log || E'\nFAIL 05 delivery without address accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 05 delivery without address rejected: %s', case when sqlerrm like '%address%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin perform public.merch_checkout(jsonb_build_array(jsonb_build_object('variant_id', v_cap_one, 'quantity', 1)), 'fpx', v_addr);
    v_log := v_log || E'\nFAIL 06 "both" item without a choice accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 06 "both" item without a choice rejected: %s', case when sqlerrm like 'Choose pickup or delivery%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin perform public.merch_checkout(jsonb_build_array(jsonb_build_object('variant_id', v_tee_m, 'quantity', 1, 'fulfillment', 'delivery')), 'fpx', v_addr);
    v_log := v_log || E'\nFAIL 07 pickup-only item as delivery accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 07 pickup-only item as delivery rejected: %s', case when sqlerrm like '%pickup only%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin perform public.merch_checkout(jsonb_build_array(jsonb_build_object('variant_id', v_expired_one, 'quantity', 1)), 'fpx', null);
    v_log := v_log || E'\nFAIL 08 expired product accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 08 expired product rejected: %s', case when sqlerrm like 'Orders for TEST098 Expired closed on%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin perform public.merch_checkout(jsonb_build_array(jsonb_build_object('variant_id', v_inactive_one, 'quantity', 1)), 'fpx', v_addr);
    v_log := v_log || E'\nFAIL 09 inactive organizer product accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 09 inactive organizer product rejected: %s', case when sqlerrm like '%no longer available%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin perform public.merch_checkout(jsonb_build_array(jsonb_build_object('variant_id', v_draft_one, 'quantity', 1)), 'fpx', null);
    v_log := v_log || E'\nFAIL 10 draft event product accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 10 draft event product rejected: %s', case when sqlerrm like '%no longer available%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin perform public.merch_checkout(v_full, 'fpx', v_addr || '{"postcode": "123"}');
    v_log := v_log || E'\nFAIL 11 bad postcode accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 11 bad postcode rejected: %s', case when sqlerrm like '%postcode%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin perform public.merch_checkout(jsonb_build_array(
      jsonb_build_object('variant_id', v_cap_one, 'quantity', 1, 'fulfillment', 'pickup'),
      jsonb_build_object('variant_id', v_cap_one, 'quantity', 1, 'fulfillment', 'delivery')), 'fpx', v_addr);
    v_log := v_log || E'\nFAIL 12 same variant pickup+delivery accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 12 same variant pickup+delivery rejected: %s', case when sqlerrm like '%either pickup or delivery%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- 13: full checkout → 3 orders: A pickup@A1 (50), A delivery (cap 2×20 + tote 30 + fee max(5,8)=8 = 78), B delivery (40 + 6 = 46)
  select * into r from public.merch_checkout(v_full, 'fpx', v_addr);
  v_c1 := r.checkout_id;
  v_log := v_log || format(E'\n%s 13 checkout %s total=%s orders=%s  [expect 174.00, 3]',
    case when r.total_amount = 174 and r.order_count = 3 then 'ok  ' else 'FAIL' end, r.checkout_number, r.total_amount, r.order_count);

  select string_agg(format('%s/%s/%s/%s/%s', o.fulfillment_method, coalesce(e.name, '-'), o.total_amount, o.delivery_fee,
           (o.shipping_address ->> 'phone')), ' ; ' order by o.total_amount)
    into v_s
    from public.merch_orders o left join public.events e on e.id = o.event_id
    where o.checkout_id = v_c1;
  v_log := v_log || format(E'\n%s 14 orders: %s',
    case when v_s = 'delivery/-/46.00/6.00/0123456789 ; pickup/TEST098 A1/50.00/0.00/ ; delivery/-/78.00/8.00/0123456789'
         then 'ok  ' else 'FAIL' end, v_s);

  reset role;
  select stock into v_n from public.merch_variants where id = v_tee_m;
  v_log := v_log || format(E'\n%s 15 tee stock reserved: %s  [expect 4]', case when v_n = 4 then 'ok  ' else 'FAIL' end, v_n);

  -- 16: a second checkout replaces the first and returns its stock
  set local role authenticated;
  select * into r from public.merch_checkout(jsonb_build_array(jsonb_build_object('variant_id', v_tee_m, 'quantity', 2)), 'card', null);
  v_c2 := r.checkout_id;
  reset role;
  select format('%s/%s', c.status, c.cancel_reason) into v_s from public.merch_checkouts c where c.id = v_c1;
  select count(*) into v_n from public.merch_orders where checkout_id = v_c1 and status = 'cancelled' and cancel_reason = 'replaced';
  select stock into v_num from public.merch_variants where id = v_bottle_one;
  v_log := v_log || format(E'\n%s 16 first checkout %s, %s orders cancelled, bottle stock %s  [expect cancelled/replaced, 3, 3]',
    case when v_s = 'cancelled/replaced' and v_n = 3 and v_num = 3 then 'ok  ' else 'FAIL' end, v_s, v_n, v_num);

  -- 17: runner cancels the second checkout
  set local role authenticated;
  v_ok := public.merch_cancel_checkout(v_c2);
  v_log := v_log || format(E'\n%s 17 cancel checkout: %s', case when v_ok then 'ok  ' else 'FAIL' end, v_ok);
  v_ok := public.merch_cancel_checkout(gen_random_uuid());
  v_log := v_log || format(E'\n%s 18 cancel unknown id: %s  [expect false]', case when not v_ok then 'ok  ' else 'FAIL' end, v_ok);
  reset role;
  select stock into v_n from public.merch_variants where id = v_tee_m;
  v_log := v_log || format(E'\n%s 19 tee stock after cancel: %s  [expect 5]', case when v_n = 5 then 'ok  ' else 'FAIL' end, v_n);

  -- 20: checkout again for the payment flow
  set local role authenticated;
  select * into r from public.merch_checkout(v_full, 'fpx', v_addr);
  v_c3 := r.checkout_id;
  select count(*) into v_n from public.merch_checkouts where id = v_c3;
  v_log := v_log || format(E'\n%s 20 runner reads own checkout: %s', case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);
  reset role;

  select id into v_pickup_order from public.merch_orders where checkout_id = v_c3 and fulfillment_method = 'pickup';
  select id into v_delivery_a from public.merch_orders where checkout_id = v_c3 and fulfillment_method = 'delivery' and organizer_id = v_org_a;
  select id into v_delivery_b from public.merch_orders where checkout_id = v_c3 and organizer_id = v_org_b;

  -- 21: organizer A cannot cancel a pending order that is part of a checkout
  perform set_config('request.jwt.claims', json_build_object('sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('organizer_id', v_org_a))::text, true);
  set local role authenticated;
  v_n := public.merch_update_order_status(array[v_pickup_order], 'cancelled');
  v_log := v_log || format(E'\n%s 21 organizer cancels pending checkout order: %s  [expect 0]', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  select count(*) into v_n from public.merch_orders where checkout_id = v_c3;
  v_log := v_log || format(E'\n%s 22 organizer A sees %s of the 3 orders  [expect 2]', case when v_n = 2 then 'ok  ' else 'FAIL' end, v_n);
  select count(*) into v_n from public.merch_checkouts where id = v_c3;
  v_log := v_log || format(E'\n%s 23 organizer cannot read runner checkout: %s  [expect 0]', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  reset role;

  -- ── payment gateway (service role) ───────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  select * into r from public.claim_payment_slot('merch_checkout', null, null, null, v_runner, 174, 'MYR', v_c3);
  v_log := v_log || format(E'\n%s 24 claim slot: reservation=%s', case when r.is_reservation then 'ok  ' else 'FAIL' end, r.is_reservation);
  update public.payments set provider_request_id = 'TEST098-PR' where provider_request_id = r.provider_request_id;
  select * into r from public.claim_payment_slot('merch_checkout', null, null, null, v_runner, 174, 'MYR', v_c3);
  v_log := v_log || format(E'\n%s 25 claim again reuses PR: %s', case when r.provider_request_id = 'TEST098-PR' and not r.is_reservation then 'ok  ' else 'FAIL' end, r.provider_request_id);
  begin perform public.claim_payment_slot('merch_checkout', null, null, null, v_runner, 174, 'MYR', null);
    v_log := v_log || E'\nFAIL 26 merch_checkout claim without id accepted';
  exception when others then v_log := v_log || E'\nok   26 merch_checkout claim without id rejected: ' || sqlerrm;
  end;

  v_parent := public.confirm_payment('TEST098-PR', 'TEST098-CHARGE', 'fpx');
  perform public.confirm_payment('TEST098-PR', 'TEST098-CHARGE', 'fpx');  -- webhook replay
  reset role;

  select format('%s/%s/%s/%s/%s', status, settlement_status, platform_fee_amount, net_organizer_amount, coalesce(organizer_id::text, 'null'))
    into v_s from public.payments where id = v_parent;
  v_log := v_log || format(E'\n%s 27 parent: %s  [expect completed/not_applicable/9.50/164.50/null]',
    case when v_s = 'completed/not_applicable/9.50/164.50/null' then 'ok  ' else 'FAIL' end, v_s);

  select string_agg(format('%s:%s/%s/%s/%s/%s', o.fulfillment_method, p.gross_amount, p.fee_pct_applied, p.platform_fee_amount,
           p.net_organizer_amount, p.settlement_status), ' ; ' order by p.gross_amount), count(*)
    into v_s, v_n
    from public.payments p join public.merch_orders o on o.id = p.merch_order_id
    where p.parent_payment_id = v_parent;
  -- A delivery: fee = 2×20×5% + 30×10% = 5.00 (no fee on the 8.00 delivery), pct = 5/70 = 7.14
  v_log := v_log || format(E'\n%s 28 children (%s): %s', case when v_n = 3 and v_s =
      'delivery:46.00/5.00/2.00/44.00/unsettled ; pickup:50.00/5.00/2.50/47.50/unsettled ; delivery:78.00/7.14/5.00/73.00/unsettled'
      then 'ok  ' else 'FAIL' end, v_n, v_s);

  set local role service_role;
  select * into r from public.merch_confirm_checkout(v_c3, 'TEST098-PR', null);
  v_log := v_log || format(E'\n%s 29 confirm checkout: %s', case when r.status = 'paid' then 'ok  ' else 'FAIL' end, r.status);
  select * into r from public.merch_confirm_checkout(v_c3, 'TEST098-PR', null);
  v_log := v_log || format(E'\n%s 30 confirm replay: %s', case when r.status = 'paid' then 'ok  ' else 'FAIL' end, r.status);
  begin perform public.merch_confirm_checkout(v_c3, 'OTHER-PR', null);
    v_log := v_log || E'\nFAIL 31 second payment ref accepted';
  exception when others then v_log := v_log || E'\nok   31 second payment ref rejected: ' || sqlerrm;
  end;
  reset role;
  select count(*) into v_n from public.merch_orders where checkout_id = v_c3 and status = 'confirmed' and paid_at is not null;
  v_log := v_log || format(E'\n%s 32 confirmed orders: %s  [expect 3]', case when v_n = 3 then 'ok  ' else 'FAIL' end, v_n);

  -- ── organizer A: delivery + pickup fulfilment ────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('organizer_id', v_org_a))::text, true);
  set local role authenticated;
  begin perform public.merch_ship_order(v_pickup_order, 'J&T', 'X1');
    v_log := v_log || E'\nFAIL 33 shipping a pickup order accepted';
  exception when others then v_log := v_log || E'\nok   33 shipping a pickup order rejected: ' || sqlerrm;
  end;
  begin perform public.merch_ship_order(v_delivery_a, '  ', 'X1');
    v_log := v_log || E'\nFAIL 34 blank courier accepted';
  exception when others then v_log := v_log || E'\nok   34 blank courier rejected: ' || sqlerrm;
  end;
  begin perform public.merch_ship_order(v_delivery_b, 'J&T', 'X1');
    v_log := v_log || E'\nFAIL 35 shipping another organizer''s order accepted';
  exception when others then v_log := v_log || E'\nok   35 shipping another organizer''s order rejected: ' || sqlerrm;
  end;
  perform public.merch_ship_order(v_delivery_a, 'J&T Express', ' JT0001 ');
  v_n := public.merch_update_order_status(array[v_delivery_a], 'ready');
  v_log := v_log || format(E'\n%s 36 "ready" on a delivery order: %s  [expect 0]', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  v_n := public.merch_update_order_status(array[v_delivery_a], 'confirmed');  -- undo shipped
  select format('%s/%s', status, coalesce(courier_name, 'null')) into v_s from public.merch_orders where id = v_delivery_a;
  v_log := v_log || format(E'\n%s 37 undo shipped: %s  [expect confirmed/null]', case when v_s = 'confirmed/null' then 'ok  ' else 'FAIL' end, v_s);
  perform public.merch_ship_order(v_delivery_a, 'J&T Express', ' JT0001 ');
  v_n := public.merch_update_order_status(array[v_delivery_a], 'delivered');
  select format('%s/%s/%s/%s', status, courier_name, tracking_number, delivered_at is not null) into v_s
    from public.merch_orders where id = v_delivery_a;
  v_log := v_log || format(E'\n%s 38 delivered: %s', case when v_s = 'delivered/J&T Express/JT0001/t' then 'ok  ' else 'FAIL' end, v_s);
  v_n := public.merch_update_order_status(array[v_delivery_a], 'cancelled');
  v_log := v_log || format(E'\n%s 39 cancel a delivered order: %s  [expect 0]', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- cancelling the paid pickup order restocks it and takes it out of settlement
  v_n := public.merch_update_order_status(array[v_pickup_order], 'cancelled');
  reset role;
  select settlement_status into v_s from public.payments where merch_order_id = v_pickup_order and parent_payment_id = v_parent;
  select stock into v_num from public.merch_variants where id = v_tee_m;
  v_log := v_log || format(E'\n%s 40 cancelled paid order: settlement=%s tee stock=%s  [expect not_applicable, 5]',
    case when v_s = 'not_applicable' and v_num = 5 then 'ok  ' else 'FAIL' end, v_s, v_num);

  -- ── REPC: delivery orders are never handed over at the counter ───────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_runner_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select * into r from public.merch_checkout(jsonb_build_array(
    jsonb_build_object('variant_id', v_cap_one, 'quantity', 1, 'fulfillment', 'delivery')), 'fpx', v_addr);
  v_c4 := r.checkout_id;
  reset role;
  select event_id = v_ev_a2 into v_ok from public.merch_orders where checkout_id = v_c4;
  v_log := v_log || format(E'\n%s 41 delivery order keeps its shared event tag: %s', case when v_ok then 'ok  ' else 'FAIL' end, v_ok);
  update public.merch_checkouts set status = 'paid', payment_ref = 'TEST098-PR4' where id = v_c4;
  update public.merch_orders set status = 'confirmed' where checkout_id = v_c4;
  insert into public.registrations (runner_id, event_id, organizer_id, bib_number, payment_status, checked_in)
    values (v_runner, v_ev_a2, v_org_a, 'T098-1', 'paid', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('organizer_id', v_org_a))::text, true);
  select count(*) into v_n from public.merch_collect_for_runner(v_ev_a2, v_runner);
  v_log := v_log || format(E'\n%s 42 REPC hand-over lists delivery orders: %s  [expect 0]', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- ── payouts after the deadlines pass ─────────────────────────────────────
  perform set_config('request.jwt.claims', '{}', true);
  update public.merch_products set order_deadline = now() - interval '1 minute' where organizer_id in (v_org_a, v_org_b);
  perform public.generate_ready_payouts();
  select string_agg(format('%s:%s/%s', o.fulfillment_method, pi.net_amount, p.settlement_status), ' ; ' order by pi.net_amount), count(*)
    into v_s, v_n
    from public.payout_items pi
    join public.payments p on p.id = pi.payment_id
    join public.merch_orders o on o.id = p.merch_order_id
    where o.checkout_id = v_c3;
  v_log := v_log || format(E'\n%s 43 payout items (%s): %s  [cancelled pickup excluded]',
    case when v_n = 2 and v_s = 'delivery:44.00/queued ; delivery:73.00/queued' then 'ok  ' else 'FAIL' end, v_n, v_s);
  select count(*) into v_n from public.payout_items where payment_id = v_parent;
  v_log := v_log || format(E'\n%s 44 parent never paid out: %s', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- organizer B cannot cancel once the order is queued for payout
  perform set_config('request.jwt.claims', json_build_object('sub', v_org_b_user, 'role', 'authenticated',
    'app_metadata', json_build_object('organizer_id', v_org_b))::text, true);
  set local role authenticated;
  begin perform public.merch_update_order_status(array[v_delivery_b], 'cancelled');
    v_log := v_log || E'\nFAIL 45 cancel after payout queued accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 45 cancel after payout queued rejected: %s', case when sqlerrm like '%payout batch%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- organizer B cannot tag a product with organizer A's event
  begin
    insert into public.merch_products (event_id, organizer_id, name, price, fulfillment_mode)
      values (v_ev_a1, v_org_b, 'TEST098 sneaky', 1, 'pickup');
    v_log := v_log || E'\nFAIL 46 product on another organizer''s event accepted';
  exception when others then v_log := v_log || E'\nok   46 product on another organizer''s event rejected: ' || sqlerrm;
  end;
  insert into public.merch_products (event_id, organizer_id, name, price, fulfillment_mode, order_deadline)
    values (null, v_org_b, 'TEST098 B store item', 1, 'delivery', now() + interval '1 day');
  v_log := v_log || E'\nok   47 organizer creates store-wide delivery product';
  reset role;

  -- ── expiry, payment after cancel, legacy orders, direct writes ───────────
  update public.merch_products set order_deadline = now() + interval '1 day' where id = v_bottle;
  perform set_config('request.jwt.claims', json_build_object('sub', v_runner_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select * into r from public.merch_checkout(jsonb_build_array(
    jsonb_build_object('variant_id', v_bottle_one, 'quantity', 1)), 'card', v_addr);
  v_c5 := r.checkout_id;
  begin
    insert into public.merch_checkouts (runner_id, total_amount, status) values (v_runner, 0, 'paid');
    v_log := v_log || E'\nFAIL 48 runner inserted a checkout directly';
  exception when others then v_log := v_log || E'\nok   48 direct checkout insert rejected: ' || sqlerrm;
  end;
  update public.merch_orders set status = 'confirmed' where checkout_id = v_c5;
  get diagnostics v_n = row_count;
  v_log := v_log || format(E'\n%s 49 runner cannot update own orders: %s rows  [expect 0]', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  reset role;

  update public.merch_checkouts set expires_at = now() - interval '1 second' where id = v_c5;
  update public.merch_orders set expires_at = now() - interval '1 second' where checkout_id = v_c5;
  perform public.merch_release_expired_orders();
  select format('%s/%s', c.status, c.cancel_reason) into v_s from public.merch_checkouts c where c.id = v_c5;
  select stock into v_n from public.merch_variants where id = v_bottle_one;
  v_log := v_log || format(E'\n%s 50 expired checkout: %s, bottle stock %s  [expect cancelled/expired, 2]',
    case when v_s = 'cancelled/expired' and v_n = 2 then 'ok  ' else 'FAIL' end, v_s, v_n);

  -- a late payment on the expired checkout: recorded, nothing to settle
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  select * into r from public.claim_payment_slot('merch_checkout', null, null, null, v_runner, 46, 'MYR', v_c5);
  update public.payments set provider_request_id = 'TEST098-PR5' where provider_request_id = r.provider_request_id;
  v_parent := public.confirm_payment('TEST098-PR5', 'TEST098-CHARGE5', 'card');
  begin perform public.merch_confirm_checkout(v_c5, 'TEST098-PR5', null);
    v_log := v_log || E'\nFAIL 51 confirm on a cancelled checkout accepted';
  exception when others then v_log := v_log || E'\nok   51 confirm on a cancelled checkout rejected: ' || sqlerrm;
  end;
  reset role;
  select count(*) into v_n from public.payments where parent_payment_id = v_parent;
  select settlement_status into v_s from public.payments where id = v_parent;
  select count(*) into v_num from public.audit_log where action = 'merch_checkout_paid_after_cancel' and target_id = v_c5;
  v_log := v_log || format(E'\n%s 52 late payment: children=%s parent=%s audit=%s  [expect 0, not_applicable, 1]',
    case when v_n = 0 and v_s = 'not_applicable' and v_num = 1 then 'ok  ' else 'FAIL' end, v_n, v_s, v_num);

  -- a pending order created before 098 (no checkout) can still be cancelled
  insert into public.merch_orders (runner_id, organizer_id, event_id, total_amount, status, expires_at, payment_method)
    values (v_runner, v_org_a, v_ev_a1, 50, 'pending', now() + interval '10 minutes', 'fpx') returning id into v_legacy;
  insert into public.merch_order_items (order_id, variant_id, quantity, unit_price, product_name, variant_label)
    values (v_legacy, v_tee_m, 1, 50, 'TEST098 Tee', 'M');
  update public.merch_variants set stock = stock - 1 where id = v_tee_m;
  perform set_config('request.jwt.claims', json_build_object('sub', v_runner_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_ok := public.merch_cancel_checkout(v_legacy);
  reset role;
  select stock into v_n from public.merch_variants where id = v_tee_m;
  select status into v_s from public.merch_orders where id = v_legacy;
  v_log := v_log || format(E'\n%s 53 legacy order cancel: %s/%s, tee stock %s  [expect t/cancelled, 5]',
    case when v_ok and v_s = 'cancelled' and v_n = 5 then 'ok  ' else 'FAIL' end, v_ok, v_s, v_n);

  -- an organizer can still cancel a legacy pending order
  insert into public.merch_orders (runner_id, organizer_id, event_id, total_amount, status)
    values (v_runner, v_org_a, v_ev_a1, 50, 'pending') returning id into v_legacy;
  perform set_config('request.jwt.claims', json_build_object('sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('organizer_id', v_org_a))::text, true);
  set local role authenticated;
  v_n := public.merch_update_order_status(array[v_legacy], 'cancelled');
  reset role;
  v_log := v_log || format(E'\n%s 54 organizer cancels legacy pending order: %s  [expect 1]', case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);

  select count(*) into v_n from public.merch_product_sales where name = 'TEST098 Store Tote' and items_sold = 1;
  v_log := v_log || format(E'\n%s 55 sales view counts delivered items: %s', case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);

  raise exception 'TEST REPORT 098 (all changes rolled back):%', v_log;
end
$test$;
