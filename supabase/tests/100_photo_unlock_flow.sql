-- ============================================================================
-- Migration 100 flow test: photo ownership, watermark state, storage policies,
-- HD pricing pools, purchases, confirm_payment fee snapshots, credits, the
-- "all my photos" pack, HD download entitlement, photo_sales payouts.
--
-- Self-contained (own users, organizers, events, registrations). Run in the
-- Supabase SQL editor (or execute_sql with write access) AFTER 100 is applied.
-- One DO block that ends with RAISE EXCEPTION, so everything is rolled back.
-- The exception message is the report: every line starts with "ok" or "FAIL".
-- generate_ready_payouts() also batches any real eligible payments; that is
-- rolled back with the rest.
-- ============================================================================

do $test$
declare
  v_log text := '';
  v_org_a uuid; v_org_b uuid;
  v_org_a_user uuid := gen_random_uuid();
  v_org_b_user uuid := gen_random_uuid();
  v_admin_user uuid := gen_random_uuid();
  v_u1 uuid := gen_random_uuid(); v_u2 uuid := gen_random_uuid(); v_u3 uuid := gen_random_uuid();
  v_r1 uuid; v_r2 uuid; v_r3 uuid;
  v_ev uuid; v_ev_virtual uuid;
  v_b1 uuid := gen_random_uuid(); v_b2 uuid := gen_random_uuid(); v_b3 uuid := gen_random_uuid();
  v_b4 uuid := gen_random_uuid(); v_b5 uuid := gen_random_uuid();
  v_pre text;
  v_p1 uuid; v_p2 uuid; v_p3 uuid; v_p4 uuid; v_p5 uuid; v_t1 uuid; v_k1 uuid;
  v_pack3 uuid; v_all uuid;
  v_pur1 uuid; v_pur2 uuid; v_pur3 uuid; v_pur4 uuid;
  v_pay uuid; v_pay_k uuid; v_pay_all uuid;
  r record;
  v_n int; v_i int; v_s text; v_ok boolean; v_j jsonb; v_num numeric;
begin
  -- ── setup (session owner) ────────────────────────────────────────────────
  -- race-photos was created in the dashboard; local harnesses lack it.
  insert into storage.buckets (id, name, public) values ('race-photos', 'race-photos', false) on conflict (id) do nothing;
  insert into auth.users (id, email, raw_app_meta_data) values
    (v_org_a_user, 'org-a-100@test.local', '{}'), (v_org_b_user, 'org-b-100@test.local', '{}'),
    (v_admin_user, 'admin-100@test.local', '{"role":"admin"}'),
    (v_u1, 'r1-100@test.local', '{}'), (v_u2, 'r2-100@test.local', '{}'), (v_u3, 'r3-100@test.local', '{}');
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u1, 'Runner One', true) returning id into v_r1;
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u2, 'Runner Two', true) returning id into v_r2;
  insert into public.runner_profiles (user_id, full_name, pdpa_agreed) values (v_u3, 'Runner Three', true) returning id into v_r3;

  insert into public.organizers (name, slug, contact_email, is_active)
    values ('TEST100 Org A', 'test100-a', 'a100@test.local', true) returning id into v_org_a;
  insert into public.organizers (name, slug, contact_email, is_active)
    values ('TEST100 Org B', 'test100-b', 'b100@test.local', true) returning id into v_org_b;

  insert into public.events (organizer_id, name, event_date, status) values (v_org_a, 'TEST100 Run', current_date - 3, 'closed') returning id into v_ev;
  insert into public.events (organizer_id, name, event_date, status, event_type) values (v_org_a, 'TEST100 Virtual', current_date - 3, 'closed', 'virtual') returning id into v_ev_virtual;

  insert into public.registrations (runner_id, event_id, organizer_id, bib_number, payment_status) values (v_r1, v_ev, v_org_a, 'T100-1', 'paid');
  insert into public.registrations (runner_id, event_id, organizer_id, bib_number, payment_status) values (v_r2, v_ev, v_org_a, 'T100-2', 'paid');

  v_pre := v_org_a_user::text || '/' || v_ev::text;

  -- ── enqueue with owners (service role) ───────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;

  perform public.enqueue_photo_batch(v_b1, v_ev, v_org_a, v_org_a_user, 'upload', null,
    array[v_pre || '/b1/p1.jpg', v_pre || '/b1/p2.jpg', v_pre || '/b1/p3.jpg', v_pre || '/b1/p4.jpg', v_pre || '/b1/p4.jpg'], null);
  select owner_type || '/' || owner_name || '/' || total into v_s from public.photo_batches where id = v_b1;
  select count(*) into v_n from public.event_photos where batch_id = v_b1 and owner_type = 'organizer' and owner_name = 'TEST100 Org A' and original_path = storage_path;
  v_log := v_log || format(E'\n%s 01 organizer batch: %s, photos=%s', case when v_s = 'organizer/TEST100 Org A/4' and v_n = 4 then 'ok  ' else 'FAIL' end, v_s, v_n);

  begin perform public.enqueue_photo_batch(v_b2, v_ev, v_org_a, v_org_a_user, 'upload', null, array[v_pre || '/b2/t1.jpg'],
      '{"type":"third_party","name":"Snap Studio"}');
    v_log := v_log || E'\nFAIL 02 third party without contact accepted';
  exception when others then v_log := v_log || format(E'\n%s 02 third party needs contact: %s', case when sqlerrm like '%contact link or instructions%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  begin perform public.enqueue_photo_batch(v_b2, v_ev, v_org_a, v_org_a_user, 'upload', null, array[v_pre || '/b2/t1.jpg'],
      '{"type":"third_party","name":"Snap Studio","contact_url":"http://insecure"}');
    v_log := v_log || E'\nFAIL 03 http contact accepted';
  exception when others then v_log := v_log || format(E'\n%s 03 contact link must be https: %s', case when sqlerrm like '%https://%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  perform public.enqueue_photo_batch(v_b2, v_ev, v_org_a, v_org_a_user, 'upload', null, array[v_pre || '/b2/t1.jpg'],
    '{"type":"third_party","name":"  Snap Studio ","contact_url":"https://wa.me/60123456789","contact_note":"WhatsApp us"}');
  select id into v_t1 from public.event_photos where batch_id = v_b2;
  select owner_name || '|' || external_contact_url into v_s from public.event_photos where id = v_t1;
  v_log := v_log || format(E'\n%s 04 third-party photo: %s', case when v_s = 'Snap Studio|https://wa.me/60123456789' then 'ok  ' else 'FAIL' end, v_s);

  begin perform public.enqueue_photo_batch(v_b3, v_ev, v_org_a, v_org_a_user, 'upload', null, array['x/k1.jpg'], '{"type":"pelikat"}');
    v_log := v_log || E'\nFAIL 05 organizer uploaded Pelikat-owned photos';
  exception when others then v_log := v_log || format(E'\n%s 05 Pelikat owner needs an admin uploader: %s', case when sqlerrm like '%Only Pelikat admins%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  perform public.enqueue_photo_batch(v_b3, v_ev, v_org_a, v_admin_user, 'upload', null,
    array[v_admin_user::text || '/' || v_ev::text || '/b3/k1.jpg'], '{"type":"pelikat","name":"ignored"}');
  select id into v_k1 from public.event_photos where batch_id = v_b3;
  select owner_type || '/' || owner_name into v_s from public.event_photos where id = v_k1;
  v_log := v_log || format(E'\n%s 06 Pelikat photo by admin: %s', case when v_s = 'pelikat/Pelikat' then 'ok  ' else 'FAIL' end, v_s);

  begin perform public.enqueue_photo_batch(v_b4, v_ev, v_org_b, v_org_a_user, 'upload', null, array['y/z.jpg'], null);
    v_log := v_log || E'\nFAIL 07 enqueue for another organizer''s event accepted';
  exception when others then v_log := v_log || format(E'\n%s 07 event must belong to the organizer: %s', case when sqlerrm like '%does not belong%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  select id into v_p1 from public.event_photos where storage_path = v_pre || '/b1/p1.jpg';
  select id into v_p2 from public.event_photos where storage_path = v_pre || '/b1/p2.jpg';
  select id into v_p3 from public.event_photos where storage_path = v_pre || '/b1/p3.jpg';
  select id into v_p4 from public.event_photos where storage_path = v_pre || '/b1/p4.jpg';

  -- claim returns the photo's owner for the worker
  select count(*) into v_n from public.claim_photo_batch_items(50) c where c.photo_id is not null and c.owner_name is not null;
  v_log := v_log || format(E'\n%s 08 claim returns photo + owner: %s items', case when v_n = 6 then 'ok  ' else 'FAIL' end, v_n);

  -- watermark states
  perform public.photo_set_watermark(id, 'ready', event_id::text || '/' || id::text || '.jpg', 2048, 1365)
    from public.event_photos where event_id = v_ev;
  select count(*) into v_n from public.event_photos where event_id = v_ev and watermark_status = 'ready';
  v_log := v_log || format(E'\n%s 09 watermarks ready: %s', case when v_n = 6 then 'ok  ' else 'FAIL' end, v_n);

  perform public.photo_set_watermark(v_p2, 'failed', null, null, null, 'boom');
  select watermark_status || '/' || watermark_error into v_s from public.event_photos where id = v_p2;
  v_log := v_log || format(E'\n%s 10 failed re-render keeps a ready photo visible: %s', case when v_s = 'ready/boom' then 'ok  ' else 'FAIL' end, v_s);

  begin perform public.photo_set_watermark(v_p1, 'purged');
    v_log := v_log || E'\nFAIL 11 organizer original purged';
  exception when others then v_log := v_log || format(E'\n%s 11 only third-party originals purge: %s', case when sqlerrm like '%third-party%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  perform public.photo_set_watermark(v_t1, 'purged');
  select original_path is null into v_ok from public.event_photos where id = v_t1;
  v_log := v_log || format(E'\n%s 12 third-party original purged: %s', case when v_ok then 'ok  ' else 'FAIL' end, v_ok);

  -- reprocess keeps the owner and picks up the purged third-party photo
  perform public.enqueue_photo_batch(v_b5, v_ev, v_org_a, v_org_a_user, 'reprocess', v_pre || '/b2', '{}',
    '{"type":"organizer"}');
  select count(*) into v_n from public.photo_batch_items where batch_id = v_b5;
  select owner_type into v_s from public.event_photos where id = v_t1;
  v_log := v_log || format(E'\n%s 13 reprocess finds purged photo, keeps owner: items=%s owner=%s', case when v_n = 1 and v_s = 'third_party' then 'ok  ' else 'FAIL' end, v_n, v_s);

  -- tags (as the worker would write them) and storage objects
  insert into public.photo_tags (event_id, organizer_id, storage_path, bib_number, registration_id, runner_id, confidence, status)
  select v_ev, v_org_a, ep.storage_path, 'T100-1', null, v_r1, 0.95,
         case when ep.id = v_p3 then 'review' else 'auto' end
    from public.event_photos ep where ep.event_id = v_ev;
  insert into public.photo_tags (event_id, organizer_id, storage_path, bib_number, runner_id, confidence, status)
  select v_ev, v_org_a, storage_path, 'T100-2', v_r2, 0.9, 'confirmed' from public.event_photos where id = v_p1;

  insert into storage.objects (bucket_id, name)
  select 'race-photos-watermarked', watermarked_path from public.event_photos where event_id = v_ev;
  insert into storage.objects (bucket_id, name)
  select 'race-photos', original_path from public.event_photos where event_id = v_ev and original_path is not null;
  reset role;

  -- ── runner reads ─────────────────────────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  set local role authenticated;

  v_j := public.runner_event_gallery(v_ev);
  v_log := v_log || format(E'\n%s 14 gallery: %s photos (review tag hidden)', case when jsonb_array_length(v_j->'photos') = 5 then 'ok  ' else 'FAIL' end, jsonb_array_length(v_j->'photos'));
  select count(*) into v_n from public.event_photos;
  v_log := v_log || format(E'\n%s 15 runner can''t select event_photos: %s', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  select count(*) into v_n from storage.objects where bucket_id = 'race-photos';
  v_log := v_log || format(E'\n%s 16 runner can''t read originals: %s', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  select count(*) into v_n from storage.objects where bucket_id = 'race-photos-watermarked';
  v_log := v_log || format(E'\n%s 17 runner reads own watermarked copies: %s', case when v_n = 5 then 'ok  ' else 'FAIL' end, v_n);
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_n from storage.objects where bucket_id = 'race-photos-watermarked';
  reset role;
  v_log := v_log || format(E'\n%s 18 runner two reads only their photo: %s', case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);

  -- runners can't upload originals any more
  perform set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin insert into storage.objects (bucket_id, name) values ('race-photos', v_u1::text || '/x/y.jpg');
    v_log := v_log || E'\nFAIL 19 runner uploaded to race-photos';
  exception when others then v_log := v_log || E'\nok   19 runner upload to race-photos blocked';
  end;
  reset role;

  -- ── organizers ───────────────────────────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_org_a_user, 'role', 'authenticated',
    'app_metadata', json_build_object('organizer_id', v_org_a))::text, true);
  set local role authenticated;
  select count(*) into v_n from public.event_photos;
  v_log := v_log || format(E'\n%s 20 organizer sees own event photos: %s', case when v_n = 6 then 'ok  ' else 'FAIL' end, v_n);
  select count(*) into v_n from storage.objects where bucket_id = 'race-photos-watermarked';
  v_log := v_log || format(E'\n%s 21 organizer reads event watermarks: %s', case when v_n = 6 then 'ok  ' else 'FAIL' end, v_n);

  v_j := public.photo_save_pricing(v_ev, 'organizer', 5.00,
    '[{"name":"3-photo pack","photo_count":3,"price":12},{"name":"All my photos","photo_count":null,"price":20}]');
  select id into v_pack3 from public.event_photo_bundles where event_id = v_ev and seller = 'organizer' and photo_count = 3;
  select id into v_all from public.event_photo_bundles where event_id = v_ev and seller = 'organizer' and photo_count is null;
  v_log := v_log || format(E'\n%s 22 organizer saves pricing: %s bundles', case when jsonb_array_length(v_j->'bundles') = 2 and v_pack3 is not null then 'ok  ' else 'FAIL' end, jsonb_array_length(v_j->'bundles'));

  -- re-save keeps ids, drops nothing physically
  perform public.photo_save_pricing(v_ev, 'organizer', 5.00, jsonb_build_array(
    jsonb_build_object('id', v_pack3, 'name', '3-photo pack', 'photo_count', 3, 'price', 12),
    jsonb_build_object('id', v_all, 'name', 'All my photos', 'photo_count', null, 'price', 20),
    jsonb_build_object('name', 'Old', 'photo_count', 5, 'price', 15, 'is_active', false)));
  select count(*) into v_n from public.event_photo_bundles where event_id = v_ev and seller = 'organizer' and is_active;
  v_log := v_log || format(E'\n%s 23 re-save keeps ids: active=%s', case when v_n = 2 then 'ok  ' else 'FAIL' end, v_n);

  begin perform public.photo_save_pricing(v_ev, 'pelikat', 8.00, '[]');
    v_log := v_log || E'\nFAIL 24 organizer priced the Pelikat pool';
  exception when others then v_log := v_log || format(E'\n%s 24 Pelikat pool is admin-only: %s', case when sqlerrm like '%Only Pelikat admins%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  begin perform public.photo_save_pricing(v_ev, 'organizer', 0.50, '[]');
    v_log := v_log || E'\nFAIL 25 RM 0.50 single price accepted';
  exception when others then v_log := v_log || format(E'\n%s 25 single price range: %s', case when sqlerrm like '%between RM 1%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  begin perform public.photo_save_pricing(v_ev, 'organizer', 5.00,
      '[{"name":"a","photo_count":2,"price":5},{"name":"b","photo_count":3,"price":5},{"name":"c","photo_count":4,"price":5},{"name":"d","photo_count":5,"price":5},{"name":"e","photo_count":6,"price":5},{"name":"f","photo_count":7,"price":5},{"name":"g","photo_count":8,"price":5}]');
    v_log := v_log || E'\nFAIL 26 seven active bundles accepted';
  exception when others then v_log := v_log || format(E'\n%s 26 at most 6 active bundles: %s', case when sqlerrm like '%At most 6%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  begin perform public.photo_save_pricing(v_ev_virtual, 'organizer', 5.00, '[]');
    v_log := v_log || E'\nFAIL 27 virtual event priced';
  exception when others then v_log := v_log || format(E'\n%s 27 virtual events rejected: %s', case when sqlerrm like '%Virtual%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', v_org_b_user, 'role', 'authenticated',
    'app_metadata', json_build_object('organizer_id', v_org_b))::text, true);
  set local role authenticated;
  select count(*) into v_n from public.event_photos;
  begin perform public.photo_save_pricing(v_ev, 'organizer', 9.00, '[]');
    v_ok := false;
  exception when others then v_ok := sqlerrm like '%your own events%';
  end;
  reset role;
  v_log := v_log || format(E'\n%s 28 organizer B: sees %s photos, can''t price A: %s', case when v_n = 0 and v_ok then 'ok  ' else 'FAIL' end, v_n, v_ok);

  perform set_config('request.jwt.claims', json_build_object('sub', v_admin_user, 'role', 'authenticated',
    'app_metadata', json_build_object('role', 'admin'))::text, true);
  set local role authenticated;
  perform public.photo_save_pricing(v_ev, 'pelikat', 8.00, '[{"name":"Pelikat pair","photo_count":2,"price":14}]');
  select count(*) into v_n from public.event_photos;
  select count(*) into v_i from public.photo_batches where event_id = v_ev;
  reset role;
  v_log := v_log || format(E'\n%s 29 admin prices Pelikat pool, sees %s photos, %s batches', case when v_n >= 6 and v_i >= 3 then 'ok  ' else 'FAIL' end, v_n, v_i);

  -- ── purchases ────────────────────────────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select * into r from public.photo_create_purchase(v_ev, 'organizer', null, array[v_p1]);
  v_pur1 := r.id;
  v_log := v_log || format(E'\n%s 30 single purchase: %s RM%s', case when r.amount = 5.00 and r.purchase_number like 'PP-%' then 'ok  ' else 'FAIL' end, r.purchase_number, r.amount);

  begin perform public.photo_create_purchase(v_ev, 'organizer', null, array[v_t1]);
    v_log := v_log || E'\nFAIL 31 third-party photo sold';
  exception when others then v_log := v_log || format(E'\n%s 31 third-party not for sale: %s', case when sqlerrm like '%can''t be unlocked%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  begin perform public.photo_create_purchase(v_ev, 'organizer', null, array[v_k1]);
    v_log := v_log || E'\nFAIL 32 Pelikat photo in the organizer pool';
  exception when others then v_log := v_log || format(E'\n%s 32 pools are separate: %s', case when sqlerrm like '%can''t be unlocked%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  begin perform public.photo_create_purchase(v_ev, 'organizer', null, array[v_p3]);
    v_log := v_log || E'\nFAIL 33 photo under review sold';
  exception when others then v_log := v_log || format(E'\n%s 33 review-tagged photo not sellable: %s', case when sqlerrm like '%can''t be unlocked%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  begin perform public.photo_create_purchase(v_ev, 'organizer', v_pack3, array[v_p1, v_p2, v_p4, v_k1]);
    v_log := v_log || E'\nFAIL 34 4 photos in a 3-pack';
  exception when others then v_log := v_log || format(E'\n%s 34 bundle size enforced: %s', case when sqlerrm like '%holds 3%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  select * into r from public.photo_create_purchase(v_ev, 'organizer', v_pack3, array[v_p1, v_p2]);
  v_pur2 := r.id;
  reset role;
  select status into v_s from public.photo_purchases where id = v_pur1;
  v_log := v_log || format(E'\n%s 35 3-pack RM%s replaces pending single (%s)', case when r.amount = 12.00 and v_s = 'cancelled' then 'ok  ' else 'FAIL' end, r.amount, v_s);

  perform set_config('request.jwt.claims', json_build_object('sub', v_u3, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin perform public.photo_create_purchase(v_ev, 'organizer', null, array[v_p1]);
    v_log := v_log || E'\nFAIL 36 unregistered runner bought';
  exception when others then v_log := v_log || format(E'\n%s 36 must be registered: %s', case when sqlerrm like '%not registered%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  reset role;

  -- ── payment (service role) ───────────────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  begin perform public.claim_payment_slot('photo_unlock', null, null, null, v_r1, 12, 'MYR', null, null);
    v_log := v_log || E'\nFAIL 37 photo_unlock claim without purchase';
  exception when others then v_log := v_log || format(E'\n%s 37 claim needs purchase id: %s', case when sqlerrm like '%photo purchase id%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;
  select * into r from public.claim_payment_slot('photo_unlock', null, null, null, v_r1, 12, 'MYR', null, v_pur2);
  update public.payments set provider_request_id = 'TEST100-PR1' where provider_request_id = r.provider_request_id;
  select * into r from public.claim_payment_slot('photo_unlock', null, null, null, v_r1, 12, 'MYR', null, v_pur2);
  v_log := v_log || format(E'\n%s 38 claim reuses the pending row: %s', case when r.provider_request_id = 'TEST100-PR1' and not r.is_reservation then 'ok  ' else 'FAIL' end, r.provider_request_id);

  v_pay := public.confirm_payment('TEST100-PR1', 'TEST100-CHARGE1', 'fpx');
  perform public.confirm_payment('TEST100-PR1', 'TEST100-CHARGE1', 'fpx');  -- webhook replay
  select format('%s/%s/%s/%s/%s', fee_pct_applied, platform_fee_amount, net_organizer_amount, settlement_status, organizer_id = v_org_a)
    into v_s from public.payments where id = v_pay;
  v_log := v_log || format(E'\n%s 39 organizer pool snapshot (5%% default): %s', case when v_s = '5.00/0.60/11.40/unsettled/t' then 'ok  ' else 'FAIL' end, v_s);
  select status || '/' || credits_used into v_s from public.photo_purchases where id = v_pur2;
  select count(*) into v_n from public.photo_unlocks where purchase_id = v_pur2;
  v_log := v_log || format(E'\n%s 40 purchase paid, preselected unlocked: %s unlocks=%s', case when v_s = 'paid/2' and v_n = 2 then 'ok  ' else 'FAIL' end, v_s, v_n);
  reset role;

  -- ── credits & HD ─────────────────────────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_j := public.runner_event_gallery(v_ev);
  select count(*) into v_n from jsonb_array_elements(v_j->'photos') x where (x->>'unlocked')::boolean;
  v_log := v_log || format(E'\n%s 41 gallery: unlocked=%s credits=%s', case when v_n = 2 and (v_j->'credits'->0->>'remaining')::int = 1 then 'ok  ' else 'FAIL' end, v_n, v_j->'credits');

  v_n := public.photo_redeem_credits(v_pur2, array[v_p1]);
  v_log := v_log || format(E'\n%s 42 redeeming an unlocked photo is free: left=%s', case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);
  v_n := public.photo_redeem_credits(v_pur2, array[v_p4]);
  v_log := v_log || format(E'\n%s 43 redeem one credit: left=%s', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  begin perform public.photo_redeem_credits(v_pur2, array[v_p3]);
    v_log := v_log || E'\nFAIL 44 redeemed an unsellable photo';
  exception when others then v_log := v_log || format(E'\n%s 44 redeem validates photos: %s', case when sqlerrm like '%can''t be unlocked%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  v_s := public.photo_hd_download_path(v_p1);
  v_log := v_log || format(E'\n%s 45 HD path for unlocked photo', case when v_s = v_pre || '/b1/p1.jpg' then 'ok  ' else 'FAIL' end);
  begin perform public.photo_hd_download_path(v_k1);
    v_log := v_log || E'\nFAIL 46 HD of a locked photo';
  exception when others then v_log := v_log || format(E'\n%s 46 locked photo refused: %s', case when sqlerrm like '%isn''t unlocked%' then 'ok  ' else 'FAIL' end, sqlerrm);
  end;

  -- Pelikat pool single
  select * into r from public.photo_create_purchase(v_ev, 'pelikat', null, array[v_k1]);
  v_pur3 := r.id;
  reset role;
  select count(*) into v_n from public.audit_log where action = 'photo_hd_downloaded' and target_id = v_p1;
  v_log := v_log || format(E'\n%s 47 HD download audited: %s', case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);

  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  select * into r from public.claim_payment_slot('photo_unlock', null, null, null, v_r1, 8, 'MYR', null, v_pur3);
  update public.payments set provider_request_id = 'TEST100-PR2' where provider_request_id = r.provider_request_id;
  v_pay_k := public.confirm_payment('TEST100-PR2', 'TEST100-CHARGE2', 'fpx');
  select format('%s/%s/%s/%s/%s', fee_pct_applied, platform_fee_amount, net_organizer_amount, settlement_status, organizer_id is null)
    into v_s from public.payments where id = v_pay_k;
  v_log := v_log || format(E'\n%s 48 Pelikat pool snapshot: %s', case when v_s = '100.00/8.00/0.00/not_applicable/t' then 'ok  ' else 'FAIL' end, v_s);
  reset role;

  -- "all my photos" pack for runner two, then a later match
  perform set_config('request.jwt.claims', json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select * into r from public.photo_create_purchase(v_ev, 'organizer', v_all, '{}');
  v_pur4 := r.id;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  select * into r from public.claim_payment_slot('photo_unlock', null, null, null, v_r2, 20, 'MYR', null, v_pur4);
  update public.payments set provider_request_id = 'TEST100-PR3' where provider_request_id = r.provider_request_id;
  v_pay_all := public.confirm_payment('TEST100-PR3', 'TEST100-CHARGE3', 'fpx');
  -- a photo matched to runner two after the purchase
  perform public.enqueue_photo_batch(gen_random_uuid(), v_ev, v_org_a, v_org_a_user, 'upload', null, array[v_pre || '/b6/p5.jpg'], null);
  select id into v_p5 from public.event_photos where storage_path = v_pre || '/b6/p5.jpg';
  perform public.photo_set_watermark(v_p5, 'ready', v_ev::text || '/' || v_p5::text || '.jpg', 100, 100);
  insert into public.photo_tags (event_id, organizer_id, storage_path, bib_number, runner_id, confidence, status)
  select v_ev, v_org_a, storage_path, 'T100-2', v_r2, 0.9, 'auto' from public.event_photos where id = v_p5;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_j := public.runner_event_gallery(v_ev);
  select count(*) into v_n from jsonb_array_elements(v_j->'photos') x where (x->>'unlocked')::boolean;
  v_ok := true;
  begin perform public.photo_create_purchase(v_ev, 'organizer', v_all, '{}'); v_ok := false;
  exception when others then v_ok := sqlerrm like '%already have all%';
  end;
  reset role;
  v_log := v_log || format(E'\n%s 49 all-pack covers later match: unlocked=%s, second pack refused=%s', case when v_n = 2 and v_ok then 'ok  ' else 'FAIL' end, v_n, v_ok);

  update public.payments set status = 'refunded' where id = v_pay_all;
  perform set_config('request.jwt.claims', json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_j := public.runner_event_gallery(v_ev);
  select count(*) into v_n from jsonb_array_elements(v_j->'photos') x where (x->>'unlocked')::boolean;
  reset role;
  v_log := v_log || format(E'\n%s 50 refunded all-pack stops unlocking: %s', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);

  -- ── payouts ──────────────────────────────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  perform public.generate_ready_payouts();
  select count(*) into v_n from public.payout_items where payment_id in (v_pay, v_pay_k, v_pay_all);
  v_log := v_log || format(E'\n%s 51 sales younger than 7 days not payable: %s', case when v_n = 0 then 'ok  ' else 'FAIL' end, v_n);
  reset role;

  update public.photo_purchases set paid_at = now() - interval '8 days' where id in (v_pur2, v_pur3, v_pur4);
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  perform public.generate_ready_payouts();
  select count(*), max(b.scope_type), max(b.net_payout) into v_n, v_s, v_num
    from public.payout_items pi join public.payout_batches b on b.id = pi.payout_batch_id
   where pi.payment_id in (v_pay, v_pay_k, v_pay_all);
  select settlement_status into v_s from public.payments where id = v_pay;
  v_log := v_log || format(E'\n%s 52 photo_sales payout: items=%s net=%s pay=%s', case when v_n = 1 and v_num = 11.40 and v_s = 'queued' then 'ok  ' else 'FAIL' end, v_n, v_num, v_s);
  select scope_type into v_s from public.payout_batches b join public.payout_items pi on pi.payout_batch_id = b.id where pi.payment_id = v_pay;
  reset role;
  v_log := v_log || format(E'\n%s 53 scope_type: %s', case when v_s = 'photo_sales' then 'ok  ' else 'FAIL' end, v_s);

  -- ── grants & bucket ──────────────────────────────────────────────────────
  v_log := v_log || format(E'\n%s 54 grants: anon gallery=%s auth set_watermark=%s auth enqueue=%s auth gallery=%s auth is_unlocked=%s',
    case when not has_function_privilege('anon', 'public.runner_event_gallery(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'public.photo_set_watermark(uuid, text, text, integer, integer, text)', 'execute')
          and not has_function_privilege('authenticated', 'public.enqueue_photo_batch(uuid, uuid, uuid, uuid, text, text, text[], jsonb)', 'execute')
          and has_function_privilege('authenticated', 'public.runner_event_gallery(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'public.photo_is_unlocked(uuid, uuid)', 'execute')
         then 'ok  ' else 'FAIL' end,
    has_function_privilege('anon', 'public.runner_event_gallery(uuid)', 'execute'),
    has_function_privilege('authenticated', 'public.photo_set_watermark(uuid, text, text, integer, integer, text)', 'execute'),
    has_function_privilege('authenticated', 'public.enqueue_photo_batch(uuid, uuid, uuid, uuid, text, text, text[], jsonb)', 'execute'),
    has_function_privilege('authenticated', 'public.runner_event_gallery(uuid)', 'execute'),
    has_function_privilege('authenticated', 'public.photo_is_unlocked(uuid, uuid)', 'execute'));
  select count(*) into v_n from storage.buckets where id = 'race-photos-watermarked' and not public;
  v_log := v_log || format(E'\n%s 55 private watermarked bucket: %s', case when v_n = 1 then 'ok  ' else 'FAIL' end, v_n);

  raise exception 'TEST REPORT 100 (all changes rolled back):%', v_log;
end
$test$;
