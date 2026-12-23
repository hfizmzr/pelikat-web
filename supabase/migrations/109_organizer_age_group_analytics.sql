-- ============================================================================
-- Migration 109: Privacy-preserving age-group analytics RPC for organizers
--
-- Fixes UAT #40 (UC09 / UAT-11): organizer analytics showed "Unknown" for all
-- runner age groups because `runner_profiles.dob` is excluded from
-- `runner_profiles_safe` for PDPA privacy.
--
-- This SECURITY DEFINER RPC returns ONLY aggregated runner counts per age-group
-- bucket scoped strictly to the authenticated caller's organizer_id (from JWT
-- app_metadata via `public.get_my_organizer_id()`). It never accepts an
-- organizer_id argument and never returns raw dates of birth or individual ages.
-- ============================================================================

create or replace function public.get_organizer_age_group_counts()
returns table (
  age_group text,
  runner_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with caller as (
    select public.get_my_organizer_id() as org_id
    where auth.uid() is not null
      and public.get_my_organizer_id() is not null
  ),
  today_my as (
    select (now() at time zone 'Asia/Kuala_Lumpur')::date as d
  ),
  bucketed as (
    select
      case
        when rp.dob is null or rp.dob > today_my.d then 'Unknown'
        when date_part('year', age(today_my.d, rp.dob)) < 20 then '<20'
        when date_part('year', age(today_my.d, rp.dob)) < 30 then '20-29'
        when date_part('year', age(today_my.d, rp.dob)) < 40 then '30-39'
        when date_part('year', age(today_my.d, rp.dob)) < 50 then '40-49'
        else '50+'
      end as age_group
    from caller
    cross join today_my
    join public.events e
      on e.organizer_id = caller.org_id
    join public.registrations r
      on r.event_id = e.id
     and r.organizer_id = caller.org_id
    left join public.runner_profiles rp
      on rp.id = r.runner_id
  )
  select
    b.age_group,
    count(*)::bigint as runner_count
  from bucketed b
  group by b.age_group;
$$;

comment on function public.get_organizer_age_group_counts() is
  'Returns aggregated registration counts by age-group bucket for the authenticated caller''s organizer only. Never exposes raw dob.';

revoke all on function public.get_organizer_age_group_counts() from public, anon;
grant execute on function public.get_organizer_age_group_counts() to authenticated;
