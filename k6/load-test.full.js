import http from 'k6/http';
import httpEnc from 'k6/encoding';
import { check, sleep } from 'k6';

/**
 * Full Load Test: pelikat-web (Next.js) + Supabase
 *
 * Covers public, authenticated runner, admin health, REPC scanner-session,
 * and read-only Supabase REST surfaces across UC01–UC17 and Tracks 1–5:
 *   - Public:  /, /events/<slug>, /organizer/apply (UC01), /api/admin/health (UC03)
 *   - Runner:  /runner, /runner/events, /runner/profile (UC10/11),
 *              /runner/run-log, /runner/badges (UC14),
 *              /runner/leaderboard?event_id=all (UC15), /runner/merch,
 *              /runner/merch/orders (UC16), /runner/notifications (UC17)
 *   - REPC:    /api/repc/scanner-session (missing & invalid x-scanner-token -> 400/401/403)
 *   - REST:    events, leaderboard_virtual, notifications, merch_products, photo_tags (read-only)
 *
 * Usage:
 *   K6_SUPABASE_URL=https://<ref>.supabase.co \
 *   K6_SUPABASE_ANON_KEY=<public anon key> \
 *   k6 run k6/load-test.full.js
 *
 * Staging NFR01/NFR08 500-VU run:
 *   K6_MAX_VUS=500 \
 *   K6_SUPABASE_URL=https://<ref>.supabase.co \
 *   K6_SUPABASE_ANON_KEY=<public anon key> \
 *   WEB_BASE_URL=https://staging.example.com \
 *   k6 run k6/load-test.full.js
 *
 * Environment variables:
 *   K6_SUPABASE_URL      — hosted Supabase project URL (required)
 *   K6_SUPABASE_ANON_KEY — public anon key (required, ships in the browser bundle)
 *   K6_TEST_EMAIL        — seeded login email (default: runner1@pelikat.test)
 *   K6_PASSWORD          — seeded login password (default: Pelikat-Dev-2026!)
 *   WEB_BASE_URL         — Base URL (default: http://localhost:3000)
 *   K6_EVENT_SLUG        — Public event slug (default: cyberjaya-green-run-8df2ee4b)
 *   K6_MAX_VUS           — Max VU count (default: 50; supports up to 500)
 *   K6_P95_MS            — p(95) latency threshold in ms (default: 1000)
 *   K6_ERROR_RATE        — Max http_req_failed rate (default: 0.01)
 */

const SB_URL = (__ENV.K6_SUPABASE_URL || '').replace(/\/+$/, '');
const APIKEY = __ENV.K6_SUPABASE_ANON_KEY || '';
const BASE_URL = (__ENV.WEB_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const PUBLIC_SLUG = __ENV.K6_EVENT_SLUG || 'cyberjaya-green-run-8df2ee4b';
const MAX_VUS = Math.min(Math.max(parseInt(__ENV.K6_MAX_VUS, 10) || 50, 1), 500);
const P95_MS = parseInt(__ENV.K6_P95_MS, 10) || 1000;
const ERROR_RATE = __ENV.K6_ERROR_RATE || '0.01';

// Matches REPC_SCANNER_TOKEN_HEADER in src/lib/repc.ts.
const REPC_SCANNER_TOKEN_HEADER = 'x-scanner-token';
// Well-formed 43-char base64url token that does not exist in the DB.
const INVALID_SCANNER_TOKEN = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

if (!SB_URL || !APIKEY) {
  throw new Error('Set K6_SUPABASE_URL and K6_SUPABASE_ANON_KEY (public values, not secrets).');
}

// Auth cookie name convention of @supabase/ssr: sb-<project-ref>-auth-token.
// (k6 has no URL global — plain string ops on https://<ref>.supabase.co)
const sessionRef = SB_URL.split('//')[1].split('.')[0];
const authCookieName = `sb-${sessionRef}-auth-token`;

function loginSessionCore() {
  const res = http.post(
    `${SB_URL}/auth/v1/token?grant_type=password`,
    JSON.stringify({
      email: __ENV.K6_TEST_EMAIL || 'runner1@pelikat.test',
      password: __ENV.K6_PASSWORD || 'Pelikat-Dev-2026!',
    }),
    { headers: { 'Content-Type': 'application/json', apikey: APIKEY }, tags: { name: 'auth token' } },
  );
  check(res, { 'Login 200': (r) => r.status === 200 });
  return res.json();
}

export function setup() {
  const session = loginSessionCore();
  if (!session.access_token) {
    throw new Error('Password login failed — check K6_SUPABASE_URL/K6_SUPABASE_ANON_KEY/K6_TEST_EMAIL/K6_PASSWORD.');
  }
  // 'rawurl' (base64-URL) avoids '+'/'/' which @supabase/ssr rejects.
  const cookieValue = 'base64-' + httpEnc.b64encode(JSON.stringify(session), 'rawurl');
  return { cookie: `${authCookieName}=${cookieValue}`, accessToken: session.access_token };
}

export const options = {
  scenarios: {
    load: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        // Integer targets only — k6 rejects fractional stage targets.
        { duration: '15s', target: Math.min(Math.ceil(MAX_VUS * 0.3), 100) },
        { duration: '30s', target: MAX_VUS },
        { duration: '10s', target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_duration: [`p(95)<${P95_MS}`],
    http_req_failed: [`rate<${ERROR_RATE}`],
    checks: ['rate>0.99'],
  },
};

export default function (data) {
  const authHeaders = {
    headers: {
      Cookie: data.cookie,
      Authorization: `Bearer ${data.accessToken}`,
      apikey: APIKEY,
    },
  };
  const restHeaders = {
    headers: {
      apikey: APIKEY,
      Authorization: `Bearer ${data.accessToken}`,
    },
  };

  // ── Public & UC01/UC03 surfaces ──
  const landingRes = http.get(`${BASE_URL}/`, { tags: { name: 'landing' } });
  check(landingRes, { 'Landing 200': (r) => r.status === 200 });

  const eventRes = http.get(`${BASE_URL}/events/${PUBLIC_SLUG}`, {
    tags: { name: 'event detail' },
  });
  check(eventRes, { 'Event detail 200': (r) => r.status === 200 });

  const applyRes = http.get(`${BASE_URL}/organizer/apply`, {
    tags: { name: 'organizer apply' },
  });
  check(applyRes, { 'Organizer apply 200': (r) => r.status === 200 });

  const healthRes = http.get(`${BASE_URL}/api/admin/health`, {
    ...authHeaders,
    responseCallback: http.expectedStatuses(401, 403),
    tags: { name: 'admin health' },
  });
  check(healthRes, { 'Admin health guarded (401/403)': (r) => r.status === 401 || r.status === 403 });

  // ── Authenticated runner surfaces (UC10–UC17) ──
  const runnerHomeRes = http.get(`${BASE_URL}/runner`, {
    ...authHeaders,
    redirects: 0,
    tags: { name: 'runner home' },
  });
  check(runnerHomeRes, { 'Runner home 200 (authed)': (r) => r.status === 200 });

  const runnerEventsRes = http.get(`${BASE_URL}/runner/events`, {
    ...authHeaders,
    redirects: 0,
    tags: { name: 'runner events' },
  });
  check(runnerEventsRes, { 'Runner events 200 (authed)': (r) => r.status === 200 });

  const profileRes = http.get(`${BASE_URL}/runner/profile`, {
    ...authHeaders,
    redirects: 0,
    tags: { name: 'runner profile' },
  });
  check(profileRes, { 'Runner profile 200 (authed)': (r) => r.status === 200 });

  const runLogRes = http.get(`${BASE_URL}/runner/run-log`, {
    ...authHeaders,
    redirects: 0,
    tags: { name: 'runner run-log' },
  });
  check(runLogRes, { 'Runner run-log 200 (authed)': (r) => r.status === 200 });

  const badgesRes = http.get(`${BASE_URL}/runner/badges`, {
    ...authHeaders,
    redirects: 0,
    tags: { name: 'runner badges' },
  });
  check(badgesRes, { 'Runner badges 200 (authed)': (r) => r.status === 200 });

  const leaderboardRes = http.get(`${BASE_URL}/runner/leaderboard?event_id=all`, {
    ...authHeaders,
    redirects: 0,
    tags: { name: 'runner leaderboard' },
  });
  check(leaderboardRes, { 'Runner leaderboard 200 (authed)': (r) => r.status === 200 });

  const merchRes = http.get(`${BASE_URL}/runner/merch`, {
    ...authHeaders,
    redirects: 0,
    tags: { name: 'runner merch' },
  });
  check(merchRes, { 'Runner merch 200 (authed)': (r) => r.status === 200 });

  const merchOrdersRes = http.get(`${BASE_URL}/runner/merch/orders`, {
    ...authHeaders,
    redirects: 0,
    tags: { name: 'runner merch orders' },
  });
  check(merchOrdersRes, { 'Runner merch orders 200 (authed)': (r) => r.status === 200 });

  const notificationsRes = http.get(`${BASE_URL}/runner/notifications`, {
    ...authHeaders,
    redirects: 0,
    tags: { name: 'runner notifications' },
  });
  check(notificationsRes, { 'Runner notifications 200 (authed)': (r) => r.status === 200 });

  // ── REPC scanner-session rejects missing/invalid tokens ──
  const expectedReject = http.expectedStatuses(400, 401, 403);
  const noTokenRes = http.get(`${BASE_URL}/api/repc/scanner-session`, {
    responseCallback: expectedReject,
    tags: { name: 'repc scanner-session missing token' },
  });
  check(noTokenRes, {
    'REPC scanner-session missing token rejected (400/401/403)': (r) =>
      r.status === 400 || r.status === 401 || r.status === 403,
  });

  const badTokenRes = http.get(`${BASE_URL}/api/repc/scanner-session`, {
    headers: { [REPC_SCANNER_TOKEN_HEADER]: INVALID_SCANNER_TOKEN },
    responseCallback: expectedReject,
    tags: { name: 'repc scanner-session invalid token' },
  });
  check(badTokenRes, {
    'REPC scanner-session invalid token rejected (400/401/403)': (r) =>
      r.status === 400 || r.status === 401 || r.status === 403,
  });

  // ── Read-only Supabase REST queries ──
  const eventsRestRes = http.get(
    `${SB_URL}/rest/v1/events?select=id,organizer_id,name,event_date,location,status,slug,created_at&status=eq.published&limit=50`,
    { ...restHeaders, tags: { name: 'events rest' } },
  );
  check(eventsRestRes, { 'events REST 200': (r) => r.status === 200 });

  const leaderboardRestRes = http.get(
    `${SB_URL}/rest/v1/leaderboard_virtual?select=full_name,runner_id,gender,event_id,total_km,rank,category_id,category_name&limit=50`,
    { ...restHeaders, tags: { name: 'leaderboard_virtual rest' } },
  );
  check(leaderboardRestRes, { 'leaderboard_virtual REST 200': (r) => r.status === 200 });

  const notificationsRestRes = http.get(
    `${SB_URL}/rest/v1/notifications?select=id,user_id,kind,event_id,registration_id,broadcast_id,title,body,url,email_status,push_status,read_at,created_at&limit=50`,
    { ...restHeaders, tags: { name: 'notifications rest' } },
  );
  check(notificationsRestRes, { 'notifications REST 200': (r) => r.status === 200 });

  const merchRestRes = http.get(
    `${SB_URL}/rest/v1/merch_products?select=id,event_id,organizer_id,name,price,is_active,fulfillment_mode,delivery_fee,delivery_notes,order_deadline,platform_fee_pct&is_active=eq.true&limit=50`,
    { ...restHeaders, tags: { name: 'merch_products rest' } },
  );
  check(merchRestRes, { 'merch_products REST 200': (r) => r.status === 200 });

  const photoTagsRestRes = http.get(
    `${SB_URL}/rest/v1/photo_tags?select=id,event_id,organizer_id,storage_path,bib_number,confidence,status,batch_id,runner_id,registration_id,reviewed_at,created_at&limit=50`,
    { ...restHeaders, tags: { name: 'photo_tags rest' } },
  );
  check(photoTagsRestRes, { 'photo_tags REST 200': (r) => r.status === 200 });

  sleep(Math.random() * 1.5 + 0.5);
}
