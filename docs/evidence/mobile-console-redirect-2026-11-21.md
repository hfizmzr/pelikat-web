# Evidence: mobile console tool buttons bounce to homepage (2026-11-21)

Task 4 — root-cause-first investigation + fix. Branch `frontend-ui-fixes`, fresh dev
server (`next dev --port 3001`, sharing the staging env/supabase config) because the
Docker stack on :3000 serves a stale build.

## Symptom

On mobile, the four console tool buttons (check-in, registrations, leaderboard,
race categories → desktop routes `/organizer/events/<id>/...`) bounce the user
back instead of opening the tool page. Works on PC.

## Root cause (proven, not guessed)

**Primary (the reported bug): `src/app/organizer/layout.tsx` standalone-PWA redirect.**
The organizer layout's standalone effect (was L29-36) runs on every pathname change
and, whenever `display-mode: standalone` (an installed PWA) is true and the path is
not under `/organizer/mobile`, calls `router.replace('/organizer/mobile')`. The four
console tool buttons link to desktop routes under `/organizer/events/<id>/...`, so
from the installed PWA every tool click was yanked back to the mobile shell home —
the "homepage" the user reported. A plain mobile browser is NOT standalone, which is
why the bug is mobile-PWA-specific and why it "works on PC".

Instrumented proof (pre-fix, deterministic, `repro-v5`/`repro-v6` — history
pushState/replaceState hooked with init scripts, all four tool clicks):

```
[NAV] pushState  -> /organizer/events/d0e5…029/checkin     <- tool link fires
[NAV] replaceState -> /organizer/mobile                    <- standalone redirect wins
[RESULT] Check-in: /organizer/mobile                       <- bounced
```

(Registrations / leaderboard / categories: identical. Post-fix: all four land and stay
on their tool URLs.)

Timing detail worth pinning: the bounce is **late**, not instant — the click lands on
the tool URL, and the replace fires ~1–1.5 s later once the tool page hydrates (the
layout's effect runs on the new pathname). A naive e2e assertion on the *first* URL
after the click passes vacuously; the regression spec asserts the URL **after a 2.5 s
settle** (RED on pre-fix code, 4/4 standalone tests failed; GREEN post-fix).

**Secondary hardening (role-guard, same file):** the role-guard effect (was L66-69)
computed `getUserRole(user)` from a single `supabase.auth.getUser()` call and, on any
non-organizer role, did `router.push('/')` — the homepage proper. Two problems, both
addressed: (1) the brief + global constraints require non-organizers/signed-out users
to go to `/login`, never `/`; (2) `getUser()` with no stored session answers instantly
from local state and can transiently race a navigation (cookie write/refresh still
settling), reporting a logged-in organizer as signed out. During instrumentation we
observed that transient path fire once (`pushState -> /` then `pushState -> /login`
from the mobile layout's guard) — it was captured in a harness with a `window.fetch`
wrapping init script and could not be reproduced without it, so it is treated as an
instrumentation-flavored flake; the guard hardening (one delayed re-read before
treating a null user as signed out) is applied anyway per the brief.

Instrumentation caveat: pre-fix repro runs used Playwright init scripts that patch
`History.prototype.pushState/replaceState`, `window.matchMedia('(display-mode:
standalone)')` and `navigator.standalone`. The first harness version (repro-v2) also
wrapped `window.fetch`; only that version ever showed the `push('/')` flake, so that
flake is flagged as instrumentation-correlated rather than proven production behavior.

## Fix (minimal, in `src/app/organizer/layout.tsx` only)

1. Standalone redirect now exempts the four race-day tool pages
   (`/^\/organizer\/events\/[^/]+\/(checkin|registrations|leaderboard|categories)$/`).
   The redirect itself is untouched and still fires for every other desktop route
   (`/organizer`, `/organizer/events/<id>` overview, etc.).
2. Role-guard fallback changed `router.push('/')` → `router.push('/login')`
   (matches `src/app/organizer/mobile/layout.tsx`; constraints forbid `/`).
3. Null-user transient resistance: if `getUser()` returns no user, one re-read after
   ~800 ms runs before treating the user as signed out. A genuinely signed-out user
   is still redirected (to `/login`), just ~800 ms later.

The four tool links' target routes were NOT changed. The role guards were NOT removed.
No backend change needed.

## Verification (all against the fresh :3001 dev server)

- RED (pre-fix, e2e/organizer-mobile-console-tools.spec.ts, Mobile Chrome):
  4 failed (all standalone tool tests bounce to `/organizer/mobile`), 6 passed.
- GREEN (post-fix, Mobile Chrome + chromium projects): 20 passed (23.6 s).
- Plain mobile browser: all four tool buttons land and stay on their tool pages.
- Standalone redirect still fires for non-tool routes: `/organizer` →
  `/organizer/mobile`; `/organizer/events/<id>` → `/organizer/mobile`.
- Signed-out guard: `/organizer/events/<id>/checkin` → `/login` (never `/`);
  `/organizer/mobile/console` → `/login`.
- Desktop viewport (no standalone): direct open of
  `/organizer/events/<id>/checkin` stays on the tool page; `/organizer` dashboard
  renders normally.
- `pnpm vitest run`: 846 passed (76 files). `pnpm tsc --noEmit`: clean.

## Files

- `src/app/organizer/layout.tsx` (fix)
- `e2e/organizer-mobile-console-tools.spec.ts` (new regression spec)

## Residual / flagged for review

- Other layouts still push `/` for non-admin/non-organizer roles
  (`src/app/admin/layout.tsx:28`, `src/app/runner/layout.tsx:70`,
  `src/app/organizer/subscription-expired/page.tsx:30`,
  `src/app/organizer/payment/page.tsx:59`) — out of Task 4 scope, same '/ vs /login'
  contract question; flag for @manager to re-dispatch if wanted.
- The guard's null-user retry adds up to ~800 ms delay in the rare signed-out
  redirect path.
