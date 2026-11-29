# Run Share Card Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a tracked virtual run, let the runner open a Strava-style transparent share card (Distance / Pace / Time + their actual GPS route drawn in primary teal) and download/share it; the card PNG is auto-saved to storage when the run log is saved.

**Architecture:** Client-side `<canvas>` 2D rendering (no MapLibre capture — WebGL canvas can't be rasterized reliably). A pure drawing/geometry lib renders a 1080×1350 transparent PNG from the run's stored stats + `gps_data`; a small client component wraps button + preview dialog + download/share (reusing the `bib-action-buttons.tsx` canvas→toDataURL→navigator.share pattern). Auto-save uploads the PNG to a new public `run-cards` storage bucket after each successful `log_run` with GPS data.

**Tech Stack:** Next.js client components, Canvas 2D API, Supabase Storage (new `run-cards` bucket), Tailwind primary token, vitest.

**Spec:** this document + conversation 2026-11-21: transparent card, stats = Distance/Pace/Time, center graphic = the runner's route (not Strava logo), route drawn in primary color, button on the run log page below the route, image saved after each run log.

## Global Constraints

- Canvas size 1080×1350 px (4:5 portrait), transparent background (`clearRect` only — NO fill).
- Colors: stats text white `#ffffff`; route polyline = app primary teal `oklch(0.51 0.16 190)` ≈ `#199a9d` — read from CSS var `--color-primary` at runtime, fallback `#199a9d`.
- No new npm dependencies (canvas is native; no satori/html2canvas).
- Uploads are non-blocking: auto-save failure must never fail or delay the run-log save UX.
- Bucket: `run-cards`, public read, PNG only, 5 MB limit, path `<runnerId>/<runLogId>.png` (upsert).
- Everything client-side via supabase-js — run logs never touch pelikat-api/Django.
- Next migration number: check `supabase/migrations/` for the current highest (069 known as of 2026-11-21) and use the next free number.

## Review Focus

- Manual-entry runs (no `gps_data`): card must render stats-only, no crash, no empty route box. → pinned in Task 2 test.
- `gps_data` with < 2 points (watch glitch): route drawing must skip gracefully. → Task 2 test.
- GPS track that is a single point repeated / zero movement: polyline bounds computation must not divide by zero. → Task 2 test.
- Long runs with thousands of GPS points: rendering must downsample, not iterate raw array for strokes. → Task 2 test.
- Anonymous/no-runner-profile context: share button must not render if runner id unavailable for auto-save. → Task 4 step.

---

### Task 1: `run-cards` storage bucket migration (@db-specialist)

**Files:**
- Create: `pelikat-web/supabase/migrations/<next>_create_run_cards_bucket.sql`

**Interfaces:**
- Produces: public storage bucket `run-cards` (PNG, 5 MB) + storage RLS: authenticated users may INSERT only into their own `<auth.uid>/` folder prefix; public SELECT (read) via public bucket flag.

- [ ] **Step 1: Write migration** — insert bucket row (`run-cards`, public true, `image/png`, 5 MB file-size limit) following the pattern of `026/027` (`race-photos`) or `069` (`avatars`); add storage policy: INSERT allowed when `(storage.foldername(name))[1] = auth.uid::text`, file size ≤ 5 MB, mimetype `image/png`. Public bucket flag gives anonymous read.
- [ ] **Step 2: Validate** — SQL syntax check (`supabase db lint` unavailable in env → manual review + compare against existing bucket migrations).
- [ ] **Step 3: Commit** — `git commit` (migration files are NOT gitignored).

### Task 2: Card geometry + rendering lib (@developer)

**Files:**
- Create: `pelikat-web/src/lib/run-card.ts`
- Test: `pelikat-web/tests/lib/run-card.test.ts`

**Interfaces:**
- Consumes: `GpsPoint { lat: number; lon: number; ts: number }` (same shape as `runner-tracker.tsx:7-11` / `run_logs.gps_data` jsonb).
- Produces:
  - `formatDistance(distanceKm: number): string` → `"5.02 km"` (2dp)
  - `formatPace(paceMinKm: number): string` → `"5:18 /km"` (mm:ss, floor seconds)
  - `formatDuration(durationSec: number): string` → `"26m 35s"`, `"1h 05m 23s"` when ≥ 1h
  - `simplifyPoints(points: GpsPoint[], maxPoints?: number /* default 200 */): GpsPoint[]` — even-index downsample; returns input unchanged if ≤ maxPoints
  - `polylineBounds(points: GpsPoint[]): { minLat, maxLat, minLon, maxLon } | null` — null when < 2 distinct points or zero-extent
  - `drawRunCard(canvas: HTMLCanvasElement, input: RunCardInput): void` where `RunCardInput = { distanceKm: number; durationSec: number; paceMinKm: number; gpsPoints?: GpsPoint[]; primaryColor: string }` — clears canvas (transparent), draws the three stat blocks (labels "Distance"/"Pace"/"Time" small semi-bold white; values large bold white) in upper half per screenshot layout, then route polyline in lower half (line width ~20 px, round cap/join, `primaryColor`, fitted to bounds with 80 px padding, lat/lon aspect-corrected via cos(mean lat)); skips route silently when bounds null
  - `cardToBlob(canvas: HTMLCanvasElement): Promise<Blob>` — `canvas.toBlob('image/png')`, rejects on null
  - `uploadRunCard(runnerId: string, runLogId: string, blob: Blob): Promise<void>` — supabase storage upload to `run-cards/<runnerId>/<runLogId>.png` with `upsert: true, contentType: 'image/png'`

- [ ] **Step 1: Write failing tests** — formatting (26m35s / 1h05m23s / 5:18 /km), simplify (300→200, ≤200 unchanged, <2 → empty), bounds (null for single point, null for zero-extent, correct values otherwise).
- [ ] **Step 2: Run** `pnpm vitest run tests/lib/run-card.test.ts` → FAIL (module not found).
- [ ] **Step 3: Implement** the lib. Canvas drawing verified via jsdom-agnostic unit tests for the pure parts only (formatting/geometry); `drawRunCard` correctness pinned by a smoke test asserting it does not throw with 0 and 2+ points on a stubbed 2D context.
- [ ] **Step 4: Run** full file → PASS.
- [ ] **Step 5: Commit** `feat(gamification): run-card geometry + canvas rendering lib`.

### Task 3: Share-card button + preview dialog (@developer)

**Files:**
- Create: `pelikat-web/src/components/gamification/run-share-card.tsx` (client component)
- Test: `pelikat-web/tests/ui/run-share-card.test.tsx`

**Interfaces:**
- Consumes: `drawRunCard` / `cardToBlob` (Task 2); Dialog + Button components from `src/components/ui/` (existing); primary color via `getComputedStyle(document.documentElement).getPropertyValue('--color-primary')` fallback `#199a9d`.
- Produces: `<RunShareCard distanceKm={number} durationSec={number} paceMinKm={number} gpsPoints?: GpsPoint[] />` — renders a Button (icon + label "View share card"); opens a Dialog containing the live canvas render (rendered on open) + two actions: "Download" (`a[download]=run-card-<runLogId?date>.png` via toDataURL) and "Share" (`navigator.share` with File, clipboard/dataURL fallback — pattern from `bib-action-buttons.tsx:92-108`).

- [ ] **Step 1: Write failing component test** — button renders; dialog opens and calls `drawRunCard` (assert via mock); Download button present; manual-entry (no gpsPoints) still renders stats-only card without error.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** component.
- [ ] **Step 4: Run** → PASS; also `pnpm vitest run` whole suite green.
- [ ] **Step 5: Commit** `feat(gamification): run share card preview dialog`.

### Task 4: Wire into run-log page (@developer)

**Files:**
- Modify: `pelikat-web/src/app/runner/run-log/page.tsx` (route card section ~:258-268; history list ~:404-449; save flow ~:162-194)

**Interfaces:**
- Consumes: `RunShareCard` (Task 3), `uploadRunCard` + `drawRunCard`/`cardToBlob` (Task 2), existing `log_run` RPC result row (has `id`, `distance_km`, `duration_sec`, `pace_min_km`, `gps_data`).
- Produces: (a) `<RunShareCard>` under the "Your last route" card after a tracked save (only when `gpsTrackDataRef` has points); (b) `<RunShareCard>` in each history row that has non-empty `gps_data`; (c) after successful `log_run` with GPS points: fire-and-forget generate + `uploadRunCard` (runner id from the existing profile fetch on this page) — failures logged to console only.

- [ ] **Step 1: Write failing test** — post-save state renders share button when gps data present; history row without `gps_data` renders no button.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** wiring + fire-and-forget auto-save.
- [ ] **Step 4: Run** `pnpm vitest run` full suite + `npx tsc --noEmit` → PASS.
- [ ] **Step 5: Verify live** on dev :3000 (hot reload active): complete a short tracked run → route card shows → button opens dialog → PNG downloads with transparent bg + teal route.
- [ ] **Step 6: Commit** `feat(gamification): share card on run log + auto-save to storage`.

### Task 5: Review + docs

- [x] **Step 1:** @reviewer full pass on the branch diff for this feature.
- [x] **Step 2:** Append a short section to `docs/superpowers/plans/2026-11-21-run-share-card.md` (or README gamification note if one exists) describing the bucket, auto-save behavior, and on-demand regeneration. Commit docs via explicit pathspec (`docs/` is gitignored-but-tracked: `git add -f` / `git commit -- <path>`).

## Status (implemented 2026-11-21, branch `frontend-ui-fixes`)

- **Storage bucket:** `run-cards` (migration `094_create_run_cards_bucket.sql`) — public read, PNG-only, 5 MB limit; RLS lets authenticated users write only into their own `auth.uid()` folder (same convention as race-photos/ic-documents — note the folder key is the AUTH user id, not `runner_profiles.id`).
- **Auto-save:** after each tracked `log_run` save with GPS points, the PNG card is drawn client-side and uploaded to `run-cards/<authUid>/<runLogId>.png` — strictly fire-and-forget: failures are console-logged only and never delay or fail the save UX.
- **On-demand regeneration:** the "View share card" button on the run-log page (route card + every history row with ≥ 2 GPS points) redraws the card live from `run_logs.gps_data` — old GPS-tagged runs get cards too; manual-entry runs render stats-only.
- **Known constraint:** `uploadRunCard` uses `upsert: false` — PostgreSQL 17.6 (this environment) rejects storage's `ON CONFLICT DO UPDATE` under RLS even with permissive policies. Paths are unique per run log, so insert-only is lossless; re-uploading the same run 409s as a logged-only error. The 094 UPDATE policy stays committed (dead until a PG point-release fix, harmless).
