-- ── FREE CATEGORY REGISTRATION (UAT #9 / UC11) ────────────────
-- Categories with price = 0 (e.g. Official Pacer) previously inserted a
-- 'pending' registration with no BIB, then hit the > 0 payment guards on
-- both Next.js and Django and could never finish.
--
-- 1. register_for_event: when the locked category row has price IS NOT NULL
--    AND price = 0, insert payment_status = 'waived', allocate the BIB
--    (virtual events skip BIB inside allocate_bib per 067), and let the
--    existing registrations_notify_confirmed trigger (084/085) send the
--    confirmation notification. Paid (price > 0), NULL, or negative prices
--    stay 'pending' with NULL BIB — never confirmed without payment.
-- 2. confirm_free_registration: lets a runner finish an already-pending
--    RM 0 registration (e.g. created before this migration). Enforces
--    ownership, pending-only transition (idempotent on paid/waived),
--    race_categories -> registrations lock order, and exact price = 0.
--
-- Note: PL/pgSQL bodies use -- comments only.

create or replace function public.allocate_bib(p_registration_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reg record;
  v_cat record;
  v_event_type text;
  v_last_number int;
  v_next_number int;
  v_width int;
  v_bib text;
  v_attempt int;
begin
  select * into v_reg
  from public.registrations
  where id = p_registration_id
    and bib_number is null
  for update;

  if not found then
    return null;
  end if;

  select event_type into v_event_type
  from public.events
  where id = v_reg.event_id;

  if v_event_type = 'virtual' then
    return null;
  end if;

  select bib_prefix, bib_start, max_slots
  into v_cat
  from public.race_categories
  where id = v_reg.category_id;

  v_cat.bib_start := coalesce(v_cat.bib_start, 1);
  v_cat.max_slots := coalesce(v_cat.max_slots, 9999);
  v_last_number := v_cat.bib_start + v_cat.max_slots - 1;
  v_width := length(v_last_number::text);

  for v_attempt in 1..3 loop
    -- Strip the category's bib_prefix before parsing digits: a numeric
    -- prefix (bib_prefix is free text) would otherwise inflate v_next_number.
    select coalesce(max(
      nullif(regexp_replace(substr(bib_number, length(coalesce(v_cat.bib_prefix, '')) + 1), '\D', '', 'g'), '')::int
    ), v_cat.bib_start - 1) + 1
    into v_next_number
    from public.registrations
    where event_id = v_reg.event_id
      and category_id = v_reg.category_id;

    -- Cancelled registrations delete their row, leaving a gap below max().
    -- Reuse the lowest unused number within the category range before failing.
    if v_next_number > v_last_number then
      select s into v_next_number
      from generate_series(v_cat.bib_start, v_last_number) as s
      where not exists (
        select 1
        from public.registrations r
        where r.event_id = v_reg.event_id
          and r.category_id = v_reg.category_id
          and r.bib_number = coalesce(v_cat.bib_prefix, '') || lpad(s::text, v_width, '0')
      )
      order by s
      limit 1;
    end if;

    if v_next_number is null or v_next_number > v_last_number then
      raise exception 'Category is full';
    end if;

    v_bib := coalesce(v_cat.bib_prefix, '') || lpad(v_next_number::text, v_width, '0');

    begin
      update public.registrations
      set bib_number = v_bib
      where id = p_registration_id;
      exit;
    exception
      when unique_violation then
        if v_attempt = 3 then
          raise exception 'Could not assign BIB, please try again';
        end if;
    end;
  end loop;

  return v_bib;
end;
$$;

revoke execute on function public.allocate_bib(uuid) from public, anon, authenticated;
grant execute on function public.allocate_bib(uuid) to service_role;

create or replace function public.register_for_event(
  p_event_id uuid,
  p_category_id uuid
) returns public.registrations
  language plpgsql
  security definer
  set search_path = ''
  as $$
declare
  v_runner_id uuid;
  v_organizer_id uuid;
  v_registration public.registrations;
  v_dob date;
  v_runner_gender text;
  v_cat_gender text;
  v_cat_min_age int;
  v_cat_max_age int;
  v_age numeric;
  v_reg_count int;
  v_cat_max_slots int;
  v_cat_price numeric(10,2);
  v_is_free boolean;
  v_user_email text;
begin
  select id, dob, gender
  into v_runner_id, v_dob, v_runner_gender
  from public.runner_profiles
  where user_id = auth.uid();

  if v_runner_id is null then
    raise exception 'Runner profile not found';
  end if;

  if exists (
    select 1 from public.registrations
    where event_id = p_event_id and runner_id = v_runner_id
  ) then
    raise exception 'Already registered for this event';
  end if;

  select e.organizer_id, c.gender, c.min_age, c.max_age, c.max_slots, c.price
  into v_organizer_id, v_cat_gender, v_cat_min_age, v_cat_max_age, v_cat_max_slots, v_cat_price
  from public.events e
  join public.race_categories c on c.event_id = e.id
  where e.id = p_event_id
    and c.id = p_category_id
    and e.status = 'published'
  for update of c;

  if v_organizer_id is null then
    raise exception 'Event/category not available';
  end if;

  -- Registration window enforcement
  if exists (
    select 1 from public.events e
    where e.id = p_event_id
      and e.reg_open is not null
      and now() < e.reg_open
  ) then
    raise exception 'Registration is not yet open for this event';
  end if;

  if exists (
    select 1 from public.events e
    where e.id = p_event_id
      and e.reg_close is not null
      and now() > e.reg_close
  ) then
    raise exception 'Registration has closed for this event';
  end if;

  -- Slots are reserved at registration (pending rows hold their slot;
  -- cancel_registration frees it by deleting the row).
  select count(*) into v_reg_count
  from public.registrations
  where event_id = p_event_id and category_id = p_category_id;

  if v_reg_count >= coalesce(v_cat_max_slots, 9999) then
    raise exception 'Category is full';
  end if;

  if v_cat_min_age is not null or v_cat_max_age is not null then
    if v_dob is null then
      raise exception 'Complete your profile date of birth before registering';
    end if;

    v_age := date_part('year', age(current_date, v_dob));

    if v_cat_min_age is not null and v_age < v_cat_min_age then
      raise exception 'You do not meet the minimum age requirement for this category';
    end if;

    if v_cat_max_age is not null and v_age > v_cat_max_age then
      raise exception 'You do not meet the maximum age requirement for this category';
    end if;
  end if;

  if v_cat_gender is not null and v_cat_gender in ('M', 'F') then
    if v_runner_gender is null or v_runner_gender != v_cat_gender then
      raise exception 'This category is restricted to a different gender';
    end if;
  end if;

  -- Only an explicit RM 0 category is confirmed without payment.
  v_is_free := (v_cat_price is not null and v_cat_price = 0);

  insert into public.registrations (
    runner_id,
    event_id,
    category_id,
    organizer_id,
    bib_number,
    payment_status
  )
  values (
    v_runner_id,
    p_event_id,
    p_category_id,
    v_organizer_id,
    null,
    case when v_is_free then 'waived' else 'pending' end
  )
  returning * into v_registration;

  if v_is_free then
    -- allocate_bib assigns the BIB for physical events (firing the
    -- registrations_notify_confirmed update trigger) and returns null for
    -- virtual events (where the insert trigger already notified).
    perform public.allocate_bib(v_registration.id);

    select * into v_registration
    from public.registrations
    where id = v_registration.id;
  end if;

  select email into v_user_email
  from auth.users where id = auth.uid();

  insert into public.audit_log (actor_id, action, target_id, metadata, actor_email)
  values (
    auth.uid(),
    'runner_registered',
    v_registration.id,
    jsonb_build_object(
      'event_id', p_event_id,
      'category_id', p_category_id,
      'payment_status', v_registration.payment_status,
      'bib_number', v_registration.bib_number
    ),
    v_user_email
  );

  return v_registration;
end;
$$;

create or replace function public.confirm_free_registration(
  p_registration_id uuid
) returns public.registrations
  language plpgsql
  security definer
  set search_path = ''
  as $$
declare
  v_runner_id uuid;
  v_event_id uuid;
  v_cat_id uuid;
  v_cat_price numeric(10,2);
  v_registration public.registrations;
  v_user_email text;
begin
  select id into v_runner_id
  from public.runner_profiles
  where user_id = auth.uid();

  if v_runner_id is null then
    raise exception 'Runner profile not found';
  end if;

  select event_id, category_id
  into v_event_id, v_cat_id
  from public.registrations
  where id = p_registration_id
    and runner_id = v_runner_id;

  if not found then
    raise exception 'Registration not found or not yours';
  end if;

  -- Lock category before registration to match register_for_event lock order
  -- and prevent concurrent price changes mid-confirmation.
  select price into v_cat_price
  from public.race_categories
  where id = v_cat_id
    and event_id = v_event_id
  for update;

  if not found then
    raise exception 'Event/category not available';
  end if;

  select * into v_registration
  from public.registrations
  where id = p_registration_id
    and runner_id = v_runner_id
  for update;

  if not found or v_registration.event_id is distinct from v_event_id or v_registration.category_id is distinct from v_cat_id then
    raise exception 'Registration not found or not yours';
  end if;

  if v_registration.payment_status in ('paid', 'waived') then
    return v_registration;
  end if;

  if v_registration.payment_status <> 'pending' then
    raise exception 'Only pending registrations can be confirmed as free';
  end if;

  -- Strict guard: paid, NULL, or negative prices can never bypass payment.
  if v_cat_price is null or v_cat_price <> 0 then
    raise exception 'This category requires payment';
  end if;

  update public.registrations
  set payment_status = 'waived'
  where id = v_registration.id;

  perform public.allocate_bib(v_registration.id);

  select * into v_registration
  from public.registrations
  where id = p_registration_id;

  select email into v_user_email
  from auth.users where id = auth.uid();

  insert into public.audit_log (actor_id, action, target_id, metadata, actor_email)
  values (
    auth.uid(),
    'free_registration_confirmed',
    v_registration.id,
    jsonb_build_object(
      'event_id', v_registration.event_id,
      'category_id', v_registration.category_id,
      'payment_status', v_registration.payment_status,
      'bib_number', v_registration.bib_number
    ),
    v_user_email
  );

  return v_registration;
end;
$$;

revoke execute on function public.register_for_event(uuid, uuid) from public, anon;
grant execute on function public.register_for_event(uuid, uuid) to authenticated;

revoke execute on function public.confirm_free_registration(uuid) from public, anon;
grant execute on function public.confirm_free_registration(uuid) to authenticated;

-- ── ROLLBACK REFERENCE ───────────────────────────────────────────
-- Re-run 058_register_capacity_lock.sql and:
-- drop function if exists public.confirm_free_registration(uuid);
