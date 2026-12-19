-- ============================================================================
-- Migration 097 flow test: variable commission engine & post-close payouts.
--
-- Covers:
-- - platform_settings defaults (default_registration_fee_pct,
--   default_merch_fee_pct, default_photo_fee_pct)
-- - 0..100 CHECK constraints on events, race_categories, merch_products and
--   merch_products.order_deadline
-- - guard_commission_rate_write() blocking non-admin edits on all 3 tables
-- - effective commission precedence in confirm_payment()
--   (category > event > platform default) + percentage-only math (zero tax)
-- - immutable fee snapshot via guard_payment_snapshot_immutable()
-- - payout_batches / payout_items RLS, UNIQUE(payment_id), service_role locks
-- - generate_ready_payouts() post-close eligibility & duplicate-batch prevention
-- - disburse_payout_batch() marking disbursed, audit trail, idempotent replay,
--   rejecting double disbursement with different ref, and refund safety guard
--
-- Self-contained: creates its own auth users, organizers, events, categories,
-- runners, registrations, merch products/orders, and payments. One DO block
-- ending with RAISE EXCEPTION so every change rolls back.
-- ============================================================================

do $test$
declare
  v_log text := '';
  -- users & profiles
  v_admin_user  uuid := gen_random_uuid();
  v_org_a_user  uuid := gen_random_uuid();
  v_org_b_user  uuid := gen_random_uuid();
  v_runner_user   uuid := gen_random_uuid();
  v_runner_user_2 uuid := gen_random_uuid();
  v_runner_1      uuid;
  v_runner_2      uuid;
  v_org_a       uuid;
  v_org_b       uuid;
  -- events & categories
  v_ev_open     uuid;
  v_ev_closed   uuid;
  v_ev_override uuid;
  v_ev_b_closed uuid;
  v_cat_default uuid;
  v_cat_ev_ovr  uuid;
  v_cat_ovr     uuid;
  v_cat_open    uuid;
  v_cat_b       uuid;
  -- registrations & merch
  v_reg_default uuid;
  v_reg_ev_ovr  uuid;
  v_reg_cat_ovr uuid;
  v_reg_open    uuid;
  v_reg_b       uuid;
  v_prod_a      uuid;
  v_var_a       uuid;
  v_order_a     uuid;
  -- payments & payouts
  v_pay_default uuid;
  v_pay_ev_ovr  uuid;
  v_pay_cat_ovr uuid;
  v_pay_dup     uuid;
  v_pay_open    uuid;
  v_pay_merch   uuid;
  v_pay_b       uuid;
  v_pay_check   uuid;
  v_batch_a_reg uuid;
  v_batch_a_mrc uuid;
  v_batch_b_reg uuid;
  v_batch       public.payout_batches;
  -- scratch
  v_n   int;
  v_s   text;
  v_ok  boolean;
begin
  -- ── 0. setup (as session owner) ──────────────────────────────────────────
  insert into auth.users (id, email, raw_app_meta_data) values
    (v_admin_user,    'admin-097@test.local',    jsonb_build_object('role', 'admin')),
    (v_org_a_user,    'org-a-097@test.local',    '{}'::jsonb),
    (v_org_b_user,    'org-b-097@test.local',    '{}'::jsonb),
    (v_runner_user,   'runner-1-097@test.local', '{}'::jsonb),
    (v_runner_user_2, 'runner-2-097@test.local', '{}'::jsonb);

  insert into public.runner_profiles (user_id, full_name, pdpa_agreed)
    values (v_runner_user, 'TEST097 Runner 1', true) returning id into v_runner_1;
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed)
    values (v_runner_user_2, 'TEST097 Runner 2', true) returning id into v_runner_2;

  insert into public.organizers (name, slug, contact_email, is_active, approved_at)
    values ('TEST097 Org A', 'test097-org-a', 'org-a-097@test.local', true, now())
    returning id into v_org_a;
  insert into public.organizers (name, slug, contact_email, is_active, approved_at)
    values ('TEST097 Org B', 'test097-org-b', 'org-b-097@test.local', true, now())
    returning id into v_org_b;

  -- ── 1. platform_settings defaults ────────────────────────────────────────
  select count(*) into v_n
    from public.platform_settings
   where key in ('default_registration_fee_pct', 'default_merch_fee_pct', 'default_photo_fee_pct');
  v_log := v_log || format(E'\n%s 01 platform_settings seeds all 3 default fee keys: %s/3',
    case when v_n = 3 then 'ok  ' else 'FAIL' end, v_n);

  -- Set deterministic rates for math assertions (rolled back at end)
  update public.platform_settings set value = '5.00'::jsonb where key = 'default_registration_fee_pct';
  update public.platform_settings set value = '6.00'::jsonb where key = 'default_merch_fee_pct';
  update public.platform_settings set value = '5.00'::jsonb where key = 'default_photo_fee_pct';

  select (value #>> '{}')::numeric = 5.00 into v_ok
    from public.platform_settings where key = 'default_photo_fee_pct';
  v_log := v_log || format(E'\n%s 02 default_photo_fee_pct parses as numeric 5.00',
    case when v_ok then 'ok  ' else 'FAIL' end);

  -- ── 2. schema & 0..100 CHECK constraints ─────────────────────────────────
  select count(*) into v_n
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'merch_products'
     and column_name in ('platform_fee_pct', 'order_deadline');
  v_log := v_log || format(E'\n%s 03 merch_products has platform_fee_pct & order_deadline: %s/2',
    case when v_n = 2 then 'ok  ' else 'FAIL' end, v_n);

  begin
    insert into public.events (organizer_id, name, event_date, status, platform_fee_pct)
      values (v_org_a, 'TEST097 Bad Fee', current_date + 10, 'draft', 100.01);
    v_log := v_log || E'\nFAIL 04 events.platform_fee_pct > 100 accepted';
  exception when check_violation then
    v_log := v_log || E'\nok   04 events.platform_fee_pct > 100 rejected';
  end;

  begin
    insert into public.events (organizer_id, name, event_date, status, photo_fee_pct)
      values (v_org_a, 'TEST097 Bad Photo Fee', current_date + 10, 'draft', -0.01);
    v_log := v_log || E'\nFAIL 05 events.photo_fee_pct < 0 accepted';
  exception when check_violation then
    v_log := v_log || E'\nok   05 events.photo_fee_pct < 0 rejected';
  end;

  -- Create real fixture events & categories
  insert into public.events (organizer_id, name, event_date, status, reg_close, platform_fee_pct, photo_fee_pct)
    values (v_org_a, 'TEST097 Open', current_date + 30, 'published', now() + interval '15 days', null, null)
    returning id into v_ev_open;
  insert into public.events (organizer_id, name, event_date, status, reg_close, platform_fee_pct, photo_fee_pct)
    values (v_org_a, 'TEST097 Closed Default', current_date - 2, 'closed', now() - interval '3 days', null, null)
    returning id into v_ev_closed;
  insert into public.events (organizer_id, name, event_date, status, reg_close, platform_fee_pct, photo_fee_pct)
    values (v_org_a, 'TEST097 Closed Override', current_date - 1, 'published', now() - interval '1 day', 8.00, 12.00)
    returning id into v_ev_override;
  insert into public.events (organizer_id, name, event_date, status, reg_close, platform_fee_pct)
    values (v_org_b, 'TEST097 Org B Closed', current_date - 1, 'closed', now() - interval '2 days', 4.00)
    returning id into v_ev_b_closed;

  begin
    insert into public.race_categories (event_id, organizer_id, name, price, platform_fee_pct)
      values (v_ev_closed, v_org_a, 'Bad Cat', 50.00, 101.00);
    v_log := v_log || E'\nFAIL 06 race_categories.platform_fee_pct > 100 accepted';
  exception when check_violation then
    v_log := v_log || E'\nok   06 race_categories.platform_fee_pct > 100 rejected';
  end;

  begin
    insert into public.merch_products (event_id, organizer_id, name, price, platform_fee_pct, order_deadline)
      values (v_ev_closed, v_org_a, 'Bad Merch', 50.00, -1.00, now() - interval '1 day');
    v_log := v_log || E'\nFAIL 07 merch_products.platform_fee_pct < 0 accepted';
  exception when check_violation then
    v_log := v_log || E'\nok   07 merch_products.platform_fee_pct < 0 rejected';
  end;

  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price, platform_fee_pct)
    values (v_ev_closed, v_org_a, 'Default Fee Cat', 'T97D-', 1, 50, 100.00, null)
    returning id into v_cat_default;
  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price, platform_fee_pct)
    values (v_ev_override, v_org_a, 'Event Override Cat', 'T97E-', 1, 50, 200.00, null)
    returning id into v_cat_ev_ovr;
  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price, platform_fee_pct)
    values (v_ev_override, v_org_a, 'Category Override Cat', 'T97C-', 1, 50, 100.00, 3.50)
    returning id into v_cat_ovr;
  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price, platform_fee_pct)
    values (v_ev_open, v_org_a, 'Open Cat', 'T97O-', 1, 50, 100.00, null)
    returning id into v_cat_open;
  insert into public.race_categories (event_id, organizer_id, name, bib_prefix, bib_start, max_slots, price, platform_fee_pct)
    values (v_ev_b_closed, v_org_b, 'Org B Cat', 'T97B-', 1, 50, 100.00, null)
    returning id into v_cat_b;

  insert into public.merch_products (event_id, organizer_id, name, price, platform_fee_pct, order_deadline)
    values (v_ev_closed, v_org_a, 'TEST097 Tee', 50.00, 10.00, now() - interval '1 day')
    returning id into v_prod_a;
  insert into public.merch_variants (product_id, size, stock)
    values (v_prod_a, 'L', 10) returning id into v_var_a;

  -- ── 3. guard_commission_rate_write() triggers ────────────────────────────
  perform set_config('request.jwt.claims', json_build_object(
    'sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('role', 'organizer', 'organizer_id', v_org_a)
  )::text, true);
  set local role authenticated;

  begin
    insert into public.events (organizer_id, name, event_date, status, platform_fee_pct)
      values (v_org_a, 'TEST097 Sneaky Ev', current_date + 20, 'draft', 1.00);
    v_log := v_log || E'\nFAIL 08 non-admin event INSERT with platform_fee_pct allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 08 non-admin event INSERT platform_fee_pct blocked: %s',
      case when sqlerrm like '%Only platform admins can set commission rates%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    insert into public.events (organizer_id, name, event_date, status, photo_fee_pct)
      values (v_org_a, 'TEST097 Sneaky Photo', current_date + 20, 'draft', 1.00);
    v_log := v_log || E'\nFAIL 09 non-admin event INSERT with photo_fee_pct allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 09 non-admin event INSERT photo_fee_pct blocked: %s',
      case when sqlerrm like '%Only platform admins can set photo commission rates%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    update public.events set platform_fee_pct = 0.00 where id = v_ev_closed;
    v_log := v_log || E'\nFAIL 10 non-admin event UPDATE platform_fee_pct allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 10 non-admin event UPDATE platform_fee_pct blocked: %s',
      case when sqlerrm like '%Only platform admins can modify commission rates%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    update public.events set photo_fee_pct = 0.00 where id = v_ev_override;
    v_log := v_log || E'\nFAIL 11 non-admin event UPDATE photo_fee_pct allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 11 non-admin event UPDATE photo_fee_pct blocked: %s',
      case when sqlerrm like '%Only platform admins can modify photo commission rates%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    insert into public.race_categories (event_id, organizer_id, name, price, platform_fee_pct)
      values (v_ev_closed, v_org_a, 'Sneaky Cat', 50.00, 0.50);
    v_log := v_log || E'\nFAIL 12 non-admin category INSERT platform_fee_pct allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 12 non-admin category INSERT platform_fee_pct blocked: %s',
      case when sqlerrm like '%Only platform admins can set commission rates%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    update public.race_categories set platform_fee_pct = 0.00 where id = v_cat_ovr;
    v_log := v_log || E'\nFAIL 13 non-admin category UPDATE platform_fee_pct allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 13 non-admin category UPDATE platform_fee_pct blocked: %s',
      case when sqlerrm like '%Only platform admins can modify commission rates%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    insert into public.merch_products (event_id, organizer_id, name, price, platform_fee_pct, order_deadline)
      values (v_ev_closed, v_org_a, 'Sneaky Merch', 20.00, 0.00, now() + interval '5 days');
    v_log := v_log || E'\nFAIL 14 non-admin merch INSERT platform_fee_pct allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 14 non-admin merch INSERT platform_fee_pct blocked: %s',
      case when sqlerrm like '%Only platform admins can set commission rates%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    update public.merch_products set platform_fee_pct = 0.00 where id = v_prod_a;
    v_log := v_log || E'\nFAIL 15 non-admin merch UPDATE platform_fee_pct allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 15 non-admin merch UPDATE platform_fee_pct blocked: %s',
      case when sqlerrm like '%Only platform admins can modify commission rates%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- Non-admin CAN still update non-commission fields
  update public.events set location = 'KLCC' where id = v_ev_closed;
  get diagnostics v_n = row_count;
  v_log := v_log || format(E'\n%s 16 non-admin event UPDATE of non-commission field allowed: %s row',
    case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);

  -- Admin JWT passes guard_commission_rate_write() trigger
  reset role;
  perform set_config('request.jwt.claims', json_build_object(
    'sub', v_admin_user, 'role', 'authenticated',
    'app_metadata', json_build_object('role', 'admin', 'organizer_id', v_org_a)
  )::text, true);
  set local role authenticated;
  update public.events set platform_fee_pct = 9.00, photo_fee_pct = 11.00 where id = v_ev_override;
  get diagnostics v_n = row_count;
  update public.events set platform_fee_pct = 8.00, photo_fee_pct = 12.00 where id = v_ev_override;
  v_log := v_log || format(E'\n%s 17 admin JWT passes guard_commission_rate_write() trigger: %s row',
    case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);
  reset role;

  -- ── 4. confirm_payment() precedence + percentage-only snapshot ───────────
  insert into public.registrations (runner_id, event_id, category_id, organizer_id, bib_number, payment_status)
    values (v_runner_1, v_ev_closed, v_cat_default, v_org_a, 'PEND-097-D', 'pending')
    returning id into v_reg_default;
  insert into public.registrations (runner_id, event_id, category_id, organizer_id, bib_number, payment_status)
    values (v_runner_1, v_ev_override, v_cat_ev_ovr, v_org_a, 'PEND-097-E', 'pending')
    returning id into v_reg_ev_ovr;
  insert into public.registrations (runner_id, event_id, category_id, organizer_id, bib_number, payment_status)
    values (v_runner_2, v_ev_override, v_cat_ovr, v_org_a, 'PEND-097-C', 'pending')
    returning id into v_reg_cat_ovr;
  insert into public.registrations (runner_id, event_id, category_id, organizer_id, bib_number, payment_status)
    values (v_runner_1, v_ev_open, v_cat_open, v_org_a, 'PEND-097-O', 'pending')
    returning id into v_reg_open;
  insert into public.registrations (runner_id, event_id, category_id, organizer_id, bib_number, payment_status)
    values (v_runner_1, v_ev_b_closed, v_cat_b, v_org_b, 'PEND-097-B', 'pending')
    returning id into v_reg_b;

  insert into public.merch_orders (runner_id, organizer_id, event_id, total_amount, status, payment_method)
    values (v_runner_1, v_org_a, v_ev_closed, 50.00, 'confirmed', 'fpx')
    returning id into v_order_a;
  insert into public.merch_order_items (order_id, variant_id, quantity, unit_price, product_name, variant_label)
    values (v_order_a, v_var_a, 1, 50.00, 'TEST097 Tee', 'L');

  insert into public.payments (order_type, registration_id, organizer_id, runner_id, provider_request_id, amount, currency, status)
    values ('registration', v_reg_default, v_org_a, v_runner_1, 'TEST097-PR-DEF', 100.00, 'MYR', 'pending');
  insert into public.payments (order_type, registration_id, organizer_id, runner_id, provider_request_id, amount, currency, status)
    values ('registration', v_reg_ev_ovr, v_org_a, v_runner_1, 'TEST097-PR-EV', 200.00, 'MYR', 'pending');
  insert into public.payments (order_type, registration_id, organizer_id, runner_id, provider_request_id, amount, currency, status)
    values ('registration', v_reg_cat_ovr, v_org_a, v_runner_2, 'TEST097-PR-CAT', 100.00, 'MYR', 'pending');
  insert into public.payments (order_type, registration_id, organizer_id, runner_id, provider_request_id, amount, currency, status)
    values ('registration', v_reg_default, v_org_a, v_runner_1, 'TEST097-PR-DUP', 100.00, 'MYR', 'pending');
  insert into public.payments (order_type, registration_id, organizer_id, runner_id, provider_request_id, amount, currency, status)
    values ('registration', v_reg_open, v_org_a, v_runner_1, 'TEST097-PR-OPEN', 100.00, 'MYR', 'pending');
  insert into public.payments (order_type, registration_id, organizer_id, runner_id, provider_request_id, amount, currency, status)
    values ('registration', v_reg_b, v_org_b, v_runner_1, 'TEST097-PR-B', 100.00, 'MYR', 'pending');
  insert into public.payments (order_type, merch_order_id, organizer_id, runner_id, provider_request_id, amount, currency, status)
    values ('merch', v_order_a, v_org_a, v_runner_1, 'TEST097-PR-MERCH', 50.00, 'MYR', 'pending');

  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;

  v_pay_default := public.confirm_payment('TEST097-PR-DEF',   'CHG-DEF',   'fpx');
  v_pay_ev_ovr  := public.confirm_payment('TEST097-PR-EV',    'CHG-EV',    'fpx');
  v_pay_cat_ovr := public.confirm_payment('TEST097-PR-CAT',   'CHG-CAT',   'fpx');
  v_pay_dup     := public.confirm_payment('TEST097-PR-DUP',   'CHG-DUP',   'fpx');
  v_pay_open    := public.confirm_payment('TEST097-PR-OPEN',  'CHG-OPEN',  'fpx');
  v_pay_b       := public.confirm_payment('TEST097-PR-B',     'CHG-B',     'fpx');
  v_pay_merch   := public.confirm_payment('TEST097-PR-MERCH', 'CHG-MERCH', 'fpx');

  -- Idempotent replay returns same id without altering snapshot
  v_pay_check := public.confirm_payment('TEST097-PR-CAT', 'CHG-CAT-REPLAY', 'card');
  v_log := v_log || format(E'\n%s 18 confirm_payment replay is idempotent',
    case when v_pay_check = v_pay_cat_ovr then 'ok  ' else 'FAIL' end);
  reset role;

  -- Platform default: 5.00% of 100.00 = 5.00 fee, 95.00 net
  select format('%s/%s/%s/%s/%s', gross_amount, fee_pct_applied, platform_fee_amount, net_organizer_amount, settlement_status)
    into v_s from public.payments where id = v_pay_default;
  v_log := v_log || format(E'\n%s 19 default fee snapshot: %s  [expect 100.00/5.00/5.00/95.00/unsettled]',
    case when v_s = '100.00/5.00/5.00/95.00/unsettled' then 'ok  ' else 'FAIL' end, v_s);

  -- Event override beats default: 8.00% of 200.00 = 16.00 fee, 184.00 net
  select format('%s/%s/%s/%s/%s', gross_amount, fee_pct_applied, platform_fee_amount, net_organizer_amount, settlement_status)
    into v_s from public.payments where id = v_pay_ev_ovr;
  v_log := v_log || format(E'\n%s 20 event override fee snapshot: %s  [expect 200.00/8.00/16.00/184.00/unsettled]',
    case when v_s = '200.00/8.00/16.00/184.00/unsettled' then 'ok  ' else 'FAIL' end, v_s);

  -- Category override beats event override: 3.50% of 100.00 = 3.50 fee, 96.50 net
  select format('%s/%s/%s/%s/%s', gross_amount, fee_pct_applied, platform_fee_amount, net_organizer_amount, settlement_status)
    into v_s from public.payments where id = v_pay_cat_ovr;
  v_log := v_log || format(E'\n%s 21 category > event override snapshot: %s  [expect 100.00/3.50/3.50/96.50/unsettled]',
    case when v_s = '100.00/3.50/3.50/96.50/unsettled' then 'ok  ' else 'FAIL' end, v_s);

  -- Merch override: 10.00% of 50.00 = 5.00 fee, 45.00 net
  select format('%s/%s/%s/%s/%s', gross_amount, fee_pct_applied, platform_fee_amount, net_organizer_amount, settlement_status)
    into v_s from public.payments where id = v_pay_merch;
  v_log := v_log || format(E'\n%s 22 merch override fee snapshot: %s  [expect 50.00/10.00/5.00/45.00/unsettled]',
    case when v_s = '50.00/10.00/5.00/45.00/unsettled' then 'ok  ' else 'FAIL' end, v_s);

  -- Duplicate registration charge marked not_applicable with zero fee/net
  select format('%s/%s/%s/%s', fee_pct_applied, platform_fee_amount, net_organizer_amount, settlement_status)
    into v_s from public.payments where id = v_pay_dup;
  v_log := v_log || format(E'\n%s 23 duplicate charge snapshot: %s  [expect 0.00/0.00/0.00/not_applicable]',
    case when v_s = '0.00/0.00/0.00/not_applicable' then 'ok  ' else 'FAIL' end, v_s);

  -- ── 5. immutable fee snapshot trigger ────────────────────────────────────
  -- Changing rate on event/category later does NOT alter confirmed snapshot
  update public.race_categories set platform_fee_pct = 25.00 where id = v_cat_ovr;
  select fee_pct_applied = 3.50 into v_ok from public.payments where id = v_pay_cat_ovr;
  v_log := v_log || format(E'\n%s 24 later rate edit leaves confirmed snapshot intact',
    case when v_ok then 'ok  ' else 'FAIL' end);

  begin
    update public.payments set platform_fee_amount = 0.00 where id = v_pay_default;
    v_log := v_log || E'\nFAIL 25 direct edit of platform_fee_amount allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 25 guard_payment_snapshot_immutable blocks fee edit: %s',
      case when sqlerrm like '%Payment commission snapshot is immutable once confirmed%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    update public.payments set net_organizer_amount = 100.00 where id = v_pay_default;
    v_log := v_log || E'\nFAIL 26 direct edit of net_organizer_amount allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 26 guard_payment_snapshot_immutable blocks net edit: %s',
      case when sqlerrm like '%Payment commission snapshot is immutable once confirmed%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- ── 6. RPC privilege lockdown ────────────────────────────────────────────
  v_ok := not has_function_privilege('anon', 'public.confirm_payment(text, text, text)', 'execute')
      and not has_function_privilege('authenticated', 'public.confirm_payment(text, text, text)', 'execute')
      and has_function_privilege('service_role', 'public.confirm_payment(text, text, text)', 'execute')
      and not has_function_privilege('anon', 'public.generate_ready_payouts()', 'execute')
      and not has_function_privilege('authenticated', 'public.generate_ready_payouts()', 'execute')
      and has_function_privilege('service_role', 'public.generate_ready_payouts()', 'execute')
      and not has_function_privilege('anon', 'public.disburse_payout_batch(uuid, text, text, uuid)', 'execute')
      and not has_function_privilege('authenticated', 'public.disburse_payout_batch(uuid, text, text, uuid)', 'execute')
      and has_function_privilege('service_role', 'public.disburse_payout_batch(uuid, text, text, uuid)', 'execute');
  v_log := v_log || format(E'\n%s 27 confirm_payment & payout RPCs locked to service_role only',
    case when v_ok then 'ok  ' else 'FAIL' end);

  -- ── 7. generate_ready_payouts(): post-close eligibility & dedupe ─────────
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  perform public.generate_ready_payouts();
  reset role;

  -- Open event payment & duplicate charge must NOT be queued
  select count(*) into v_n from public.payout_items where payment_id in (v_pay_open, v_pay_dup);
  v_log := v_log || format(E'\n%s 28 open event & duplicate charge excluded from payouts: %s items  [expect 0]',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- Closed Org A event_registration batch for v_ev_closed (100 / 5 / 95)
  select b.id, format('%s/%s/%s/%s/%s', b.scope_type, b.status, b.gross_total, b.fee_total, b.net_payout)
    into v_batch_a_reg, v_s
    from public.payout_batches b
   where b.organizer_id = v_org_a and b.event_id = v_ev_closed and b.scope_type = 'event_registration';
  v_log := v_log || format(E'\n%s 29 closed reg batch created: %s  [expect event_registration/ready/100.00/5.00/95.00]',
    case when v_s = 'event_registration/ready/100.00/5.00/95.00' then 'ok  ' else 'FAIL' end, coalesce(v_s, 'null'));

  -- Closed Org A merch_deadline batch (50 / 5 / 45)
  select b.id, format('%s/%s/%s/%s/%s', b.scope_type, b.status, b.gross_total, b.fee_total, b.net_payout)
    into v_batch_a_mrc, v_s
    from public.payout_batches b
   where b.organizer_id = v_org_a and b.event_id = v_ev_closed and b.scope_type = 'merch_deadline';
  v_log := v_log || format(E'\n%s 30 closed merch batch created: %s  [expect merch_deadline/ready/50.00/5.00/45.00]',
    case when v_s = 'merch_deadline/ready/50.00/5.00/45.00' then 'ok  ' else 'FAIL' end, coalesce(v_s, 'null'));

  -- Closed Org B batch (100 / 4 / 96)
  select b.id into v_batch_b_reg
    from public.payout_batches b
   where b.organizer_id = v_org_b and b.event_id = v_ev_b_closed and b.scope_type = 'event_registration';

  select settlement_status into v_s from public.payments where id = v_pay_default;
  v_log := v_log || format(E'\n%s 31 batched payment marked queued: %s',
    case when v_s = 'queued' then 'ok  ' else 'FAIL' end, v_s);

  -- Re-running generate_ready_payouts() produces 0 new batches/items
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  select count(*) into v_n from public.generate_ready_payouts();
  reset role;
  v_log := v_log || format(E'\n%s 32 duplicate generate_ready_payouts() creates %s new batches  [expect 0]',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- UNIQUE(payment_id) prevents manual duplicate payout_items row
  begin
    insert into public.payout_items (payout_batch_id, payment_id, gross_amount, fee_amount, net_amount)
      values (v_batch_a_reg, v_pay_default, 100.00, 5.00, 95.00);
    v_log := v_log || E'\nFAIL 33 duplicate payout_items.payment_id accepted';
  exception when unique_violation then
    v_log := v_log || E'\nok   33 payout_items UNIQUE(payment_id) prevents double payout';
  end;

  -- ── 8. payout_batches & payout_items RLS isolation ───────────────────────
  perform set_config('request.jwt.claims', json_build_object(
    'sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('role', 'organizer', 'organizer_id', v_org_a)
  )::text, true);
  set local role authenticated;
  select count(*) into v_n from public.payout_batches where organizer_id in (v_org_a, v_org_b);
  v_log := v_log || format(E'\n%s 34 organizer A reads only own payout_batches: %s/3',
    case when v_n = 3 then 'ok  ' else 'FAIL' end, v_n);
  select count(*) into v_n from public.payout_batches where organizer_id = v_org_b;
  v_log := v_log || format(E'\n%s 35 organizer A denied reading organizer B payout_batches: %s  [expect 0]',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  select count(*) into v_n from public.payout_items where payout_batch_id = v_batch_b_reg;
  v_log := v_log || format(E'\n%s 36 organizer A denied reading organizer B payout_items: %s  [expect 0]',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', v_runner_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_n from public.payout_batches where organizer_id in (v_org_a, v_org_b);
  v_log := v_log || format(E'\n%s 37 runner denied reading payout_batches: %s  [expect 0]',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  reset role;

  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  set local role anon;
  select count(*) into v_n from public.payout_batches where organizer_id in (v_org_a, v_org_b);
  v_log := v_log || format(E'\n%s 38 anon denied reading payout_batches: %s  [expect 0]',
    case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  reset role;

  perform set_config('request.jwt.claims', json_build_object(
    'sub', v_admin_user, 'role', 'authenticated',
    'app_metadata', json_build_object('role', 'admin')
  )::text, true);
  set local role authenticated;
  select count(*) into v_n from public.payout_batches where organizer_id in (v_org_a, v_org_b);
  v_log := v_log || format(E'\n%s 39 admin reads all payout_batches: %s/4',
    case when v_n = 4 then 'ok  ' else 'FAIL' end, v_n);
  reset role;

  -- ── 9. disburse_payout_batch(): mark disbursed, audit, double-disburse guard
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;

  begin
    perform public.disburse_payout_batch(v_batch_a_reg, '   ', 'blank ref', v_admin_user);
    v_log := v_log || E'\nFAIL 40 blank transfer reference accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 40 blank transfer reference rejected: %s',
      case when sqlerrm like '%Transfer reference is required%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin
    perform public.disburse_payout_batch(gen_random_uuid(), 'REF-MISSING', null, v_admin_user);
    v_log := v_log || E'\nFAIL 41 missing payout batch accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 41 missing payout batch rejected: %s',
      case when sqlerrm like '%Payout batch not found%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  select * into v_batch
    from public.disburse_payout_batch(v_batch_a_reg, 'MBB-TEST097-001', 'Batch payout', v_admin_user);
  reset role;

  select settlement_status into v_s from public.payments where id = v_pay_default;
  select count(*) into v_n
    from public.audit_log
   where action = 'payout_batch_disbursed'
     and target_id = v_batch_a_reg
     and metadata->>'transfer_reference' = 'MBB-TEST097-001';
  v_log := v_log || format(E'\n%s 42 disburse marks batch/payment disbursed & writes audit_log (status=%s pay=%s audit=%s)',
    case when v_batch.status = 'disbursed' and v_batch.disbursed_at is not null
              and v_batch.disbursed_by = v_admin_user and v_s = 'disbursed' and v_n = 1
         then 'ok  ' else 'FAIL' end,
    v_batch.status, v_s, v_n);

  -- Idempotent replay with same transfer_reference returns batch without extra audit row
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  select * into v_batch
    from public.disburse_payout_batch(v_batch_a_reg, 'MBB-TEST097-001', 'Replay', v_admin_user);
  -- Different transfer_reference must be rejected
  begin
    perform public.disburse_payout_batch(v_batch_a_reg, 'MBB-TEST097-DIFF', 'Double pay', v_admin_user);
    v_log := v_log || E'\nFAIL 43 double disbursement with different ref accepted';
  exception when others then
    v_log := v_log || format(E'\n%s 43 double disbursement rejected: %s',
      case when sqlerrm like '%Payout batch is already disbursed%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  reset role;

  select count(*) into v_n from public.audit_log where action = 'payout_batch_disbursed' and target_id = v_batch_a_reg;
  v_log := v_log || format(E'\n%s 44 idempotent disburse replay keeps 1 audit_log row: %s',
    case when v_batch.status = 'disbursed' and v_n = 1 then 'ok  ' else 'FAIL' end, v_n);

  -- Refunded payment inside batch blocks disbursement
  update public.payments set status = 'refunded' where id = v_pay_b;
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  begin
    perform public.disburse_payout_batch(v_batch_b_reg, 'CIMB-TEST097-REFUNDED', null, v_admin_user);
    v_log := v_log || E'\nFAIL 45 disbursing batch with refunded payment allowed';
  exception when others then
    v_log := v_log || format(E'\n%s 45 refunded payment blocks disbursement: %s',
      case when sqlerrm like '%refunded or non-completed%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  reset role;

  raise exception 'TEST REPORT 097 (all changes rolled back):%', v_log;
end
$test$;
