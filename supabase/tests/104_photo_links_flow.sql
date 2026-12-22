-- ============================================================================
-- Migration 104 flow test: per-batch photo links (organizer link, claim columns,
-- runner gallery).
--
-- Self-contained. Run in the Supabase SQL editor AFTER 104 is applied. One DO
-- block that ends with RAISE EXCEPTION, so everything is rolled back. The
-- exception message is the report: every line starts with "ok" or "FAIL".
-- ============================================================================

do $test$
declare
  v_log text := '';
  v_org uuid; v_ev uuid; v_runner uuid;
  v_org_user uuid := gen_random_uuid();
  v_admin_user uuid := gen_random_uuid();
  v_runner_user uuid := gen_random_uuid();
  v_b1 uuid := gen_random_uuid(); v_b2 uuid := gen_random_uuid(); v_b3 uuid := gen_random_uuid();
  v_b4 uuid := gen_random_uuid(); v_bad uuid := gen_random_uuid();
  v_pre text; v_slug text; v_s text; v_n int; v_ok boolean; v_j jsonb;
begin
  insert into storage.buckets (id, name, public) values ('race-photos', 'race-photos', false) on conflict (id) do nothing;
  insert into auth.users (id, email, raw_app_meta_data) values
    (v_org_user, 'org-104@test.local', '{}'), (v_admin_user, 'admin-104@test.local', '{"role":"admin"}'),
    (v_runner_user, 'r-104@test.local', '{}');
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_runner_user, 'Runner 104', true) returning id into v_runner;
  insert into public.organizers (name, slug, contact_email, is_active)
    values ('TEST104 Org', 'test104', 'a104@test.local', true) returning id into v_org;
  insert into public.events (organizer_id, name, event_date, status) values (v_org, 'TEST104 Run', current_date - 3, 'closed')
    returning id, slug into v_ev, v_slug;
  insert into public.registrations (runner_id, event_id, organizer_id, bib_number, payment_status) values (v_runner, v_ev, v_org, 'T104-1', 'paid');
  v_pre := v_org_user::text || '/' || v_ev::text;

  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;

  perform public.enqueue_photo_batch(v_b1, v_ev, v_org, v_org_user, 'upload', null, array[v_pre || '/b1/a.jpg'],
    '{"type":"organizer","name":"ignored","contact_url":" https://larian.example/photos ","contact_note":"dropped"}');
  select owner_name || '|' || external_contact_url || '|' || coalesce(external_contact_note, '-') into v_s
    from public.event_photos where batch_id = v_b1;
  v_log := v_log || format(E'\n%s 01 organizer link kept, note dropped: %s', case when v_s = 'TEST104 Org|https://larian.example/photos|-' then 'ok  ' else 'FAIL' end, v_s);

  perform public.enqueue_photo_batch(v_b2, v_ev, v_org, v_org_user, 'upload', null, array[v_pre || '/b2/a.jpg'], '{"type":"organizer","contact_url":"  "}');
  select external_contact_url is null into v_ok from public.event_photos where batch_id = v_b2;
  v_log := v_log || format(E'\n%s 02 a blank organizer link stays empty', case when v_ok then 'ok  ' else 'FAIL' end);

  begin perform public.enqueue_photo_batch(v_bad, v_ev, v_org, v_org_user, 'upload', null, array[v_pre || '/bad/a.jpg'],
      '{"type":"organizer","contact_url":"javascript:alert(1)"}');
    v_log := v_log || E'\nFAIL 03 non-https organizer link accepted';
  exception when others then v_log := v_log || format(E'\n%s 03 organizer link must be https: %s', case when sqlerrm like '%https://%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  perform public.enqueue_photo_batch(v_b3, v_ev, v_org, v_admin_user, 'upload', null, array['adm/k.jpg'], '{"type":"pelikat","contact_url":"https://elsewhere.example"}');
  select external_contact_url is null into v_ok from public.event_photos where batch_id = v_b3;
  v_log := v_log || format(E'\n%s 04 Pelikat photos never store a link', case when v_ok then 'ok  ' else 'FAIL' end);

  perform public.enqueue_photo_batch(v_b4, v_ev, v_org, v_org_user, 'upload', null, array[v_pre || '/b4/a.jpg'],
    '{"type":"third_party","name":"Snap","contact_url":"https://wa.me/60123456789"}');

  -- The claim takes the 50 oldest queued items of every event: put these first.
  -- Any other item it claims is queued again by the rollback.
  update public.photo_batch_items set created_at = '-infinity' where event_id = v_ev;
  select string_agg(c.owner_type || '=' || coalesce(c.contact_url, '-'), ' ' order by c.owner_type, c.contact_url nulls last),
         bool_and(c.event_slug is not null and c.event_slug = v_slug)
    into v_s, v_ok from public.claim_photo_batch_items(50) c where c.event_id = v_ev;
  v_log := v_log || format(E'\n%s 05 claim returns link + event slug: %s',
    case when v_ok and v_s = 'organizer=https://larian.example/photos organizer=- pelikat=- third_party=https://wa.me/60123456789' then 'ok  ' else 'FAIL' end, v_s);

  begin update public.event_photos set external_contact_note = 'x' where batch_id = v_b1;
    v_log := v_log || E'\nFAIL 06 organizer note accepted';
  exception when check_violation then v_log := v_log || E'\nok   06 organizer photos can''t carry a note';
  end;

  perform public.photo_set_watermark(id, 'ready', event_id::text || '/' || id::text || '.jpg', 2048, 1365)
    from public.event_photos where event_id = v_ev;
  insert into public.photo_tags (event_id, organizer_id, runner_id, storage_path, bib_number, confidence, status)
    select v_ev, v_org, v_runner, ep.storage_path, 'T104-1', 0.99, 'auto' from public.event_photos ep where ep.event_id = v_ev;

  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_runner_user)::text, true);
  set local role authenticated;
  v_j := public.runner_event_gallery(v_ev);
  select count(*), string_agg(p->>'contact_url', ' ' order by p->>'contact_url') into v_n, v_s from jsonb_array_elements(v_j->'photos') p;
  v_log := v_log || format(E'\n%s 07 gallery shows only links that were entered: %s photos, %s',
    case when v_n = 4 and v_s = 'https://larian.example/photos https://wa.me/60123456789' then 'ok  ' else 'FAIL' end, v_n, v_s);

  begin perform public.claim_photo_batch_items(1);
    v_log := v_log || E'\nFAIL 08 a runner can claim queue items';
  exception when insufficient_privilege then v_log := v_log || E'\nok   08 claim stays service-role only';
  end;

  raise exception '%', v_log;
end;
$test$;
