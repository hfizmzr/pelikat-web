-- ── TRACK 2: VARIABLE COMMISSION ENGINE & POST-CLOSE PAYOUTS (097) ──
-- 1. Seed default percentage-only commission rates in platform_settings
--    (admin-only write enforced since 073).
-- 2. Add nullable commission override columns (0..100) to events,
--    race_categories, and merch_products (plus order_deadline on
--    merch_products so generate_ready_payouts compiles cleanly before
--    Track 3), guarded so only Platform Admin / service_role can modify
--    commission rates.
-- 3. Add immutable commission snapshot columns to payments and update
--    confirm_payment to resolve COALESCED rates and compute percentage-only
--    commission deducted from listed price (zero tax logic).
-- 4. Create payout_batches, payout_items (UNIQUE(payment_id)), and
--    service_role-only generate_ready_payouts() / disburse_payout_batch() RPCs.

-- ── 1. SEED COMMISSION DEFAULTS ──────────────────────────────────────
insert into public.platform_settings (key, value)
values
  ('default_registration_fee_pct', '5.00'::jsonb),
  ('default_merch_fee_pct', '5.00'::jsonb),
  ('default_photo_fee_pct', '5.00'::jsonb)
on conflict (key) do nothing;

-- ── 2. COMMISSION OVERRIDE COLUMNS & ADMIN-ONLY WRITE GUARD ──────────
alter table public.events
  add column if not exists platform_fee_pct numeric(5,2),
  add column if not exists photo_fee_pct numeric(5,2);

alter table public.events
  drop constraint if exists events_platform_fee_pct_check,
  add constraint events_platform_fee_pct_check
    check (platform_fee_pct is null or (platform_fee_pct >= 0 and platform_fee_pct <= 100)),
  drop constraint if exists events_photo_fee_pct_check,
  add constraint events_photo_fee_pct_check
    check (photo_fee_pct is null or (photo_fee_pct >= 0 and photo_fee_pct <= 100));

alter table public.race_categories
  add column if not exists platform_fee_pct numeric(5,2);

alter table public.race_categories
  drop constraint if exists race_categories_platform_fee_pct_check,
  add constraint race_categories_platform_fee_pct_check
    check (platform_fee_pct is null or (platform_fee_pct >= 0 and platform_fee_pct <= 100));

alter table public.merch_products
  add column if not exists platform_fee_pct numeric(5,2),
  add column if not exists order_deadline timestamptz;

alter table public.merch_products
  drop constraint if exists merch_products_platform_fee_pct_check,
  add constraint merch_products_platform_fee_pct_check
    check (platform_fee_pct is null or (platform_fee_pct >= 0 and platform_fee_pct <= 100));

-- Prevent organizers from writing or modifying commission rate columns via
-- their existing FOR ALL RLS policies on events/race_categories/merch_products.
create or replace function public.guard_commission_rate_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(auth.role(), '');
begin
  if v_role in ('anon', 'authenticated') and not coalesce(public.is_admin(), false) then
    if TG_OP = 'INSERT' then
      if new.platform_fee_pct is not null then
        raise exception 'Only platform admins can set commission rates';
      end if;
      if TG_TABLE_NAME = 'events' then
        if new.photo_fee_pct is not null then
          raise exception 'Only platform admins can set photo commission rates';
        end if;
      end if;
    elsif TG_OP = 'UPDATE' then
      if new.platform_fee_pct is distinct from old.platform_fee_pct then
        raise exception 'Only platform admins can modify commission rates';
      end if;
      if TG_TABLE_NAME = 'events' then
        if new.photo_fee_pct is distinct from old.photo_fee_pct then
          raise exception 'Only platform admins can modify photo commission rates';
        end if;
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_events_commission_write on public.events;
create trigger trg_guard_events_commission_write
  before insert or update on public.events
  for each row execute function public.guard_commission_rate_write();

drop trigger if exists trg_guard_categories_commission_write on public.race_categories;
create trigger trg_guard_categories_commission_write
  before insert or update on public.race_categories
  for each row execute function public.guard_commission_rate_write();

drop trigger if exists trg_guard_merch_commission_write on public.merch_products;
create trigger trg_guard_merch_commission_write
  before insert or update on public.merch_products
  for each row execute function public.guard_commission_rate_write();

-- ── 3. IMMUTABLE PAYMENT COMMISSION SNAPSHOT COLUMNS ─────────────────
alter table public.payments
  add column if not exists gross_amount numeric(10,2),
  add column if not exists fee_pct_applied numeric(5,2),
  add column if not exists platform_fee_amount numeric(10,2),
  add column if not exists net_organizer_amount numeric(10,2),
  add column if not exists settlement_status text not null default 'unsettled';

alter table public.payments
  drop constraint if exists payments_settlement_status_check,
  add constraint payments_settlement_status_check
    check (settlement_status in ('unsettled','queued','disbursed','not_applicable'));

create index if not exists payments_settlement_status_idx
  on public.payments (settlement_status, status)
  where status = 'completed';

create index if not exists payments_organizer_id_idx
  on public.payments (organizer_id);

-- Backfill organizer_id on existing registration/merch payments created
-- before organizer_id was populated on confirmation.
update public.payments p
set organizer_id = coalesce(r.organizer_id, e.organizer_id)
from public.registrations r
join public.events e on e.id = r.event_id
where p.order_type = 'registration'
  and p.registration_id = r.id
  and p.organizer_id is null;

update public.payments p
set organizer_id = mo.organizer_id
from public.merch_orders mo
where p.order_type = 'merch'
  and p.merch_order_id = mo.id
  and p.organizer_id is null;

-- Backfill historical completed payments so billing KPIs stay consistent.
update public.payments p
set gross_amount = p.amount,
    fee_pct_applied = 0.00,
    platform_fee_amount = p.amount,
    net_organizer_amount = 0.00,
    settlement_status = 'not_applicable'
where p.order_type = 'organizer_subscription'
  and p.status in ('completed', 'refunded', 'partially_refunded')
  and p.gross_amount is null;

do $$
declare
  v_reg_default numeric(5,2);
  v_merch_default numeric(5,2);
begin
  select least(greatest(coalesce((value #>> '{}')::numeric, 5.00), 0.00), 100.00)
  into v_reg_default
  from public.platform_settings
  where key = 'default_registration_fee_pct';

  select least(greatest(coalesce((value #>> '{}')::numeric, 5.00), 0.00), 100.00)
  into v_merch_default
  from public.platform_settings
  where key = 'default_merch_fee_pct';

  v_reg_default := coalesce(v_reg_default, 5.00);
  v_merch_default := coalesce(v_merch_default, 5.00);

  with ranked_reg_payments as (
    select
      p.id,
      (
        exists (
          select 1
          from public.audit_log al
          where al.action = 'payment_duplicate_detected'
            and al.metadata->>'provider_request_id' = p.provider_request_id
        )
        or (
          p.status = 'completed'
          and p.registration_id is not null
          and row_number() over (
            partition by p.registration_id, (p.status = 'completed')
            order by p.created_at asc, p.id asc
          ) > 1
        )
      ) as is_duplicate
    from public.payments p
    where p.order_type = 'registration'
      and p.status in ('completed', 'refunded', 'partially_refunded')
      and p.gross_amount is null
  )
  update public.payments p
  set gross_amount = p.amount,
      fee_pct_applied = case when not r.is_duplicate then v_reg_default else 0.00 end,
      platform_fee_amount = case when not r.is_duplicate then round(p.amount * v_reg_default / 100.0, 2) else 0.00 end,
      net_organizer_amount = case when not r.is_duplicate then p.amount - round(p.amount * v_reg_default / 100.0, 2) else 0.00 end,
      settlement_status = case when not r.is_duplicate then p.settlement_status else 'not_applicable' end
  from ranked_reg_payments r
  where p.id = r.id;

  with ranked_merch_payments as (
    select
      p.id,
      (
        exists (
          select 1
          from public.audit_log al
          where al.action = 'payment_duplicate_detected'
            and al.metadata->>'provider_request_id' = p.provider_request_id
        )
        or (
          p.status = 'completed'
          and p.merch_order_id is not null
          and row_number() over (
            partition by p.merch_order_id, (p.status = 'completed')
            order by p.created_at asc, p.id asc
          ) > 1
        )
      ) as is_duplicate
    from public.payments p
    where p.order_type = 'merch'
      and p.status in ('completed', 'refunded', 'partially_refunded')
      and p.gross_amount is null
  )
  update public.payments p
  set gross_amount = p.amount,
      fee_pct_applied = case when not r.is_duplicate then v_merch_default else 0.00 end,
      platform_fee_amount = case when not r.is_duplicate then round(p.amount * v_merch_default / 100.0, 2) else 0.00 end,
      net_organizer_amount = case when not r.is_duplicate then p.amount - round(p.amount * v_merch_default / 100.0, 2) else 0.00 end,
      settlement_status = case when not r.is_duplicate then p.settlement_status else 'not_applicable' end
  from ranked_merch_payments r
  where p.id = r.id;
end $$;

-- Enforce snapshot immutability once a payment is confirmed.
create or replace function public.guard_payment_snapshot_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.gross_amount is not null and old.status in ('completed', 'refunded', 'partially_refunded') then
    if new.gross_amount is distinct from old.gross_amount
       or new.fee_pct_applied is distinct from old.fee_pct_applied
       or new.platform_fee_amount is distinct from old.platform_fee_amount
       or new.net_organizer_amount is distinct from old.net_organizer_amount then
      raise exception 'Payment commission snapshot is immutable once confirmed';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_payment_snapshot_immutable on public.payments;
create trigger trg_guard_payment_snapshot_immutable
  before update on public.payments
  for each row execute function public.guard_payment_snapshot_immutable();

-- ── 4. CONFIRM PAYMENT RPC WITH IMMUTABLE COMMISSION SNAPSHOT ────────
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
  is '059/090 webhook confirm; since 097 atomically snapshots gross_amount, fee_pct_applied, platform_fee_amount (percentage-only, no tax), net_organizer_amount, and settlement_status';

-- ── 5. POST-CLOSE PAYOUT BATCHES & ITEMS ─────────────────────────────
create table if not exists public.payout_batches (
  id                 uuid primary key default gen_random_uuid(),
  organizer_id       uuid not null references public.organizers(id) on delete restrict,
  scope_type         text not null
    check (scope_type in ('event_registration','merch_deadline','photo_sales','combined')),
  event_id           uuid references public.events(id) on delete set null,
  period_closed_at   timestamptz not null,
  gross_total        numeric(12,2) not null check (gross_total >= 0),
  fee_total          numeric(12,2) not null check (fee_total >= 0),
  net_payout         numeric(12,2) not null check (net_payout >= 0),
  status             text not null default 'ready'
    check (status in ('ready','processing','disbursed','failed')),
  disbursed_at       timestamptz,
  disbursed_by       uuid references auth.users(id) on delete set null,
  transfer_reference text,
  notes              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table if not exists public.payout_items (
  id              uuid primary key default gen_random_uuid(),
  payout_batch_id uuid not null references public.payout_batches(id) on delete cascade,
  payment_id      uuid not null unique references public.payments(id) on delete restrict,
  gross_amount    numeric(10,2) not null,
  fee_amount      numeric(10,2) not null,
  net_amount      numeric(10,2) not null,
  created_at      timestamptz not null default now()
);

create index if not exists payout_batches_organizer_status_idx
  on public.payout_batches (organizer_id, status, created_at desc);

create index if not exists payout_items_batch_id_idx
  on public.payout_items (payout_batch_id);

alter table public.payout_batches enable row level security;
alter table public.payout_batches force row level security;
alter table public.payout_items enable row level security;
alter table public.payout_items force row level security;

drop policy if exists "admin manages payout_batches" on public.payout_batches;
create policy "admin manages payout_batches" on public.payout_batches
  for all
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "organizer reads own payout_batches" on public.payout_batches;
create policy "organizer reads own payout_batches" on public.payout_batches
  for select
  using (organizer_id = public.get_my_organizer_id());

drop policy if exists "admin manages payout_items" on public.payout_items;
create policy "admin manages payout_items" on public.payout_items
  for all
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "organizer reads own payout_items" on public.payout_items;
create policy "organizer reads own payout_items" on public.payout_items
  for select
  using (
    payout_batch_id in (
      select id from public.payout_batches where organizer_id = public.get_my_organizer_id()
    )
  );

-- ── 6. PAYOUT RPCS (ADMIN / SERVICE_ROLE ONLY) ───────────────────────
create or replace function public.generate_ready_payouts()
returns setof public.payout_batches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_group     record;
  v_batch     public.payout_batches;
begin
  perform pg_advisory_xact_lock(hashtextextended('generate_ready_payouts', 0));

  for v_group in
    with eligible_payments as (
      -- Event registrations eligible once events.reg_close < now()
      select
        p.id as payment_id,
        coalesce(p.organizer_id, e.organizer_id) as organizer_id,
        'event_registration'::text as scope_type,
        e.id as event_id,
        coalesce(e.reg_close, e.updated_at, now()) as period_closed_at,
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

      -- Merch orders eligible once all ordered items' order_deadline
      -- (fallback to event reg_close if order_deadline is null) < now()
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
          bool_and(coalesce(mp.order_deadline, e.reg_close) is not null and coalesce(mp.order_deadline, e.reg_close) < now()) as all_closed,
          max(coalesce(mp.order_deadline, e.reg_close)) as closed_at
        from public.merch_order_items oi
        join public.merch_variants mv on mv.id = oi.variant_id
        join public.merch_products mp on mp.id = mv.product_id
        left join public.events e on e.id = coalesce(mp.event_id, mo.event_id)
        where oi.order_id = mo.id
      ) dl on true
      where p.order_type = 'merch'
        and p.status = 'completed'
        and p.settlement_status = 'unsettled'
        and dl.all_closed = true
        and dl.closed_at is not null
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
      v_group.gross_total,
      v_group.fee_total,
      v_group.net_payout,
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
    where p.id = any(v_group.payment_ids);

    update public.payments
    set settlement_status = 'queued',
        updated_at = now()
    where id = any(v_group.payment_ids);

    return next v_batch;
  end loop;

  return;
end;
$$;

revoke execute on function public.generate_ready_payouts() from public, anon, authenticated;
grant execute on function public.generate_ready_payouts() to service_role;

create or replace function public.disburse_payout_batch(
  p_batch_id uuid,
  p_transfer_ref text,
  p_notes text default null,
  p_disbursed_by uuid default null
)
returns public.payout_batches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch       public.payout_batches;
  v_ref         text := nullif(trim(coalesce(p_transfer_ref, '')), '');
  v_notes       text := nullif(trim(coalesce(p_notes, '')), '');
  v_actor_email text;
  v_actor_name  text;
begin
  if v_ref is null then
    raise exception 'Transfer reference is required';
  end if;

  select * into v_batch
  from public.payout_batches
  where id = p_batch_id
  for update;

  if not found then
    raise exception 'Payout batch not found';
  end if;

  if v_batch.status = 'disbursed' then
    if v_batch.transfer_reference = v_ref then
      return v_batch;
    end if;
    raise exception 'Payout batch is already disbursed';
  end if;

  if v_batch.status not in ('ready', 'processing') then
    raise exception 'Payout batch in status % cannot be disbursed', v_batch.status;
  end if;

  if exists (
    select 1
    from public.payout_items pi
    join public.payments p on p.id = pi.payment_id
    where pi.payout_batch_id = p_batch_id
      and (p.status <> 'completed' or coalesce(p.refunded_amount, 0) > 0)
  ) then
    raise exception 'Cannot disburse batch containing refunded or non-completed payments';
  end if;

  update public.payout_batches
  set status = 'disbursed',
      disbursed_at = now(),
      disbursed_by = coalesce(p_disbursed_by, disbursed_by),
      transfer_reference = v_ref,
      notes = v_notes,
      updated_at = now()
  where id = p_batch_id
  returning * into v_batch;

  update public.payments p
  set settlement_status = 'disbursed',
      updated_at = now()
  from public.payout_items pi
  where pi.payout_batch_id = p_batch_id
    and pi.payment_id = p.id;

  if p_disbursed_by is not null then
    select email, coalesce(raw_user_meta_data->>'full_name', raw_user_meta_data->>'name', email)
    into v_actor_email, v_actor_name
    from auth.users
    where id = p_disbursed_by;
  end if;

  insert into public.audit_log (actor_id, actor_email, actor_name, action, target_id, metadata)
  values (
    p_disbursed_by,
    coalesce(v_actor_email, 'system@pelikat.com'),
    coalesce(v_actor_name, 'System'),
    'payout_batch_disbursed',
    p_batch_id,
    jsonb_build_object(
      'organizer_id', v_batch.organizer_id,
      'scope_type', v_batch.scope_type,
      'event_id', v_batch.event_id,
      'net_payout', v_batch.net_payout,
      'transfer_reference', v_batch.transfer_reference,
      'notes', v_batch.notes
    )
  );

  return v_batch;
end;
$$;

revoke execute on function public.disburse_payout_batch(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.disburse_payout_batch(uuid, text, text, uuid) to service_role;
