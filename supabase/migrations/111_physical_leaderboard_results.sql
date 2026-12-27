-- ============================================================================
-- Migration 111: Physical run leaderboard results (CSV / manual import)
--
-- Physical run events do not rely on runners logging GPS distance via run_logs.
-- Instead, the organizer uploads or enters official rankings (CSV/TSV or
-- manual rows) into public.physical_race_results. Virtual runs remain purely
-- driven by public.run_logs + public.leaderboard_virtual.
-- ============================================================================

-- ── 1. Table: public.physical_race_results ──────────────────────────────────
create table if not exists public.physical_race_results (
  id              uuid primary key default gen_random_uuid(),
  event_id        uuid not null references public.events(id) on delete cascade,
  organizer_id    uuid not null references public.organizers(id) on delete cascade,
  registration_id uuid references public.registrations(id) on delete set null,
  runner_id       uuid references public.runner_profiles(id) on delete set null,
  category_id     uuid references public.race_categories(id) on delete set null,
  rank            integer not null check (rank > 0),
  bib_number      text,
  runner_name     text not null check (length(btrim(runner_name)) > 0),
  gender          text check (gender is null or gender in ('M', 'F')),
  category_name   text,
  finish_time_sec integer check (finish_time_sec is null or finish_time_sec > 0),
  distance_km     numeric(6,2) check (distance_km is null or distance_km > 0),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists physical_race_results_event_rank_idx
  on public.physical_race_results (event_id, rank, id);

create index if not exists physical_race_results_event_runner_idx
  on public.physical_race_results (event_id, runner_id)
  where runner_id is not null;

create index if not exists physical_race_results_event_category_idx
  on public.physical_race_results (event_id, category_id)
  where category_id is not null;

create index if not exists physical_race_results_organizer_idx
  on public.physical_race_results (organizer_id);

-- ── 2. Trigger: enforce physical-only event & canonical organizer_id ────────
create or replace function public.enforce_physical_race_result()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event record;
begin
  select id, organizer_id, event_type
    into v_event
    from public.events
   where id = new.event_id;

  if not found then
    raise exception 'Event not found';
  end if;

  if v_event.event_type = 'virtual' then
    raise exception 'Manual leaderboard results are only allowed for physical run events';
  end if;

  new.organizer_id := v_event.organizer_id;
  new.runner_name := btrim(new.runner_name);
  new.bib_number := nullif(btrim(coalesce(new.bib_number, '')), '');
  new.category_name := nullif(btrim(coalesce(new.category_name, '')), '');
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_enforce_physical_race_result on public.physical_race_results;
create trigger trg_enforce_physical_race_result
  before insert or update on public.physical_race_results
  for each row execute function public.enforce_physical_race_result();

-- ── 3. Row-Level Security (RLS) ─────────────────────────────────────────────
-- Raw table is writable/readable only by the owning organizer and admins.
-- Runners and anonymous visitors read only through public.leaderboard_physical
-- (which enforces events.results_published and masks names for PDPA).
alter table public.physical_race_results enable row level security;

drop policy if exists "Organizers manage own physical race results" on public.physical_race_results;
drop policy if exists "Organizers read own physical race results" on public.physical_race_results;
drop policy if exists "Organizers insert own physical race results" on public.physical_race_results;
drop policy if exists "Organizers update own physical race results" on public.physical_race_results;
drop policy if exists "Organizers delete own physical race results" on public.physical_race_results;

create policy "Organizers read own physical race results"
  on public.physical_race_results
  for select
  to authenticated
  using (organizer_id = (select public.get_my_organizer_id()));

create policy "Organizers insert own physical race results"
  on public.physical_race_results
  for insert
  to authenticated
  with check (
    organizer_id = (select public.get_my_organizer_id())
    and exists (
      select 1 from public.organizers o
       where o.id = organizer_id and o.is_active
    )
  );

create policy "Organizers update own physical race results"
  on public.physical_race_results
  for update
  to authenticated
  using (
    organizer_id = (select public.get_my_organizer_id())
    and exists (
      select 1 from public.organizers o
       where o.id = organizer_id and o.is_active
    )
  )
  with check (
    organizer_id = (select public.get_my_organizer_id())
    and exists (
      select 1 from public.organizers o
       where o.id = organizer_id and o.is_active
    )
  );

create policy "Organizers delete own physical race results"
  on public.physical_race_results
  for delete
  to authenticated
  using (
    organizer_id = (select public.get_my_organizer_id())
    and exists (
      select 1 from public.organizers o
       where o.id = organizer_id and o.is_active
    )
  );

drop policy if exists "Admins manage all physical race results" on public.physical_race_results;
create policy "Admins manage all physical race results"
  on public.physical_race_results
  for all
  to authenticated
  using ((select coalesce(public.is_admin(), false)))
  with check ((select coalesce(public.is_admin(), false)));

revoke all on table public.physical_race_results from anon;

-- ── 4. Atomic RPC: public.replace_physical_race_results ─────────────────────
create or replace function public.replace_physical_race_results(
  p_event_id uuid,
  p_rows     jsonb,
  p_mode     text default 'replace'
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event      record;
  v_is_admin   boolean;
  v_org_id     uuid;
  v_invalid    text;
  v_inserted   integer := 0;
  v_uuid_re    constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if p_mode not in ('replace', 'append') then
    raise exception 'Invalid import mode: %', p_mode;
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Results payload must be a JSON array';
  end if;

  if jsonb_array_length(p_rows) > 5000 then
    raise exception 'Too many rows in one import (maximum 5000)';
  end if;

  select id, organizer_id, event_type
    into v_event
    from public.events
   where id = p_event_id;

  if not found then
    raise exception 'Event not found';
  end if;

  if v_event.event_type = 'virtual' then
    raise exception 'Manual leaderboard results are only allowed for physical run events';
  end if;

  v_is_admin := coalesce(public.is_admin(), false);
  v_org_id := public.get_my_organizer_id();

  if not v_is_admin and (v_org_id is null or v_event.organizer_id <> v_org_id) then
    raise exception 'Not authorized to manage leaderboard results for this event';
  end if;

  if not v_is_admin and not exists (
    select 1 from public.organizers o where o.id = v_org_id and o.is_active
  ) then
    raise exception 'Organizer account is not active';
  end if;

  -- Single set-based validation pass before modifying any rows.
  select case
    when (elem ->> 'rank') is null
      or (elem ->> 'rank') !~ '^\d+$'
      or (elem ->> 'rank')::integer <= 0
      or (elem ->> 'rank')::integer > 1000000
      then 'Rank must be a positive integer (max 1,000,000)'
    when btrim(coalesce(elem ->> 'runner_name', '')) = ''
      then 'Runner name is required for rank ' || (elem ->> 'rank')
    when nullif(upper(btrim(coalesce(elem ->> 'gender', ''))), '') is not null
      and upper(btrim(elem ->> 'gender')) not in ('M', 'F')
      then 'Invalid gender value for rank ' || (elem ->> 'rank')
    when nullif(elem ->> 'finish_time_sec', '') is not null
      and (
        (elem ->> 'finish_time_sec') !~ '^\d+$'
        or (elem ->> 'finish_time_sec')::integer <= 0
        or (elem ->> 'finish_time_sec')::integer > 864000
      )
      then 'Finish time must be between 1 and 864000 seconds for rank ' || (elem ->> 'rank')
    when nullif(elem ->> 'distance_km', '') is not null
      and (
        (elem ->> 'distance_km') !~ '^\d+(\.\d+)?$'
        or (elem ->> 'distance_km')::numeric <= 0
        or (elem ->> 'distance_km')::numeric > 9999.99
      )
      then 'Distance must be between 0.01 and 9999.99 km for rank ' || (elem ->> 'rank')
    else null
  end
    into v_invalid
    from jsonb_array_elements(p_rows) as elem
   where (elem ->> 'rank') is null
      or (elem ->> 'rank') !~ '^\d+$'
      or (elem ->> 'rank')::integer <= 0
      or (elem ->> 'rank')::integer > 1000000
      or btrim(coalesce(elem ->> 'runner_name', '')) = ''
      or (
        nullif(upper(btrim(coalesce(elem ->> 'gender', ''))), '') is not null
        and upper(btrim(elem ->> 'gender')) not in ('M', 'F')
      )
      or (
        nullif(elem ->> 'finish_time_sec', '') is not null
        and (
          (elem ->> 'finish_time_sec') !~ '^\d+$'
          or (elem ->> 'finish_time_sec')::integer <= 0
          or (elem ->> 'finish_time_sec')::integer > 864000
        )
      )
      or (
        nullif(elem ->> 'distance_km', '') is not null
        and (
          (elem ->> 'distance_km') !~ '^\d+(\.\d+)?$'
          or (elem ->> 'distance_km')::numeric <= 0
          or (elem ->> 'distance_km')::numeric > 9999.99
        )
      )
   limit 1;

  if v_invalid is not null then
    raise exception '%', v_invalid;
  end if;

  -- Serialize concurrent replace/append/clear calls per event.
  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text, 0));

  if p_mode = 'replace' then
    delete from public.physical_race_results
     where event_id = p_event_id;
  end if;

  with parsed as (
    select
      (elem ->> 'rank')::integer as rank,
      nullif(btrim(coalesce(elem ->> 'bib_number', '')), '') as bib_number,
      btrim(elem ->> 'runner_name') as runner_name,
      nullif(upper(btrim(coalesce(elem ->> 'gender', ''))), '') as gender,
      nullif(btrim(coalesce(elem ->> 'category_name', '')), '') as category_name,
      nullif(elem ->> 'finish_time_sec', '')::integer as finish_time_sec,
      nullif(elem ->> 'distance_km', '')::numeric(6,2) as distance_km,
      case
        when nullif(elem ->> 'registration_id', '') ~ v_uuid_re
        then (elem ->> 'registration_id')::uuid
        else null
      end as reg_id_input,
      case
        when nullif(elem ->> 'category_id', '') ~ v_uuid_re
        then (elem ->> 'category_id')::uuid
        else null
      end as cat_id_input
    from jsonb_array_elements(p_rows) as elem
  )
  insert into public.physical_race_results (
    event_id, organizer_id, registration_id, runner_id, category_id,
    rank, bib_number, runner_name, gender, category_name,
    finish_time_sec, distance_km
  )
  select
    p_event_id,
    v_event.organizer_id,
    r.id,
    r.runner_id,
    c.id,
    p.rank,
    p.bib_number,
    p.runner_name,
    p.gender,
    p.category_name,
    p.finish_time_sec,
    p.distance_km
  from parsed p
  left join public.registrations r
    on r.id = p.reg_id_input and r.event_id = p_event_id
  left join public.race_categories c
    on c.id = p.cat_id_input and c.event_id = p_event_id;

  get diagnostics v_inserted = row_count;

  insert into public.audit_log (actor_id, action, target_id, metadata)
  values (
    auth.uid(),
    'physical_leaderboard_import',
    p_event_id,
    jsonb_build_object('mode', p_mode, 'count', v_inserted)
  );

  return v_inserted;
end;
$$;

revoke execute on function public.replace_physical_race_results(uuid, jsonb, text) from public, anon;
grant execute on function public.replace_physical_race_results(uuid, jsonb, text) to authenticated;

-- ── 5. Safe View: public.leaderboard_physical ───────────────────────────────
-- Definer-mode (security_invoker = false) to match public.leaderboard_virtual
-- (migration 102): enforces events.results_published and masks names for PDPA.
create or replace view public.leaderboard_physical
with (security_invoker = false) as
  select
    pr.id,
    case
      when rp.user_id = (select auth.uid())
        or public.is_admin()
        or e.organizer_id = public.get_my_organizer_id()
        then pr.runner_name
      when pr.runner_name is null or btrim(pr.runner_name) = '' then 'Unknown'
      when strpos(btrim(pr.runner_name), ' ') = 0 then left(btrim(pr.runner_name), 1) || '.'
      else split_part(btrim(pr.runner_name), ' ', 1)
           || ' ' || left(split_part(btrim(pr.runner_name), ' ', 2), 1) || '.'
    end as full_name,
    pr.runner_id,
    pr.registration_id,
    pr.bib_number,
    pr.gender,
    pr.event_id,
    pr.rank,
    pr.finish_time_sec,
    pr.distance_km as total_km,
    pr.category_id,
    coalesce(rc.name, pr.category_name) as category_name
  from public.physical_race_results pr
  join public.events e on e.id = pr.event_id
  left join public.runner_profiles rp on rp.id = pr.runner_id
  left join public.race_categories rc on rc.id = pr.category_id
  where e.event_type <> 'virtual'
    and (
      e.results_published = true
      or public.is_admin()
      or e.organizer_id = public.get_my_organizer_id()
      or coalesce(
        nullif(current_setting('request.jwt.claim.role', true), ''),
        nullif(
          case
            when nullif(current_setting('request.jwt.claims', true), '') ~ '^\{'
            then (current_setting('request.jwt.claims', true)::jsonb ->> 'role')
            else null
          end,
          ''
        ),
        current_setting('role', true)
      ) = 'service_role'
    );

grant select on public.leaderboard_physical to anon, authenticated;
revoke insert, update, delete, truncate, references, trigger
  on public.leaderboard_physical from anon, authenticated;

-- ── 6. Update notify_results_published() to include physical placements ─────
create or replace function public.notify_results_published()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce(new.results_published, false) or coalesce(old.results_published, false) then
    return null;
  end if;

  insert into public.notifications (
    user_id, email, kind, event_id, registration_id, title, body, url, data,
    email_status, push_status, dedupe_key
  )
  select rcp.user_id,
         rcp.email,
         'results_published',
         new.id,
         rcp.registration_id,
         'Results are out: ' || new.name,
         case
           when new.event_type <> 'virtual' and lp.rank is not null and lp.finish_time_sec is not null
             then 'You placed #' || lp.rank || ' with a finish time of ' || to_char(make_interval(secs => lp.finish_time_sec), 'HH24:MI:SS') || '. See the full leaderboard.'
           when new.event_type <> 'virtual' and lp.rank is not null
             then 'You placed #' || lp.rank || '. See the full leaderboard.'
           when lb.rank is not null
             then 'You placed #' || lb.rank || ' with ' || round(lb.total_km, 2) || ' km. See the full leaderboard.'
           else 'The official results and leaderboard are now live.'
         end,
         case when rcp.user_id is not null
           then '/runner/leaderboard?event_id=' || new.id
           else case when new.slug is not null then '/events/' || new.slug end
         end,
         jsonb_build_object(
           'runner_name', rcp.full_name,
           'event_name', new.name,
           'event_date', new.event_date,
           'event_type', new.event_type,
           'rank', case when new.event_type <> 'virtual' then coalesce(lp.rank, lb.rank) else lb.rank end,
           'total_km', case when new.event_type <> 'virtual' then coalesce(lp.total_km, lb.total_km) else lb.total_km end,
           'finish_time_sec', lp.finish_time_sec
         ),
         case when rcp.email is not null then 'pending' else 'skipped' end,
         case when rcp.user_id is not null then 'pending' else 'skipped' end,
         'results_published:' || rcp.registration_id
    from public.notification_recipients(new.id) rcp
    left join public.registrations r on r.id = rcp.registration_id
    left join public.leaderboard_virtual lb
      on lb.event_id = new.id and lb.runner_id = r.runner_id
    left join lateral (
      select pr.rank, pr.total_km, pr.finish_time_sec
        from public.leaderboard_physical pr
       where new.event_type <> 'virtual'
         and pr.event_id = new.id
         and (pr.registration_id = r.id or (r.runner_id is not null and pr.runner_id = r.runner_id))
       order by pr.rank asc
       limit 1
    ) lp on true
  on conflict (dedupe_key) do nothing;

  return null;
end;
$$;

revoke execute on function public.notify_results_published() from public, anon, authenticated;
