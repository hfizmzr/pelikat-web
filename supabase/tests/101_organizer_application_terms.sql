-- 101: direct organizer-application inserts must carry terms acceptance.
-- One DO block; ends with RAISE EXCEPTION so everything rolls back.
do $$
declare
  v_log text := 'TEST REPORT 101 (all changes rolled back)';
  v_ok  boolean;
  v_n   int;
begin
  -- anon with terms: allowed (inactive, unapproved application)
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  set local role anon;
  begin
    insert into public.organizers (name, slug, contact_email, is_active, terms_accepted_at, terms_version)
    values ('TEST101 Org A', 'test101-org-a', 'a-101@test.local', false, now(), '2026-12');
    v_ok := true;
  exception when others then
    v_ok := false;
    v_log := v_log || format(E'\n    (insert error: %s)', sqlerrm);
  end;
  v_log := v_log || format(E'\n%s 01 anon application with terms accepted', case when v_ok then 'ok  ' else 'FAIL' end);

  -- anon without terms_accepted_at: refused
  begin
    insert into public.organizers (name, slug, contact_email, is_active, terms_version)
    values ('TEST101 Org B', 'test101-org-b', 'b-101@test.local', false, '2026-12');
    v_log := v_log || E'\nFAIL 02 application without terms_accepted_at was stored';
  exception when others then
    v_log := v_log || format(E'\n%s 02 no terms_accepted_at refused: %s',
      case when sqlstate = '42501' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- anon without terms_version: refused
  begin
    insert into public.organizers (name, slug, contact_email, is_active, terms_accepted_at)
    values ('TEST101 Org C', 'test101-org-c', 'c-101@test.local', false, now());
    v_log := v_log || E'\nFAIL 03 application without terms_version was stored';
  exception when others then
    v_log := v_log || format(E'\n%s 03 no terms_version refused: %s',
      case when sqlstate = '42501' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- blank terms_version: refused
  begin
    insert into public.organizers (name, slug, contact_email, is_active, terms_accepted_at, terms_version)
    values ('TEST101 Org D', 'test101-org-d', 'd-101@test.local', false, now(), '  ');
    v_log := v_log || E'\nFAIL 04 application with a blank terms_version was stored';
  exception when others then
    v_log := v_log || format(E'\n%s 04 blank terms_version refused: %s',
      case when sqlstate = '42501' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- the status checks from 096 still hold
  begin
    insert into public.organizers (name, slug, contact_email, is_active, terms_accepted_at, terms_version)
    values ('TEST101 Org E', 'test101-org-e', 'e-101@test.local', true, now(), '2026-12');
    v_log := v_log || E'\nFAIL 05 active application was stored';
  exception when others then
    v_log := v_log || format(E'\n%s 05 active application still refused: %s',
      case when sqlstate = '42501' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- authenticated users get the same rule
  perform set_config('request.jwt.claims',
    json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    insert into public.organizers (name, slug, contact_email, is_active)
    values ('TEST101 Org F', 'test101-org-f', 'f-101@test.local', false);
    v_log := v_log || E'\nFAIL 06 authenticated application without terms was stored';
  exception when others then
    v_log := v_log || format(E'\n%s 06 authenticated without terms refused: %s',
      case when sqlstate = '42501' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- the service role (the app's apply action) is not limited by the policy
  reset role;
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  begin
    insert into public.organizers (name, slug, contact_email, is_active, terms_accepted_at, terms_version)
    values ('TEST101 Org G', 'test101-org-g', 'g-101@test.local', false, now(), '2026-12');
    v_ok := true;
  exception when others then
    v_ok := false;
    v_log := v_log || format(E'\n    (service insert error: %s)', sqlerrm);
  end;
  reset role;
  select count(*) into v_n from public.organizers where slug like 'test101-%';
  v_log := v_log || format(E'\n%s 07 service role insert works; %s test rows (A and G)',
    case when v_ok and v_n = 2 then 'ok  ' else 'FAIL' end, v_n);

  raise exception '%', v_log;
end $$;
