# Leaderboard event-theme verification — 2026-11-21 (Task 2, verify-only)

**Verdict: PASS — tinted: yes; neutral fallback: yes.** No code changes made; no defects found.

- Date: 2026-11-21 (~01:30–01:55 +08)
- Branch: `frontend-ui-fixes` @ 890fbbb (checked out in-place)
- Stack: web `localhost:3000` (prod build), api `localhost:8001`, Supabase cloud staging project
  `ugexrrslijmwtieevjbs` (per `supabase/SEED.md` cloud-A2 seeding; verified via env-shape probe, not printed)
- Suite: `pnpm vitest run tests/theme/` → **25 files / 374 tests, ALL PASS** (untouched)

## 1. Test suite

```
pnpm vitest run tests/theme/
Test Files  25 passed (25)
     Tests  374 passed (374)
```

## 2. Data setup (via organizer UI only — no direct DB writes)

Seed state has NO event satisfying all three scope gates
(`status='published'` AND `results_published=true` AND themed): E1 is themed
(Batik Heritage) but `closed`; E3 is themed (Hidden Village) + `published` but
`results_published=false`. Setup performed through the organizer UI
(logged in as `klcityrunners@pelikat.test`, seed password per SEED.md §3):

1. **E3** `d0e5e000-0000-4000-8000-000000000023` (Putrajaya Heritage Half
   Marathon, Hidden Village preset): Settings → Publish results → ON
   (server action `setResultsPublished`, confirm dialog "Publish & notify").
2. **E5** `d0e5e000-0000-4000-8000-000000000025` (Virtual 60K Straits
   Challenge, had run-log rows): Theme tab → **Sunset Marathon** preset →
   Save theme; then Settings → Publish results → ON.

Live-verified as runner `runner1@pelikat.test` (runner role required — the
leaderboard redirects organizer sessions to `/organizer`).

## 3. Tinted (themed scope) — observed PASS

`/runner/leaderboard?event_id=<id>`, mobile viewport 390×844, dark mode.

### E3 — Hidden Village (green), no virtual rows yet
- `div.event-theme` wrapper present with inline tier-1 vars:
  `--et-primary: oklch(0.448 0.108 151.3)` (green), `--et-accent:
  oklch(0.532 0.141 131.6)`, `--et-ring` same family, `--et-font-heading/body:
  ET-d0e5e000-*` (document.fonts: `ET-d0e5e000-Heading/loaded`,
  `ET-d0e5e000-Body/loaded`).
- Inside the scope, `event-theme.css` remap active: computed `--primary`
  = `oklch(0.68 0.092 151.3)`, `--accent` = `oklch(0.68 0.119 131.6)` (dark
  variants), while platform `--background`/`--card`
  (`oklch(15.5% .004 240)` / `oklch(18.5% .005 240)`) intentionally unchanged.
- Visible accent tinting: Export button bg = themed accent; themed heading
  font renders. Screenshot:
  `leaderboard-e3-themed-mobile-2026-11-21.png`.

### E5 — Sunset Marathon (orange/pink), WITH leaderboard rows
- Wrapper inline vars: `--et-primary: oklch(0.553 0.174 38.4)` (orange,
  = #C2410C family), `--et-accent: oklch(0.525 0.199 4)` (= #BE185D family).
- **Rows tint**: the current-runner row (`LI`) bg = themed accent dark
  `oklch(0.68 0.169 4)` (pink), its rank marker `SPAN` bg = themed primary
  `oklch(0.68 0.148 38.4)` (orange); other rows stay platform card color.
  Export button bg = themed accent. Screenshot:
  `leaderboard-e5-themed-rows-mobile-2026-11-21.png`.

## 4. Neutral fallback (unthemed / mixed / closed) — observed PASS

- **Mixed view** (`/runner/leaderboard`, no `event_id`): no `div.event-theme`
  wrapper (children unwrapped, zero `--et-*` DOM), first control bg =
  platform `oklch(0.245 0.006 240)`, font = Geist. Screenshot:
  `leaderboard-mixed-neutral-mobile-2026-11-21.png`.
- **E1** `d0e5e000-0000-4000-8000-000000000021` (KL City Night Run — themed
  Batik Heritage AND `results_published=true`, but `status='closed'`): no
  wrapper, computed `--primary` stays platform (`oklch(75% .13 190)`), fonts
  Geist. Confirms the F1 status-guard (closed rows never scope the theme)
  end-to-end. Screenshot:
  `leaderboard-e1-closed-neutral-mobile-2026-11-21.png`.

## 5. Notes / residual observations (no action taken — verify-only task)

- **Stale running web build**: the served leaderboard filters are native
  `<select>` elements (w-full h-10 … appearance-none), i.e. the running
  `localhost:3000` prod build predates commit 890fbbb (Task 1 shadcn Select
  swap — source at `src/app/runner/leaderboard/filters.tsx` uses shadcn).
  Does not affect theme verification (theme code is in the build); whoever
  live-verifies Task 1's UI swap must rebuild/restart the web server first.
- `eventIdPrefix()` (`src/lib/theme/css.ts:55`) uses the first dash segment of
  the UUID, so all seeded events share the `ET-d0e5e000-*` font family name.
  Harmless today (one scope per page, scope dies with navigation), but two
  differently-fonted scopes on one page would cross-contaminate.
- Data side-effects left in staging: E3 + E5 `results_published=true`
  (results are empty/synthetic; publishing notified confirmed seed runners —
  one in-app notification observed), E5 `theme_preset_id` = Sunset Marathon.
  Both revertible via the same organizer UI.
