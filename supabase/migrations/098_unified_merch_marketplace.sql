-- ============================================================================
-- 098 — Track 3: unified merch marketplace, order deadlines, organizer delivery
--
-- Spec: docs/2026-12-13-track-3-unified-merch-marketplace-spec.md (top-level
-- docs folder). Builds on 097 (commission engine + payouts).
--
--  • merch_products: optional event tag (NULL = store-wide merch), required
--    order_deadline, fulfillment_mode (pickup / delivery / both), delivery_fee,
--    delivery_notes. Pickup needs an event: it happens at that event's REPC.
--  • Marketplace RLS: any signed-in user sees active products of active
--    organizers (no registration gate). merch_marketplace_sellers() exposes
--    just the seller names the storefront needs.
--  • merch_checkouts: one runner checkout = one HitPay payment, split into one
--    merch_orders row per (organizer, fulfilment, pickup event).
--  • merch_orders: optional event, checkout link, delivery fields and the
--    shipped / delivered states.
--  • payments: order_type 'merch_checkout' (the parent row the HitPay request
--    is anchored on). confirm_payment inserts one completed child 'merch' row
--    per organizer order (parent_payment_id), carrying that order's
--    commission snapshot, so Track 2 payouts / finance pages work unchanged.
--    Commission applies to the item subtotal only, never the delivery fee.
--  • RPCs: merch_checkout (new signature), merch_cancel_checkout (checkout or
--    legacy order), merch_confirm_checkout, merch_ship_order, and
--    fulfilment-aware merch_update_order_status, which also stops a cancelled
--    paid order from being paid out.
--  • Fixes 097's guard_commission_rate_write(), which broke organizer inserts
--    into race_categories / merch_products (photo_fee_pct only exists on events).
--  • claim_payment_slot gains p_merch_checkout_id; generate_ready_payouts
--    drops the reg_close deadline fallback and skips cancelled orders;
--    merch_collect_for_runner only hands over pickup orders.
-- ============================================================================

-- ── 1. PRODUCTS ─────────────────────────────────────────────────────────────
alter table public.merch_products
  alter column event_id drop not null,
  add column if not exists fulfillment_mode text not null default 'pickup',
  add column if not exists delivery_fee numeric(10,2) not null default 0,
  add column if not exists delivery_notes text;

alter table public.merch_products
  drop constraint if exists merch_products_fulfillment_mode_check,
  add constraint merch_products_fulfillment_mode_check
    check (fulfillment_mode in ('pickup', 'delivery', 'both')),
  drop constraint if exists merch_products_delivery_fee_check,
  add constraint merch_products_delivery_fee_check check (delivery_fee >= 0),
  drop constraint if exists merch_products_pickup_needs_event_check,
  add constraint merch_products_pickup_needs_event_check
    check (fulfillment_mode = 'delivery' or event_id is not null),
  drop constraint if exists merch_products_delivery_notes_length_check,
  add constraint merch_products_delivery_notes_length_check
    check (delivery_notes is null or char_length(delivery_notes) <= 500);

-- End of the event day in Malaysia: the cut-off merch_checkout used before 098.
create or replace function public.merch_event_day_deadline(p_event_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path to ''
as $$
  select (e.event_date + time '23:59:59') at time zone 'Asia/Kuala_Lumpur'
  from public.events e
  where e.id = p_event_id
$$;

revoke all on function public.merch_event_day_deadline(uuid) from public, anon, authenticated;

update public.merch_products p
  set order_deadline = public.merch_event_day_deadline(p.event_id)
  where p.order_deadline is null and p.event_id is not null;

-- No product without an event exists before 098; this is only a safety net.
update public.merch_products set order_deadline = now() where order_deadline is null;

-- An insert without a deadline (older seed scripts, the 062 flow test)
-- defaults to the event day cut-off; store-wide merch must set one.
create or replace function public.merch_products_default_deadline()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.order_deadline is null and new.event_id is not null then
    new.order_deadline := public.merch_event_day_deadline(new.event_id);
  end if;
  if new.order_deadline is null then
    raise exception 'Set an order deadline for this product';
  end if;
  return new;
end;
$$;

revoke all on function public.merch_products_default_deadline() from public, anon, authenticated;

drop trigger if exists trg_merch_products_default_deadline on public.merch_products;
create trigger trg_merch_products_default_deadline
  before insert or update of order_deadline, event_id on public.merch_products
  for each row execute function public.merch_products_default_deadline();

alter table public.merch_products alter column order_deadline set not null;

create index if not exists merch_products_marketplace_idx
  on public.merch_products (order_deadline) where is_active;

-- 097 fix: guard_commission_rate_write() read new.photo_fee_pct on every
-- guarded table, but only events has that column. PL/pgSQL does not
-- short-circuit "TG_TABLE_NAME = 'events' and new.photo_fee_pct ...", so an
-- organizer insert into race_categories or merch_products failed with
-- 'record "new" has no field "photo_fee_pct"'. Only touch photo_fee_pct
-- inside an events-only branch.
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

-- ── 2. MARKETPLACE VISIBILITY ───────────────────────────────────────────────
-- Runners cannot read organizers/events rows directly, so the product policy
-- asks a definer helper whether the seller is open for business.
create or replace function public.merch_seller_is_open(p_organizer_id uuid, p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1 from public.organizers o
    where o.id = p_organizer_id and coalesce(o.is_active, false)
  )
  and (
    p_event_id is null
    or exists (
      select 1 from public.events e
      where e.id = p_event_id and e.status = 'published'
    )
  )
$$;

revoke all on function public.merch_seller_is_open(uuid, uuid) from public, anon;
grant execute on function public.merch_seller_is_open(uuid, uuid) to authenticated;

-- Expired products stay readable (cart lines and order history still resolve);
-- the storefront filters them out by order_deadline.
drop policy if exists "runner sees active products" on public.merch_products;
drop policy if exists "signed-in users see marketplace products" on public.merch_products;
create policy "signed-in users see marketplace products" on public.merch_products
  for select
  to authenticated
  using (is_active and public.merch_seller_is_open(organizer_id, event_id));

drop policy if exists "organizer manages own products" on public.merch_products;
create policy "organizer manages own products" on public.merch_products
  for all
  using (organizer_id = public.get_my_organizer_id())
  with check (
    organizer_id = public.get_my_organizer_id()
    and (
      event_id is null
      or event_id in (select id from public.events where organizer_id = public.get_my_organizer_id())
    )
  );

-- Seller names (and event names) for the storefront filters and badges.
create or replace function public.merch_marketplace_sellers()
returns table (organizer_id uuid, organizer_name text)
language sql
stable
security definer
set search_path to ''
as $$
  select distinct o.id, o.name
  from public.organizers o
  join public.merch_products p on p.organizer_id = o.id
  where coalesce(o.is_active, false)
    and p.is_active
  order by o.name
$$;

revoke all on function public.merch_marketplace_sellers() from public, anon;
grant execute on function public.merch_marketplace_sellers() to authenticated;

-- ── 3. CHECKOUTS ────────────────────────────────────────────────────────────
create sequence if not exists public.merch_checkout_number_seq;

create or replace function public.next_padded_code(p_prefix text, p_seq regclass)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_n text := nextval(p_seq)::text;
begin
  return p_prefix || lpad(v_n, greatest(6, length(v_n)), '0');
end;
$$;

create table if not exists public.merch_checkouts (
  id              uuid primary key default gen_random_uuid(),
  checkout_number text not null unique
    default public.next_padded_code('PC-', 'public.merch_checkout_number_seq'::regclass),
  runner_id       uuid not null references public.runner_profiles(id),
  total_amount    numeric(12,2) not null default 0 check (total_amount >= 0),
  status          text not null default 'pending'
    check (status in ('pending', 'paid', 'cancelled')),
  payment_method  text check (payment_method is null or payment_method in ('fpx', 'card')),
  payment_ref     text,
  expires_at      timestamptz,
  paid_at         timestamptz,
  cancelled_at    timestamptz,
  cancel_reason   text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create unique index if not exists merch_checkouts_payment_ref_key
  on public.merch_checkouts (payment_ref) where payment_ref is not null;
create index if not exists merch_checkouts_runner_idx
  on public.merch_checkouts (runner_id, created_at desc);
create index if not exists merch_checkouts_pending_expiry_idx
  on public.merch_checkouts (expires_at) where status = 'pending';

alter table public.merch_checkouts enable row level security;

-- Written by the RPCs below only.
drop policy if exists "runner reads own checkouts" on public.merch_checkouts;
create policy "runner reads own checkouts" on public.merch_checkouts
  for select
  using (runner_id = public.my_runner_id());

drop policy if exists "admin reads checkouts" on public.merch_checkouts;
create policy "admin reads checkouts" on public.merch_checkouts
  for select
  using (public.is_admin());

-- ── 4. ORDERS ───────────────────────────────────────────────────────────────
alter table public.merch_orders
  alter column event_id drop not null,
  add column if not exists checkout_id uuid references public.merch_checkouts(id),
  add column if not exists fulfillment_method text not null default 'pickup',
  add column if not exists shipping_address jsonb,
  add column if not exists delivery_fee numeric(10,2) not null default 0,
  add column if not exists courier_name text,
  add column if not exists tracking_number text,
  add column if not exists shipped_at timestamptz,
  add column if not exists delivered_at timestamptz;

alter table public.merch_orders drop constraint if exists merch_orders_status_check;
alter table public.merch_orders
  add constraint merch_orders_status_check
    check (status in ('pending', 'confirmed', 'ready', 'collected', 'shipped', 'delivered', 'cancelled')),
  drop constraint if exists merch_orders_fulfillment_method_check,
  add constraint merch_orders_fulfillment_method_check
    check (fulfillment_method in ('pickup', 'delivery')),
  drop constraint if exists merch_orders_delivery_fee_check,
  add constraint merch_orders_delivery_fee_check check (delivery_fee >= 0),
  drop constraint if exists merch_orders_pickup_needs_event_check,
  add constraint merch_orders_pickup_needs_event_check
    check (fulfillment_method <> 'pickup' or event_id is not null),
  drop constraint if exists merch_orders_delivery_needs_address_check,
  add constraint merch_orders_delivery_needs_address_check
    check (fulfillment_method <> 'delivery' or shipping_address is not null);

create index if not exists merch_orders_checkout_id_idx on public.merch_orders (checkout_id);

-- ── 5. PAYMENTS: parent checkout row + child settlement rows ────────────────
alter table public.payments drop constraint if exists payments_order_type_check;
alter table public.payments
  add constraint payments_order_type_check
    check (order_type in ('registration', 'merch', 'merch_checkout', 'organizer_subscription'));

alter table public.payments
  add column if not exists merch_checkout_id uuid references public.merch_checkouts(id) on delete set null,
  add column if not exists parent_payment_id uuid references public.payments(id) on delete restrict;

create index if not exists payments_merch_checkout_id_idx on public.payments (merch_checkout_id);
create index if not exists payments_parent_payment_id_idx on public.payments (parent_payment_id);
create index if not exists payments_merch_order_id_idx on public.payments (merch_order_id);

-- One settlement row per organizer order, ever.
create unique index if not exists payments_child_merch_order_key
  on public.payments (merch_order_id) where parent_payment_id is not null;

-- ── 6. HELPERS ──────────────────────────────────────────────────────────────
-- Validate and normalise a Malaysian delivery address.
-- Shape: {recipient_name, phone, line1, line2?, postcode, city, state, country}
create or replace function public.merch_normalize_shipping_address(p_address jsonb)
returns jsonb
language plpgsql
immutable
set search_path to ''
as $$
declare
  v_name text;
  v_phone text;
  v_line1 text;
  v_line2 text;
  v_postcode text;
  v_city text;
  v_state text;
begin
  if p_address is null or jsonb_typeof(p_address) <> 'object' then
    raise exception 'Add a delivery address';
  end if;

  v_name     := nullif(btrim(p_address ->> 'recipient_name'), '');
  v_phone    := nullif(regexp_replace(coalesce(p_address ->> 'phone', ''), '[\s-]', '', 'g'), '');
  v_line1    := nullif(btrim(p_address ->> 'line1'), '');
  v_line2    := nullif(btrim(p_address ->> 'line2'), '');
  v_postcode := nullif(btrim(p_address ->> 'postcode'), '');
  v_city     := nullif(btrim(p_address ->> 'city'), '');
  v_state    := nullif(btrim(p_address ->> 'state'), '');

  if v_name is null or char_length(v_name) > 100 then
    raise exception 'Enter the recipient name (up to 100 characters)';
  end if;
  if v_phone is null or v_phone !~ '^\+?[0-9]{9,15}$' then
    raise exception 'Enter a valid phone number for the courier';
  end if;
  if v_line1 is null or char_length(v_line1) > 200 or char_length(coalesce(v_line2, '')) > 200 then
    raise exception 'Enter the street address (up to 200 characters per line)';
  end if;
  if v_postcode is null or v_postcode !~ '^[0-9]{5}$' then
    raise exception 'Enter a 5-digit postcode';
  end if;
  if v_city is null or char_length(v_city) > 100 then
    raise exception 'Enter the city';
  end if;
  if v_state is null or char_length(v_state) > 100 then
    raise exception 'Choose the state';
  end if;
  if coalesce(upper(nullif(btrim(p_address ->> 'country'), '')), 'MY') <> 'MY' then
    raise exception 'Delivery is available within Malaysia only';
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'recipient_name', v_name,
    'phone', v_phone,
    'line1', v_line1,
    'line2', v_line2,
    'postcode', v_postcode,
    'city', v_city,
    'state', v_state,
    'country', 'MY'
  ));
end;
$$;

revoke all on function public.merch_normalize_shipping_address(jsonb) from public, anon;
grant execute on function public.merch_normalize_shipping_address(jsonb) to authenticated;

-- Cancel unpaid orders and checkouts whose reservation ran out; restock.
-- Run every minute by pg_cron (062) and at the start of every checkout.
create or replace function public.merch_release_expired_orders()
returns int
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_ids uuid[];
begin
  update public.merch_checkouts
  set status        = 'cancelled',
      cancelled_at  = now(),
      cancel_reason = 'expired',
      expires_at    = null,
      updated_at    = now()
  where status = 'pending'
    and expires_at is not null
    and expires_at < now();

  select coalesce(array_agg(id), '{}') into v_ids
  from (
    select id
    from public.merch_orders
    where status = 'pending'
      and expires_at is not null
      and expires_at < now()
    for update skip locked
  ) o;

  if cardinality(v_ids) = 0 then
    return 0;
  end if;

  update public.merch_orders
  set status        = 'cancelled',
      cancelled_at  = now(),
      cancel_reason = 'expired',
      expires_at    = null,
      updated_at    = now()
  where id = any(v_ids);

  perform public.merch_restock_orders(v_ids);

  return cardinality(v_ids);
end;
$$;

revoke all on function public.merch_release_expired_orders() from public, anon, authenticated;

-- ── 7. CHECKOUT (runner) ────────────────────────────────────────────────────
drop function if exists public.merch_checkout(uuid, jsonb, text);

-- p_items: [{ "variant_id": uuid, "quantity": int, "fulfillment": "pickup"|"delivery" }]
-- fulfillment may be omitted for products that offer only one option.
-- Prices everything from the database, reserves stock for 15 minutes and
-- splits the cart into one pending order per (organizer, fulfilment, pickup
-- event) under a single pending checkout. Any earlier pending checkout of the
-- runner is cancelled first, so a runner holds at most one at a time.
create or replace function public.merch_checkout(
  p_items jsonb,
  p_payment_method text,
  p_shipping_address jsonb default null
)
returns table (
  checkout_id uuid,
  checkout_number text,
  total_amount numeric,
  expires_at timestamptz,
  order_count int
)
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_runner_id uuid := public.my_runner_id();
  v_variant_ids uuid[];
  v_quantities int[];
  v_requested text[];
  v_fulfillments text[];
  v_previous uuid[];
  v_previous_orders uuid[];
  v_previous_reserved uuid[];
  v_found int;
  v_row record;
  v_group record;
  v_address jsonb;
  v_checkout_id uuid;
  v_checkout_number text;
  v_order_id uuid;
  v_total numeric(12,2) := 0;
  v_orders int := 0;
  v_expires_at timestamptz := now() + interval '15 minutes';
begin
  if v_runner_id is null then
    raise exception 'Only runners can buy merch';
  end if;

  if p_payment_method is null or p_payment_method not in ('fpx', 'card') then
    raise exception 'Choose FPX or card as the payment method';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Your cart is empty';
  end if;

  -- Cart lines, merged per variant. One variant cannot be both picked up and
  -- delivered in the same checkout.
  begin
    select array_agg(c.variant_id order by c.variant_id),
           array_agg(c.quantity order by c.variant_id),
           array_agg(c.fulfillment order by c.variant_id)
    into v_variant_ids, v_quantities, v_requested
    from (
      select (item ->> 'variant_id')::uuid as variant_id,
             sum((item ->> 'quantity')::int)::int as quantity,
             min(nullif(item ->> 'fulfillment', '')) as fulfillment
      from jsonb_array_elements(p_items) item
      group by 1
    ) c;
  exception
    when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'Your cart has an invalid item';
  end;

  if coalesce(cardinality(v_variant_ids), 0) = 0 then
    raise exception 'Your cart is empty';
  end if;

  if array_position(v_variant_ids, null) is not null then
    raise exception 'Your cart has an invalid item';
  end if;

  if cardinality(v_variant_ids) > 20 then
    raise exception 'Too many different items in one order (max 20)';
  end if;

  if exists (
    select 1 from unnest(v_quantities) q
    where q is null or q < 1 or q > 10
  ) then
    raise exception 'Quantity per item must be between 1 and 10';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) item
    group by (item ->> 'variant_id')::uuid
    having count(distinct nullif(item ->> 'fulfillment', '')) > 1
  ) then
    raise exception 'Choose either pickup or delivery for each item';
  end if;

  if exists (
    select 1 from unnest(v_requested) f
    where f is not null and f not in ('pickup', 'delivery')
  ) then
    raise exception 'Your cart has an invalid item';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('merch_checkout:' || v_runner_id::text, 98));
  perform public.merch_release_expired_orders();

  -- Drop the runner's earlier unpaid checkouts and return their stock.
  select coalesce(array_agg(mc.id), '{}') into v_previous
  from (
    select c.id
    from public.merch_checkouts c
    where c.runner_id = v_runner_id
      and c.status = 'pending'
    for update
  ) mc;

  if cardinality(v_previous) > 0 then
    select coalesce(array_agg(o.id), '{}'),
           coalesce(array_agg(o.id) filter (where o.reserved), '{}')
    into v_previous_orders, v_previous_reserved
    from (
      select mo.id, mo.expires_at is not null as reserved
      from public.merch_orders mo
      where mo.checkout_id = any(v_previous)
        and mo.status = 'pending'
      for update
    ) o;

    update public.merch_checkouts c
    set status        = 'cancelled',
        cancelled_at  = now(),
        cancel_reason = 'replaced',
        expires_at    = null,
        updated_at    = now()
    where c.id = any(v_previous);

    if cardinality(v_previous_orders) > 0 then
      update public.merch_orders mo
      set status        = 'cancelled',
          cancelled_at  = now(),
          cancel_reason = 'replaced',
          expires_at    = null,
          updated_at    = now()
      where mo.id = any(v_previous_orders);
    end if;

    if cardinality(v_previous_reserved) > 0 then
      perform public.merch_restock_orders(v_previous_reserved);
    end if;
  end if;

  -- Also release any pending legacy (non-checkout) reservations for events in this cart
  select coalesce(array_agg(o.id), '{}'),
         coalesce(array_agg(o.id) filter (where o.reserved), '{}')
  into v_previous_orders, v_previous_reserved
  from (
    select mo.id, mo.expires_at is not null as reserved
    from public.merch_orders mo
    where mo.runner_id = v_runner_id
      and mo.checkout_id is null
      and mo.status = 'pending'
      and mo.event_id in (
        select distinct p.event_id
        from public.merch_variants v
        join public.merch_products p on p.id = v.product_id
        where v.id = any(v_variant_ids)
          and p.event_id is not null
      )
    for update
  ) o;

  if cardinality(v_previous_orders) > 0 then
    update public.merch_orders mo
    set status        = 'cancelled',
        cancelled_at  = now(),
        cancel_reason = 'replaced',
        expires_at    = null,
        updated_at    = now()
    where mo.id = any(v_previous_orders);

    if cardinality(v_previous_reserved) > 0 then
      perform public.merch_restock_orders(v_previous_reserved);
    end if;
  end if;

  -- Lock the variants and share-lock their products so prices/delivery_fee cannot shift mid-checkout
  perform 1
  from public.merch_variants v
  where v.id = any(v_variant_ids)
  order by v.id
  for update;

  perform 1
  from public.merch_products p
  where p.id in (
    select v.product_id from public.merch_variants v where v.id = any(v_variant_ids)
  )
  order by p.id
  for share;

  select count(*) into v_found
  from public.merch_variants v
  join public.merch_products p on p.id = v.product_id
  where v.id = any(v_variant_ids)
    and p.is_active
    and public.merch_seller_is_open(p.organizer_id, p.event_id);

  if v_found <> cardinality(v_variant_ids) then
    raise exception 'Some items in your cart are no longer available';
  end if;

  -- Order deadline (server-side, NFR10)
  select p.name, p.order_deadline into v_row
  from public.merch_variants v
  join public.merch_products p on p.id = v.product_id
  where v.id = any(v_variant_ids)
    and p.order_deadline <= now()
  order by p.order_deadline
  limit 1;

  if found then
    raise exception 'Orders for % closed on %', v_row.name,
      to_char(v_row.order_deadline at time zone 'Asia/Kuala_Lumpur', 'FMDD Mon YYYY, FMHH12:MI AM');
  end if;

  -- Resolve each line's fulfilment against the product's mode
  select array_agg(
           case
             when c.fulfillment is not null then c.fulfillment
             when p.fulfillment_mode in ('pickup', 'delivery') then p.fulfillment_mode
           end
           order by c.variant_id
         )
  into v_fulfillments
  from unnest(v_variant_ids, v_quantities, v_requested) as c(variant_id, quantity, fulfillment)
  join public.merch_variants v on v.id = c.variant_id
  join public.merch_products p on p.id = v.product_id;

  select p.name, p.fulfillment_mode, c.fulfillment into v_row
  from unnest(v_variant_ids, v_fulfillments) as c(variant_id, fulfillment)
  join public.merch_variants v on v.id = c.variant_id
  join public.merch_products p on p.id = v.product_id
  where c.fulfillment is null
     or (p.fulfillment_mode <> 'both' and p.fulfillment_mode <> c.fulfillment)
  limit 1;

  if found then
    if v_row.fulfillment is null then
      raise exception 'Choose pickup or delivery for %', v_row.name;
    end if;
    raise exception '% is available for % only', v_row.name, v_row.fulfillment_mode;
  end if;

  if 'delivery' = any(v_fulfillments) then
    v_address := public.merch_normalize_shipping_address(p_shipping_address);
  end if;

  select p.name,
         coalesce(nullif(concat_ws(' / ', v.size, v.color), ''), 'One size') as label,
         v.stock
  into v_row
  from unnest(v_variant_ids, v_quantities) as c(variant_id, quantity)
  join public.merch_variants v on v.id = c.variant_id
  join public.merch_products p on p.id = v.product_id
  where v.stock < c.quantity
  limit 1;

  if found then
    if v_row.stock = 0 then
      raise exception '% (%) is sold out', v_row.name, v_row.label;
    end if;
    raise exception 'Only % left of % (%)', v_row.stock, v_row.name, v_row.label;
  end if;

  update public.merch_variants v
  set stock = v.stock - c.quantity
  from unnest(v_variant_ids, v_quantities) as c(variant_id, quantity)
  where v.id = c.variant_id;

  insert into public.merch_checkouts as mc (runner_id, status, payment_method, expires_at)
  values (v_runner_id, 'pending', p_payment_method, v_expires_at)
  returning mc.id, mc.checkout_number into v_checkout_id, v_checkout_number;

  -- One order per organizer + fulfilment (+ event, for pickup at its REPC).
  -- Delivery: one flat fee per order, the highest fee among its items.
  for v_group in
    select p.organizer_id,
           c.fulfillment,
           case when c.fulfillment = 'pickup' then p.event_id end as pickup_event_id,
           case when count(distinct p.event_id) = 1 and bool_and(p.event_id is not null)
                then (array_agg(p.event_id))[1] end as shared_event_id,
           array_agg(c.variant_id order by c.variant_id) as variant_ids,
           array_agg(c.quantity order by c.variant_id) as quantities,
           sum(c.quantity * p.price)::numeric(12,2) as subtotal,
           case when c.fulfillment = 'delivery' then max(p.delivery_fee) else 0 end::numeric(10,2) as delivery_fee
    from unnest(v_variant_ids, v_quantities, v_fulfillments) as c(variant_id, quantity, fulfillment)
    join public.merch_variants v on v.id = c.variant_id
    join public.merch_products p on p.id = v.product_id
    group by p.organizer_id, c.fulfillment, case when c.fulfillment = 'pickup' then p.event_id end
    order by p.organizer_id, c.fulfillment, 3
  loop
    insert into public.merch_orders as mo (
      runner_id, organizer_id, event_id, checkout_id, total_amount, status, expires_at,
      payment_method, fulfillment_method, shipping_address, delivery_fee
    )
    values (
      v_runner_id, v_group.organizer_id,
      coalesce(v_group.pickup_event_id, v_group.shared_event_id),
      v_checkout_id, v_group.subtotal + v_group.delivery_fee, 'pending', v_expires_at,
      p_payment_method, v_group.fulfillment,
      case when v_group.fulfillment = 'delivery' then v_address end,
      v_group.delivery_fee
    )
    returning mo.id into v_order_id;

    insert into public.merch_order_items (
      order_id, variant_id, quantity, unit_price, product_name, variant_label
    )
    select v_order_id, v.id, c.quantity, p.price, p.name,
           coalesce(nullif(concat_ws(' / ', v.size, v.color), ''), 'One size')
    from unnest(v_group.variant_ids, v_group.quantities) as c(variant_id, quantity)
    join public.merch_variants v on v.id = c.variant_id
    join public.merch_products p on p.id = v.product_id;

    v_total := v_total + v_group.subtotal + v_group.delivery_fee;
    v_orders := v_orders + 1;
  end loop;

  update public.merch_checkouts c
  set total_amount = v_total
  where c.id = v_checkout_id;

  insert into public.audit_log (actor_id, actor_email, action, target_id, metadata)
  select auth.uid(), u.email, 'merch.checkout', v_checkout_id,
         jsonb_build_object('checkout_number', v_checkout_number, 'orders', v_orders,
                            'total', v_total, 'payment_method', p_payment_method)
  from (select 1) s
  left join auth.users u on u.id = auth.uid();

  return query select v_checkout_id, v_checkout_number, v_total, v_expires_at, v_orders;
end;
$$;

revoke all on function public.merch_checkout(jsonb, text, jsonb) from public, anon;
grant execute on function public.merch_checkout(jsonb, text, jsonb) to authenticated;

-- ── 8. CANCEL CHECKOUT (runner) ─────────────────────────────────────────────
-- Accepts a checkout id, or the id of a pending order created before 098
-- (no checkout). Orders that belong to a checkout are only ever cancelled
-- together, because the HitPay amount covers all of them.
drop function if exists public.merch_cancel_checkout(uuid);

create or replace function public.merch_cancel_checkout(p_checkout_id uuid)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_runner_id uuid := public.my_runner_id();
  v_order_ids uuid[];
  v_reserved uuid[];
begin
  perform 1
  from public.merch_checkouts c
  where c.id = p_checkout_id
    and c.runner_id = v_runner_id
    and c.status = 'pending'
  for update;

  if found then
    select coalesce(array_agg(o.id), '{}'),
           coalesce(array_agg(o.id) filter (where o.expires_at is not null), '{}')
    into v_order_ids, v_reserved
    from (
      select mo.id, mo.expires_at
      from public.merch_orders mo
      where mo.checkout_id = p_checkout_id
        and mo.status = 'pending'
      for update
    ) o;

    update public.merch_checkouts
    set status        = 'cancelled',
        cancelled_at  = now(),
        cancel_reason = 'cancelled_by_runner',
        expires_at    = null,
        updated_at    = now()
    where id = p_checkout_id;
  else
    -- Legacy single order (pre-098)
    select coalesce(array_agg(o.id), '{}'),
           coalesce(array_agg(o.id) filter (where o.expires_at is not null), '{}')
    into v_order_ids, v_reserved
    from (
      select mo.id, mo.expires_at
      from public.merch_orders mo
      where mo.id = p_checkout_id
        and mo.runner_id = v_runner_id
        and mo.checkout_id is null
        and mo.status = 'pending'
      for update
    ) o;

    if cardinality(v_order_ids) = 0 then
      return false;
    end if;
  end if;

  if cardinality(v_order_ids) > 0 then
    update public.merch_orders
    set status        = 'cancelled',
        cancelled_at  = now(),
        cancel_reason = 'cancelled_by_runner',
        expires_at    = null,
        updated_at    = now()
    where id = any(v_order_ids);
  end if;

  if cardinality(v_reserved) > 0 then
    perform public.merch_restock_orders(v_reserved);
  end if;

  return true;
end;
$$;

revoke all on function public.merch_cancel_checkout(uuid) from public, anon;
grant execute on function public.merch_cancel_checkout(uuid) to authenticated;

-- ── 9. CONFIRM CHECKOUT (payment gateway, service role only) ────────────────
-- pending → paid, and every pending order in it → confirmed. Accepted even
-- after expires_at while still pending (its stock is still held). A cancelled
-- checkout is rejected; the payment must be refunded. Calling it again with
-- the same reference is a no-op.
create or replace function public.merch_confirm_checkout(
  p_checkout_id uuid,
  p_payment_ref text,
  p_payment_method text
)
returns table (checkout_number text, status text)
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_checkout record;
begin
  if p_payment_ref is null or btrim(p_payment_ref) = '' then
    raise exception 'Payment reference is required';
  end if;

  select c.id, c.checkout_number, c.status, c.payment_ref
  into v_checkout
  from public.merch_checkouts c
  where c.id = p_checkout_id
  for update;

  if not found then
    raise exception 'Checkout not found';
  end if;

  if v_checkout.status <> 'pending' then
    if v_checkout.payment_ref = p_payment_ref then
      return query select v_checkout.checkout_number, v_checkout.status;
      return;
    end if;
    raise exception 'Checkout % is %, payment not applied', v_checkout.checkout_number, v_checkout.status;
  end if;

  update public.merch_checkouts c
  set status         = 'paid',
      payment_ref    = p_payment_ref,
      payment_method = coalesce(p_payment_method, c.payment_method),
      paid_at        = now(),
      expires_at     = null,
      updated_at     = now()
  where c.id = p_checkout_id;

  update public.merch_orders mo
  set status         = 'confirmed',
      payment_method = coalesce(p_payment_method, mo.payment_method),
      paid_at        = now(),
      expires_at     = null,
      updated_at     = now()
  where mo.checkout_id = p_checkout_id
    and mo.status = 'pending';

  insert into public.audit_log (action, target_id, metadata)
  values ('merch.checkout_paid', p_checkout_id,
          jsonb_build_object('checkout_number', v_checkout.checkout_number,
                             'payment_ref', p_payment_ref,
                             'payment_method', p_payment_method));

  return query select v_checkout.checkout_number, 'paid'::text;
end;
$$;

revoke all on function public.merch_confirm_checkout(uuid, text, text) from public, anon, authenticated;
grant execute on function public.merch_confirm_checkout(uuid, text, text) to service_role;

-- ── 10. CONFIRM PAYMENT (097 + merch_checkout parent/child split) ───────────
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
  v_checkout_status   text;
  v_order             record;
  v_children          int := 0;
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

  elsif v_payment.order_type = 'merch_checkout' then
    -- 098: the parent row is only the HitPay anchor. Each organizer order
    -- gets a completed child 'merch' row carrying its own commission
    -- snapshot; Track 2 payouts and finance pages read those children.
    -- Commission is on the item subtotal only, never the delivery fee.
    if v_payment.merch_checkout_id is null then
      raise exception 'Payment % has no linked merch checkout', v_payment.id;
    end if;

    select c.status into v_checkout_status
    from public.merch_checkouts c
    where c.id = v_payment.merch_checkout_id
    for update;

    if not found then
      raise exception 'Linked merch checkout not found';
    end if;

    v_fee_amount := 0.00;
    v_net_amount := 0.00;

    if v_checkout_status = 'cancelled' then
      -- Paid after the reservation lapsed: nothing to fulfil or settle. The
      -- charge must be refunded by an admin.
      insert into public.audit_log (actor_id, action, target_id, metadata)
      values (
        v_actor,
        'merch_checkout_paid_after_cancel',
        v_payment.merch_checkout_id,
        jsonb_build_object(
          'provider_request_id', v_payment.provider_request_id,
          'amount', v_payment.amount,
          'currency', v_payment.currency
        )
      );
    else
      for v_order in
        select
          mo.id,
          mo.organizer_id,
          mo.total_amount,
          mo.delivery_fee,
          coalesce(sum(oi.quantity * oi.unit_price), 0)::numeric(12,2) as items_subtotal,
          round(coalesce(sum(
            oi.quantity * oi.unit_price
            * least(greatest(coalesce(mp.platform_fee_pct, v_default_merch_pct, 0.00), 0.00), 100.00)
            / 100.0
          ), 0), 2)::numeric(10,2) as fee_amount
        from public.merch_orders mo
        left join public.merch_order_items oi on oi.order_id = mo.id
        left join public.merch_variants mv on mv.id = oi.variant_id
        left join public.merch_products mp on mp.id = mv.product_id
        where mo.checkout_id = v_payment.merch_checkout_id
          and mo.status <> 'cancelled'
        group by mo.id
        order by mo.created_at, mo.id
      loop
        insert into public.payments (
          order_type, merch_order_id, merch_checkout_id, parent_payment_id,
          organizer_id, runner_id, provider, provider_request_id, provider_payment_id,
          amount, currency, status, payment_rail,
          gross_amount, fee_pct_applied, platform_fee_amount, net_organizer_amount,
          settlement_status
        ) values (
          'merch', v_order.id, v_payment.merch_checkout_id, v_payment.id,
          v_order.organizer_id, v_payment.runner_id, 'split',
          v_payment.provider_request_id || ':' || v_order.id::text,
          coalesce(p_provider_payment_id, v_payment.provider_payment_id),
          v_order.total_amount, v_payment.currency, 'completed',
          coalesce(p_rail, v_payment.payment_rail),
          v_order.total_amount,
          case when v_order.items_subtotal > 0
               then round(v_order.fee_amount * 100.0 / v_order.items_subtotal, 2)
               else 0.00 end,
          v_order.fee_amount,
          v_order.total_amount - v_order.fee_amount,
          'unsettled'
        )
        on conflict (merch_order_id) where parent_payment_id is not null do nothing;

        v_fee_amount := v_fee_amount + v_order.fee_amount;
        v_net_amount := v_net_amount + (v_order.total_amount - v_order.fee_amount);
        v_children := v_children + 1;
      end loop;

      insert into public.audit_log (actor_id, action, target_id, metadata)
      values (
        v_actor,
        'merch_checkout_payment_confirmed',
        v_payment.merch_checkout_id,
        jsonb_build_object(
          'provider_request_id', v_payment.provider_request_id,
          'orders', v_children,
          'platform_fee_amount', v_fee_amount,
          'net_organizer_amount', v_net_amount
        )
      );
    end if;

    v_fee_pct := case when v_gross_amount > 0
                      then least(round(v_fee_amount * 100.0 / v_gross_amount, 2), 100.00)
                      else 0.00 end;
    v_settlement_status := 'not_applicable';
    v_organizer_id := null;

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
  is '059/090 webhook confirm; since 097 atomically snapshots gross_amount, fee_pct_applied, platform_fee_amount (percentage-only, no tax), net_organizer_amount, and settlement_status; since 098 a merch_checkout parent inserts one completed child merch row per organizer order (commission on items only, delivery fee passed through)';

-- ── 11. ORGANIZER ORDER STATUS ──────────────────────────────────────────────
-- Transitions depend on how the order is fulfilled:
--   pickup:   confirmed → ready → collected   (ready → confirmed, collected → ready undo)
--   delivery: shipped → delivered             (shipped → confirmed undo; shipping
--             is recorded by merch_ship_order)
--   cancel:   pending (legacy, no checkout) | confirmed | ready (pickup)
-- A pending order that belongs to a checkout cannot be cancelled on its own:
-- the runner's single payment covers every order in the checkout.
-- Cancelling a paid order also takes its payment row out of settlement
-- (not_applicable); if that row is already queued for or paid in a payout
-- batch the whole call is rejected. Orders not in a valid source state are
-- skipped. Returns the number updated.
create or replace function public.merch_update_order_status(
  p_order_ids uuid[],
  p_status text
)
returns int
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_organizer_id uuid := public.get_my_organizer_id();
  v_updated uuid[];
  v_restock uuid[];
  v_paid uuid[];
begin
  if v_organizer_id is null then
    raise exception 'Only organizers can update merch orders';
  end if;

  if p_status is null or p_status not in ('ready', 'collected', 'confirmed', 'delivered', 'cancelled') then
    raise exception 'Unsupported status: %', p_status;
  end if;

  -- Lock the target orders so concurrent updates cannot double-restock
  select coalesce(array_agg(o.id), '{}'),
         coalesce(array_agg(o.id) filter (
           where o.status in ('confirmed', 'ready')
              or (o.status = 'pending' and o.expires_at is not null)
         ), '{}'),
         coalesce(array_agg(o.id) filter (where o.status in ('confirmed', 'ready')), '{}')
  into v_updated, v_restock, v_paid
  from (
    select mo.id, mo.status, mo.expires_at
    from public.merch_orders mo
    where mo.id = any(p_order_ids)
      and mo.organizer_id = v_organizer_id
      and case p_status
            when 'ready' then mo.fulfillment_method = 'pickup' and mo.status in ('confirmed', 'collected')
            when 'collected' then mo.fulfillment_method = 'pickup' and mo.status = 'ready'
            when 'confirmed' then (mo.fulfillment_method = 'pickup' and mo.status = 'ready')
                               or (mo.fulfillment_method = 'delivery' and mo.status = 'shipped')
            when 'delivered' then mo.fulfillment_method = 'delivery' and mo.status = 'shipped'
            when 'cancelled' then (mo.status = 'pending' and mo.checkout_id is null)
                               or mo.status = 'confirmed'
                               or (mo.fulfillment_method = 'pickup' and mo.status = 'ready')
            else false
          end
    for update
  ) o;

  if cardinality(v_updated) = 0 then
    return 0;
  end if;

  if p_status = 'cancelled' and cardinality(v_paid) > 0 then
    perform 1
    from public.payments p
    where p.merch_order_id = any(v_paid)
      and p.order_type = 'merch'
    order by p.id
    for update;

    if exists (
      select 1
      from public.payments p
      where p.merch_order_id = any(v_paid)
        and p.order_type = 'merch'
        and p.settlement_status in ('queued', 'disbursed')
    ) then
      raise exception 'This order is already in a payout batch. Contact Pelikat admin to cancel it.';
    end if;

    update public.payments p
    set settlement_status = 'not_applicable',
        updated_at = now()
    where p.merch_order_id = any(v_paid)
      and p.order_type = 'merch'
      and p.settlement_status = 'unsettled';
  end if;

  -- In SET expressions "status" is the row's previous status
  update public.merch_orders
  set status          = p_status,
      ready_at        = case
                          when p_status = 'ready' and status = 'confirmed' then now()
                          when p_status = 'confirmed' then null
                          else ready_at
                        end,
      collected_at    = case
                          when p_status = 'collected' then now()
                          when p_status = 'ready' then null
                          else collected_at
                        end,
      courier_name    = case when p_status = 'confirmed' and status = 'shipped' then null else courier_name end,
      tracking_number = case when p_status = 'confirmed' and status = 'shipped' then null else tracking_number end,
      shipped_at      = case when p_status = 'confirmed' and status = 'shipped' then null else shipped_at end,
      delivered_at    = case when p_status = 'delivered' then now() else delivered_at end,
      cancelled_at    = case when p_status = 'cancelled' then now() else cancelled_at end,
      cancel_reason   = case when p_status = 'cancelled' then 'cancelled_by_organizer' else cancel_reason end,
      expires_at      = case when p_status = 'cancelled' then null else expires_at end,
      updated_at      = now()
  where id = any(v_updated);

  if p_status = 'cancelled' and cardinality(v_restock) > 0 then
    perform public.merch_restock_orders(v_restock);
  end if;

  insert into public.audit_log (actor_id, actor_email, action, metadata)
  select auth.uid(), u.email, 'merch.order_status',
         jsonb_build_object('status', p_status, 'order_ids', to_jsonb(v_updated))
  from (select 1) s
  left join auth.users u on u.id = auth.uid();

  return cardinality(v_updated);
end;
$$;

revoke all on function public.merch_update_order_status(uuid[], text) from public, anon;
grant execute on function public.merch_update_order_status(uuid[], text) to authenticated;

-- ── 12. SHIP ORDER (organizer) ──────────────────────────────────────────────
-- confirmed → shipped for a delivery order. Calling it on an already shipped
-- order corrects the courier / tracking details.
create or replace function public.merch_ship_order(
  p_order_id uuid,
  p_courier_name text,
  p_tracking_number text default null
)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_organizer_id uuid := public.get_my_organizer_id();
  v_courier text := nullif(btrim(coalesce(p_courier_name, '')), '');
  v_tracking text := nullif(btrim(coalesce(p_tracking_number, '')), '');
  v_order record;
begin
  if v_organizer_id is null then
    raise exception 'Only organizers can update merch orders';
  end if;

  if v_courier is null or char_length(v_courier) > 60 then
    raise exception 'Enter the courier name (up to 60 characters)';
  end if;

  if v_tracking is not null and char_length(v_tracking) > 60 then
    raise exception 'Tracking number is too long (max 60 characters)';
  end if;

  select mo.id, mo.order_number, mo.status, mo.fulfillment_method
  into v_order
  from public.merch_orders mo
  where mo.id = p_order_id
    and mo.organizer_id = v_organizer_id
  for update;

  if not found then
    raise exception 'Order not found';
  end if;

  if v_order.fulfillment_method <> 'delivery' then
    raise exception 'Order % is for pickup, not delivery', v_order.order_number;
  end if;

  if v_order.status not in ('confirmed', 'shipped') then
    raise exception 'Order % is %, it cannot be shipped', v_order.order_number, v_order.status;
  end if;

  update public.merch_orders
  set status          = 'shipped',
      courier_name    = v_courier,
      tracking_number = v_tracking,
      shipped_at      = coalesce(shipped_at, now()),
      updated_at      = now()
  where id = p_order_id;

  insert into public.audit_log (actor_id, actor_email, action, target_id, metadata)
  select auth.uid(), u.email, 'merch.order_shipped', p_order_id,
         jsonb_build_object('order_number', v_order.order_number,
                            'courier_name', v_courier,
                            'tracking_number', v_tracking)
  from (select 1) s
  left join auth.users u on u.id = auth.uid();

  return v_order.order_number;
end;
$$;

revoke all on function public.merch_ship_order(uuid, text, text) from public, anon;
grant execute on function public.merch_ship_order(uuid, text, text) to authenticated;

-- ── 13. REPC HAND-OVER: pickup orders only (096 + fulfilment filter) ────────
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
  v_event_organizer uuid;
  v_collected uuid[];
begin
  select e.organizer_id into v_event_organizer
  from public.events e
  where e.id = p_event_id;

  if v_event_organizer is null
     or (not v_is_admin and (v_organizer_id is null or v_event_organizer <> v_organizer_id)) then
    raise exception 'Not allowed to hand over merch for this event';
  end if;

  if not v_is_admin and not exists (
    select 1 from public.organizers o where o.id = v_organizer_id and o.is_active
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
    select auth.uid(), u.email, 'merch.collected_at_repc', p_runner_id,
           jsonb_build_object('event_id', p_event_id, 'order_ids', to_jsonb(v_collected))
    from (select 1) s
    left join auth.users u on u.id = auth.uid();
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

revoke all on function public.merch_collect_for_runner(uuid, uuid) from public, anon, authenticated;

-- ── 14. CLAIM PAYMENT SLOT: merch checkouts (0635 + p_merch_checkout_id) ────
-- Adding a parameter changes the signature, so drop and recreate in the same
-- transaction. The new trailing parameter defaults to NULL, so existing named
-- callers (registration) keep working unchanged.
drop function if exists public.claim_payment_slot(text, uuid, uuid, uuid, uuid, numeric, text);

create or replace function public.claim_payment_slot(
  p_order_type text,
  p_registration_id uuid,
  p_merch_order_id uuid,
  p_organizer_id uuid,
  p_runner_id uuid,
  p_amount numeric,
  p_currency text default 'MYR',
  p_merch_checkout_id uuid default null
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
  if p_order_type not in ('registration','merch','merch_checkout','organizer_subscription') then
    raise exception 'Invalid order type: %', p_order_type;
  end if;

  if p_order_type = 'merch_checkout' and p_merch_checkout_id is null then
    raise exception 'merch_checkout payments need a checkout id';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Invalid amount';
  end if;

  -- Serialize concurrent claims for the same logical order (A-3). Lock stays FIRST.
  perform pg_advisory_xact_lock(
    hashtextextended(
      coalesce(
        concat_ws(':', p_order_type, p_registration_id::text, p_merch_order_id::text,
                  p_organizer_id::text, p_merch_checkout_id::text),
        'x'
      ),
      0
    )
  );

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
        or (p_organizer_id is not null and organizer_id = p_organizer_id)
      )
  ) then
    v_req := null; v_isres := false; v_prog := true;
  else
    v_new.provider_request_id := 'pending:' || gen_random_uuid()::text;

    insert into public.payments (
      order_type, registration_id, merch_order_id, merch_checkout_id, organizer_id, runner_id,
      provider, provider_request_id, amount, currency, status
    ) values (
      p_order_type, p_registration_id, p_merch_order_id, p_merch_checkout_id, p_organizer_id, p_runner_id,
      'hitpay', v_new.provider_request_id, p_amount, p_currency, 'pending'
    );

    v_req := v_new.provider_request_id; v_isres := true; v_prog := false;
  end if;

  return query select v_req, v_isres, v_prog;
end;
$$;

revoke execute on function public.claim_payment_slot(text, uuid, uuid, uuid, uuid, numeric, text, uuid) from public;
revoke execute on function public.claim_payment_slot(text, uuid, uuid, uuid, uuid, numeric, text, uuid) from anon;
revoke execute on function public.claim_payment_slot(text, uuid, uuid, uuid, uuid, numeric, text, uuid) from authenticated;
grant execute on function public.claim_payment_slot(text, uuid, uuid, uuid, uuid, numeric, text, uuid) to service_role;

comment on function public.claim_payment_slot(text, uuid, uuid, uuid, uuid, numeric, text, uuid)
  is 'serialized claim-or-reuse of the pending payments row (A-3, since 062; tri-state since 063 — see the 0635/065 comments for the sentinel runbook). 098 adds p_merch_checkout_id for order_type merch_checkout (one HitPay request per runner merch checkout). service_role only';

-- ── 15. PAYOUTS: deadline is required now; skip cancelled orders (097) ──────
create or replace function public.generate_ready_payouts()
returns setof public.payout_batches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_group       record;
  v_batch       public.payout_batches;
  v_payment_ids uuid[];
  v_gross       numeric(12,2);
  v_fee         numeric(12,2);
  v_net         numeric(12,2);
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
        e.reg_close as period_closed_at,
        coalesce(p.gross_amount, p.amount) as gross_amount,
        coalesce(p.platform_fee_amount, 0.00) as fee_amount,
        coalesce(p.net_organizer_amount, p.amount - coalesce(p.platform_fee_amount, 0.00)) as net_amount
      from public.payments p
      join public.registrations r on r.id = p.registration_id
      join public.events e on e.id = r.event_id
      where p.order_type = 'registration'
        and p.status = 'completed'
        and p.settlement_status = 'unsettled'
        and e.reg_close is not null
        and e.reg_close < now()
        and not exists (
          select 1 from public.payout_items pi where pi.payment_id = p.id
        )

      union all

      -- Merch orders (legacy single-order payments and 098 checkout child
      -- rows) eligible once every ordered product's order_deadline has
      -- passed and the order was not cancelled.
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
          bool_and(mp.order_deadline < now()) as all_closed,
          max(mp.order_deadline) as closed_at
        from public.merch_order_items oi
        join public.merch_variants mv on mv.id = oi.variant_id
        join public.merch_products mp on mp.id = mv.product_id
        where oi.order_id = mo.id
      ) dl on true
      where p.order_type = 'merch'
        and p.status = 'completed'
        and p.settlement_status = 'unsettled'
        and mo.status in ('confirmed', 'ready', 'collected', 'shipped', 'delivered')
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
    with locked as (
      select
        p.id,
        coalesce(p.gross_amount, p.amount) as gross_amount,
        coalesce(p.platform_fee_amount, 0.00) as fee_amount,
        coalesce(p.net_organizer_amount, p.amount - coalesce(p.platform_fee_amount, 0.00)) as net_amount
      from public.payments p
      left join public.merch_orders mo
        on v_group.scope_type = 'merch_deadline' and mo.id = p.merch_order_id
      where p.id = any(v_group.payment_ids)
        and p.status = 'completed'
        and p.settlement_status = 'unsettled'
        and (
          v_group.scope_type <> 'merch_deadline'
          or mo.status in ('confirmed', 'ready', 'collected', 'shipped', 'delivered')
        )
        and not exists (
          select 1 from public.payout_items pi where pi.payment_id = p.id
        )
      order by p.id
      for update of p
    )
    select
      coalesce(array_agg(l.id order by l.id), '{}'),
      coalesce(sum(l.gross_amount), 0.00)::numeric(12,2),
      coalesce(sum(l.fee_amount), 0.00)::numeric(12,2),
      coalesce(sum(l.net_amount), 0.00)::numeric(12,2)
    into v_payment_ids, v_gross, v_fee, v_net
    from locked l;

    if cardinality(v_payment_ids) = 0 then
      continue;
    end if;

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
      v_gross,
      v_fee,
      v_net,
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
    where p.id = any(v_payment_ids);

    update public.payments
    set settlement_status = 'queued',
        updated_at = now()
    where id = any(v_payment_ids);

    return next v_batch;
  end loop;

  return;
end;
$$;

revoke execute on function public.generate_ready_payouts() from public, anon, authenticated;
grant execute on function public.generate_ready_payouts() to service_role;

-- ── 16. SALES VIEW: shipped / delivered count as sold ───────────────────────
create or replace view public.merch_product_sales
with (security_invoker = true) as
select
  p.id as product_id,
  p.event_id,
  p.organizer_id,
  p.name,
  coalesce(sum(oi.quantity) filter (
    where o.status in ('confirmed', 'ready', 'collected', 'shipped', 'delivered')
  ), 0)::int as items_sold,
  coalesce(sum(oi.quantity * oi.unit_price) filter (
    where o.status in ('confirmed', 'ready', 'collected', 'shipped', 'delivered')
  ), 0)::numeric(12, 2) as revenue
from public.merch_products p
left join public.merch_variants v on v.product_id = p.id
left join public.merch_order_items oi on oi.variant_id = v.id
left join public.merch_orders o on o.id = oi.order_id
group by p.id, p.event_id, p.organizer_id, p.name;

grant select on public.merch_product_sales to authenticated;
