-- ============================================================================
-- Migration 112 flow test: the photo summary counts photos, not bib tags.
--
-- Self-contained. Run in the Supabase SQL editor AFTER 112 is applied. One DO
-- block that ends with RAISE EXCEPTION, so everything is rolled back. The
-- exception message is the report: every line starts with "ok" or "FAIL".
-- ============================================================================

do $test$
declare
  v_log text := '';
  v_org uuid; v_ev uuid;
  v_b1 uuid := gen_random_uuid();
  v_b2 uuid := gen_random_uuid();
  v_all jsonb; v_one jsonb;
begin
  insert into public.organizers (name, slug, contact_email, is_active)
    values ('TEST112 Org', 'test112', 'a112@test.local', true) returning id into v_org;
  insert into public.events (organizer_id, name, event_date, status)
    values (v_org, 'TEST112 Run', current_date - 3, 'closed') returning id into v_ev;

  -- Batch 1: one photo with three bibs, one photo with none read. Batch 2: one photo.
  insert into public.photo_tags (event_id, organizer_id, storage_path, bib_number, status, batch_id) values
    (v_ev, v_org, 'x/a.jpg', 'T1', 'auto', v_b1),
    (v_ev, v_org, 'x/a.jpg', 'T2', 'auto', v_b1),
    (v_ev, v_org, 'x/a.jpg', 'T3', 'review', v_b1),
    (v_ev, v_org, 'x/b.jpg', null, 'review', v_b1),
    (v_ev, v_org, 'x/c.jpg', 'T1', 'confirmed', v_b2);

  v_all := public.get_event_photo_summary(v_ev, null);
  v_one := public.get_event_photo_summary(v_ev, v_b1);

  v_log := v_log || format(E'\n%s 01 3 photos, 5 tags (%s)',
    case when v_all->>'photos' = '3' and v_all->>'total' = '5' then 'ok  ' else 'FAIL' end, v_all);
  v_log := v_log || format(E'\n%s 02 tag counts unchanged',
    case when v_all->>'auto' = '2' and v_all->>'review' = '2' and v_all->>'confirmed' = '1' then 'ok  ' else 'FAIL' end);
  v_log := v_log || format(E'\n%s 03 one batch: 2 photos',
    case when v_one->>'photos' = '2' and v_one->>'total' = '4' then 'ok  ' else 'FAIL' end);
  v_log := v_log || format(E'\n%s 04 batch list counts photos',
    case when (select b->>'count' from jsonb_array_elements(v_all->'batches') b where b->>'id' = v_b1::text) = '2'
    then 'ok  ' else 'FAIL' end);
  v_log := v_log || format(E'\n%s 05 grants kept', case when
    has_function_privilege('authenticated', 'public.get_event_photo_summary(uuid, uuid)', 'execute')
    and not has_function_privilege('anon', 'public.get_event_photo_summary(uuid, uuid)', 'execute')
    then 'ok  ' else 'FAIL' end);

  raise exception 'TEST REPORT 112 (all changes rolled back):%', v_log;
end
$test$;
