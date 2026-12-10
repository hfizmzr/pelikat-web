-- ── 098: UNIVERSAL MERCH (NULLABLE event_id) ─────────────────────────────────
-- Enables universal marketplace merchandise (`event_id IS NULL`) while keeping
-- optional event linkage backwards-compatible for existing queries and RPCs.
-- Forward-only and idempotent.

-- 1. Drop NOT NULL on merch_products.event_id and merch_orders.event_id
alter table public.merch_products
  alter column event_id drop not null;

alter table public.merch_orders
  alter column event_id drop not null;

-- 2. Update merch_products RLS policies with (select ...) initPlan wrappers
--    so organizers can manage universal products (event_id is null) and
--    authenticated runners can browse active universal products.
drop policy if exists "organizer manages own products" on public.merch_products;
create policy "organizer manages own products" on public.merch_products
  for all
  to authenticated
  using (organizer_id = (select public.get_my_organizer_id()))
  with check (
    organizer_id = (select public.get_my_organizer_id())
    and (
      event_id is null
      or event_id in (
        select id from public.events where organizer_id = (select public.get_my_organizer_id())
      )
    )
  );

drop policy if exists "runner sees active products" on public.merch_products;
create policy "runner sees active products" on public.merch_products
  for select
  to authenticated
  using (
    is_active = true
    and (
      event_id is null
      or event_id in (
        select event_id from public.registrations where runner_id = (select public.my_runner_id())
      )
    )
  );
