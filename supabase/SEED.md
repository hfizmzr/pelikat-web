# Seeding Runbook — pelikat-web

`supabase/seed.sql` is a comprehensive, **idempotent** seeder for the Pelikat
running-event platform (migrations 001–110). It seeds 3 admins, 5 organizers
(one per lifecycle state), 11 runners (10 completed + 1 intentionally
incomplete gate-locked demo), 11 events (past / active / future / draft ×
physical / virtual), 42 registrations, HitPay-only payments & webhooks (incl.
multi-seller `merch_checkout` splits & `photo_unlock` payments across `card`,
`fpx`, `duitnow`, and `touch_n_go`), payout batches, REPC kit collection,
scanner links & representative proof, the unified merch marketplace, GPS run
logs, streaks, badges, Track 5 photo batches/pricing/bundles/purchases/unlocks,
event broadcasts, notifications, and audit entries — with **fixed UUIDs** so
re-runs are **state-idempotent**: every insert/upsert converges to the same
dataset. A re-run is NOT an exact no-op — the seed.sql §9 `event_shirt_inventory`
upsert re-writes rows and therefore adds a few audit-trigger rows on every run
(see §5 "Known gaps & notes" → "Audit-trigger noise" for the source).

---

## 1. Green-light sequence (full reset + seed)

```bash
cd pelikat-web
supabase start          # boot the local stack (ports: db 54322, api 54321)
supabase db reset       # ⚠ DESTROYS ALL DATA — then applies migrations 001–083
                        #   (incl. the Event Themes 076–083 set) and
                        #   automatically runs supabase/seed.sql afterwards
```

> ⚠ `supabase db reset` **drops and recreates the database**. Only run it on
> explicit go-ahead. The seed file itself is purely additive — the destruction
> comes from the reset, never from the seed.

## 2. Seed-only re-run (idempotent top-up, no data loss)

```bash
psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/seed.sql
```

Safe against an already-seeded database: every insert uses fixed UUIDs with
`on conflict do nothing` (targeted upserts for `event_shirt_inventory`,
`runner_streaks`, `platform_settings`, **`theme_presets`** (§5.1), the three
**`auth.users`** rows-blocks §2, which now CONVERGE the 19 accounts onto the
fixed password below, and the **`runner_profiles`** §7 completed-runners block,
which converges the demo `ic_encrypted` sentinel). Must run as the `postgres`
superuser (bypasses RLS — `payments` / `webhook_events` are FORCE-RLS'd; also
the only writer the migration-070 IC guard lets write `ic_encrypted`).

## Cloud A2 variant (hosted project ugexrrslijmwtieevjbs — PRESERVES your personal admin logins)

On 2026-10-20 a wipe-and-seed was executed against the **hosted cloud project**
`ugexrrslijmwtieevjbs` to bring its data in line with this seeder. What was run,
in a single transaction: `begin; set local role postgres;` → `TRUNCATE` all 20
public tables (`RESTRICT`) → `delete from auth.users where id <> <two preserved
admin uuids>` (identities/sessions cascade) → `set local role postgres; \i supabase/seed.sql`
→ verification batch → a 17-identity corrective (`provider_id` forced to the user
UUID / `identity_data.sub`, after GoTrue's UNIQUE `(provider_id, provider)` index
was found to skip conflicting rows) → verify `identities_total = 20`,
`unloggable_seed_users = 0`, all seed-matrix counts **PASS**. Purpose: restore the
full seed matrix while preserving the `hafizisamzar@gmail.com` /
`abdul.hafiz170022@gmail.com` Google admin logins and all 153 storage blobs.
⚠ This documents WHAT WAS RUN, not a command to run blindly — what gets wiped
depends entirely on which users you choose to preserve per run, and a backup
(`supabase db dump` / REST export) **must exist first**. Full staged block
preserved in the @db-specialist orchestrator session of 2026-10-20.

## 3. Credentials

Password for **every** seeded account: **`Pelikat-Dev-2026!`**

> Context: all `@pelikat.test` accounts are **synthetic academic FYP demo
> fixtures** on a non-production dev project; all real admin access uses
> Google OAuth (the `@gmail.com` admin logins have no password).

> **Credential handling — STANDING RULE (no rotation).** `Pelikat-Dev-2026!` is
> the **permanent, fixed** password for ALL 19 seeded `@pelikat.test` accounts
> (3 admins + 5 organizers + 11 runners) — on **local** environments seeded by
> `supabase db reset` + `supabase/seed.sql` AND on the hosted cloud project
> (`ugexrrslijmwtieevjbs`). It is published here BY DESIGN so any dev/QA can
> log in without hunting for a secret; these are dummy accounts on a dev
> dataset — do NOT treat them as production credentials. This password MUST
> NOT be rotated after QA/smoke sessions anymore (the old
> rotate-after-use policy is retired). It was set uniformly on 2026-10-30 via
> a targeted SQL update (`auth.users` `crypt('Pelikat-Dev-2026!', gen_salt('bf',
> 10))`), replacing the previous per-session rotation workflow. The preserved
> `@gmail.com` Google admin logins (`hafizisamzar@gmail.com`,
> `abdul.hafiz170022@gmail.com`) remain OAuth-only and are NOT affected. The
> 19 seeded accounts also stay converged on this password: the seed.sql §2
> auth.users blocks now use a targeted upsert, so a seed-only re-run re-locks
> the password if anything drifted.

### Dummy Account Quick-Login Cheat Sheet (fixed password for every row: `Pelikat-Dev-2026!`)

| Email                          | Role      | Name (display / organizer / runner) |
|--------------------------------|-----------|-------------------------------------|
| admin1@pelikat.test            | Admin     | Pelikat Admin Satu                  |
| admin2@pelikat.test            | Admin     | Pelikat Admin Dua                   |
| admin3@pelikat.test            | Admin     | Pelikat Admin Tiga                  |
| klcityrunners@pelikat.test     | Organizer | KL City Runners                     |
| penangpacers@pelikat.test      | Organizer | Penang Pacers                       |
| jbultras@pelikat.test          | Organizer | JB Ultras                           |
| borneotrailcrew@pelikat.test   | Organizer | Borneo Trail Crew                   |
| putrajayastriders@pelikat.test | Organizer | Putrajaya Striders                  |
| runner1@pelikat.test           | Runner    | Adam Faizal bin Harun               |
| runner2@pelikat.test           | Runner    | Nurul Aisyah binti Zulkifli         |
| runner3@pelikat.test           | Runner    | Tan Wei Ming                        |
| runner4@pelikat.test           | Runner    | Priya Darshini                      |
| runner5@pelikat.test           | Runner    | Muhammad Hafiz bin Roslan           |
| runner6@pelikat.test           | Runner    | Lim Siew Ling                       |
| runner7@pelikat.test           | Runner    | Ahmad Zulkarnain bin Omar           |
| runner8@pelikat.test           | Runner    | Chloe Wong Mei Ling                 |
| runner9@pelikat.test           | Runner    | Gopal Krishnan                      |
| runner10@pelikat.test          | Runner    | Farah Nadia binti Ahmad             |
| runner11@pelikat.test          | Runner    | Nadia Iman binti Mahmud — INCOMPLETE profile demo, gate-locked |

### Admins (`raw_app_meta_data: {"role":"admin"}`)

| Email               | Name               |
|---------------------|--------------------|
| admin1@pelikat.test | Pelikat Admin Satu |
| admin2@pelikat.test | Pelikat Admin Dua  |
| admin3@pelikat.test | Pelikat Admin Tiga |

### Organizers (`{"role":"organizer","organizer_id":"<organizers.id>"}`)

| Email                        | Password          | Organizer           | State                                          |
|------------------------------|-------------------|---------------------|------------------------------------------------|
| klcityrunners@pelikat.test   | Pelikat-Dev-2026! | KL City Runners     | active, approved, subscription paid (+155 d)    |
| penangpacers@pelikat.test    | Pelikat-Dev-2026! | Penang Pacers       | active, approved, subscription expires in 12 d  |
| jbultras@pelikat.test        | Pelikat-Dev-2026! | JB Ultras           | **pending approval** (approved_at NULL)         |
| borneotrailcrew@pelikat.test | Pelikat-Dev-2026! | Borneo Trail Crew   | **rejected** (rejected_at set, inactive)        |
| putrajayastriders@pelikat.test | Pelikat-Dev-2026! | Putrajaya Striders | **inactive** — lapsed subscription (65 d ago)   |

### Runners (`{"role":"runner"}`, 10 complete runner_profiles + 1 gate-locked demo)

| Email                 | Name                        | Gender / Size | Notes                          |
|-----------------------|-----------------------------|---------------|--------------------------------|
| runner1@pelikat.test  | Adam Faizal bin Harun       | M / M         | heavy activity: 2 events + streaks |
| runner2@pelikat.test  | Nurul Aisyah binti Zulkifli | F / S         | 6 registrations across events  |
| runner3@pelikat.test  | Tan Wei Ming                | M / L         | 100% on virtual 60K            |
| runner4@pelikat.test  | Priya Darshini              | F / XS        | pending JB registration        |
| runner5@pelikat.test  | Muhammad Hafiz bin Roslan   | M / XL        | 3-day streak                   |
| runner6@pelikat.test  | Lim Siew Ling               | F / XXL       | refunded KL registration       |
| runner7@pelikat.test  | Ahmad Zulkarnain bin Omar   | M / M         | claimed VIP comp on E3         |
| runner8@pelikat.test  | Chloe Wong Mei Ling         | F / S         | virtual finisher + merch buyer |
| runner9@pelikat.test  | Gopal Krishnan              | M / M         | 6-day run streak, pending merch order |
| runner10@pelikat.test | Farah Nadia binti Ahmad     | F / M         | free kids-category entry       |
| runner11@pelikat.test | Nadia Iman binti Mahmud     | — / —         | **INCOMPLETE profile demo — gate-locked** (name pre-filled only; banner: dob, gender, phone, PDPA, IC) |

All 10 seeded runner1–runner10 have DOB, phone, emergency contact and
`pdpa_agreed = true`. Each also carries a **demo-only fake `ic_encrypted`
sentinel** — a shape-valid AES-GCM v2 envelope (fake filler, per-runner
distinct, never decrypted at runtime: the profile gate / IC pipeline only
check non-null) — so the runner profile gate passes. `ic_document_*` stay
NULL **by design**: no `.enc` storage objects are seeded, so a seeded
`ic_document_path` would break the ic-doc proxy flow. **runner11 is
incomplete on purpose**: its profile row has `full_name` only, so the gate
stays closed with the pre-filled name and "Still needed: date of birth,
gender, phone number, PDPA consent, IC/passport" — a realistic mid-completion
login for QA.

## 4. What is seeded (counts per table)

| Table                  | Rows | Highlights                                                              |
|------------------------|------|-------------------------------------------------------------------------|
| storage.buckets        | 11   | race-photos, race-photos-watermarked, repc-proxy-proofs, certificates, receipts, photo-gallery, avatars, ic-documents, merch-images, run-cards, event-themes |
| auth.users / identities| 19   | 3 admin + 5 organizer + 11 runner, email-confirmed; fixed non-rotating password `Pelikat-Dev-2026!` (§3 standing rule) |
| organizers             | 5    | one per lifecycle state (active / expiring / pending / rejected / inactive) with T&C + bank details |
| events                 | 11   | 2 past (closed; 1 physical with results published, 1 virtual) · 4 active (2 physical, 2 virtual) · 4 future published (2 physical, 2 virtual) · 1 draft physical — dates via `now()::date` arithmetic; published/closed rows auto-slugged by migration 077/080 |
| theme_presets          | 6    | system presets per migrations 079+081 (Pelikat Classic, Wizard Academy, Hidden Village, Galaxy Runner, Sunset Marathon, Batik Heritage) with full tokens incl. Google-Fonts woff2 typography; sample assignments: E1 → Batik Heritage, E3 → Hidden Village (E5 stays un-themed) |
| race_categories        | 20   | paid HitPay tiers, early-bird vs standard (shared prefix, offset bib_start), free/RM0, VIP, pacer, and draft relay category |
| runner_profiles        | 11   | XS–XXL sizes, genders, DOB, emergency contacts, pdpa_agreed — 10 complete rows carry a demo-only fake `ic_encrypted` sentinel; runner11 is partial (name only) and gate-locked by design |
| registrations          | 42   | paid+completed payments+bib · pending+pending payment+bib NULL · waived (free + comps) · 1 refunded · runner/pacer/vip roles · claimed & unclaimed comps |
| event_shirt_inventory  | 12   | 6 sizes × E1 + E3, upserted on (event_id,size); claimed_qty consistent with collections |
| payments               | 42   | HitPay-only (zero `mock`): 29 registration `completed`, 2 `pending`, 1 `refunded`, 3 legacy merch, 1 `merch_checkout` parent + 2 `split` merch children, 3 `photo_unlock`, 1 `organizer_subscription` — covers `card`, `fpx`, `duitnow`, `touch_n_go` |
| webhook_events         | 3    | succeeded ×2, refunded ×1, unique payload hashes                        |
| payout_batches / items | 2 / 10 | Batch 1 disbursed (`DUITNOW-SEED-E1-001`), Batch 2 ready for manual bank transfer |
| repc_consent_codes     | 4    | used (×2), expired-unused, **active-unused** (`PUTRAJAYA-002`, testable proxy check-in) |
| repc_scanner_tokens    | 3    | active (E3 Booth 1), revoked (E3 Booth 2), expired (E1 Gate A)          |
| repc_collections       | 9    | self + `proxy_consent` + `proxy_qr_proof` (PDPA 30-day purged proofs)   |
| merch_products         | 9    | 5 legacy event products + 4 Track 3 unified marketplace products (2 store-wide `delivery`, 2 event `both`) |
| merch_variants         | 20   | healthy / LOW below threshold / SOLD OUT (0)                            |
| merch_checkouts        | 2    | `PC-SEED001` (paid multi-seller split), `PC-SEED002` (pending, `expires_at NULL` so `pg_cron` preserves it) |
| merch_orders           | 10   | all 7 statuses: pending, confirmed, ready, collected, shipped, delivered, cancelled |
| merch_order_items      | 11   | snapshot columns `product_name` / `variant_label` populated             |
| run_logs               | 40   | virtual progress + generic runs; 2 recent runs carry `gps_data` routes for the Run Share Card & map |
| runner_streaks         | 6    | fixed up after the trigger collapses historical logs                    |
| runner_badges          | 13   | `finisher_e_cert` entitlements, VIP + milestone badges                  |
| photo_batches / items  | 4 / 12 | E1 organizer (×2), Pelikat pool, third-party photographer (`ShutterSprint MY`) |
| event_photos           | 12   | 8 organizer (incl. `external_contact_url` per migration 104), 2 `pelikat`, 2 `third_party` |
| photo_tags             | 12   | all 4 statuses (auto / review / discarded / confirmed) across all 3 owner types |
| event_photo_pricing    | 3    | E1 organizer (RM 12), E1 pelikat (RM 15), E3 organizer (RM 10)          |
| event_photo_bundles    | 3    | E1 organizer (`3-Photo Pack`, `All My Photos`), E1 pelikat (`All Pelikat Photos`) |
| photo_purchases / unlocks | 3 / 2 | runner2 & runner3 paid single/all unlocks (runner1 stays locked for E2E/demo checkout) |
| event_broadcasts       | 2    | E1 thank-you & E3 REPC reminder                                         |
| notifications          | 8+   | broadcasts (read/unread) + `results_published` + trigger rows marked `sent`/`no_device` |
| audit_log              | 19+  | explicit business events (incl. `merch_checkout_payment_confirmed`, `photo_unlock_payment`, `repc_scanner_token_created`, `event_broadcast_sent`) + trigger rows |
| platform_settings      | 9    | platform config + Track 2 default commission rates (5%)                 |

## 5. Known gaps & notes

- **Promo codes / vouchers have NO schema** anywhere in migrations 001–083 —
  nothing is faked; needs a schema decision first.
- **Official physical race results have NO table** — only the
  `events.results_published` gate exists. Physical "results" are represented by
  registrations + bibs + check-ins; virtual results come from the
  run_logs-driven `leaderboard_virtual` view.
- **Audit-trigger noise**: migration 032 attaches `audit.log_change()` to 11
  tables, so every seeded row auto-writes an `INSERT <table>` audit row. This
  is accepted noise. Re-runs do **not** duplicate it (conflicting inserts are
  skipped before triggers fire) — except the §9 `event_shirt_inventory` upsert
  and the two §5.1 theme-assignment UPDATEs on `events`, which re-write rows and
  add a few noise entries each run. Timestamp rewrites are similar non-no-op
  churn each run: the §5.1 `theme_presets` upsert always bumps `updated_at`,
  and the §2 auth.users upserts re-set `email_confirmed_at`/`updated_at` with
  fresh `now()`. Harmless.
- **Photos are placeholders**: `photo_tags.storage_path` values exist under
  `race-photos/`, but no `storage.objects` rows are created — gallery signed
  URLs will 404 until real photos are uploaded.
- **Merch image paths** (`image_path`) are placeholders too — upload real
  images to the `merch-images` bucket to see them render.
- **Bib format** mimics `allocate_bib()` exactly:
  `bib_prefix || lpad(seq, digits(bib_start + max_slots - 1), '0')`, unique per
  event. Virtual registrations have `bib_number IS NULL`.

## 6. Legacy files

The files in `supabase/seeds/` (`merch_hub_demo.sql`, `merch_store_demo.sql`,
`transfer_event_organizer.sql`) are **standalone demo one-offs** for the old
demo data. They are **not** part of `supabase db reset` and not needed after
this seeder — left untouched for reference.
