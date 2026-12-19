import http from 'k6/http';
import httpEnc from 'k6/encoding';
import { check, sleep } from 'k6';

/**
 * Tracks 1–5 Load Test: pelikat-web (Next.js) + Supabase
 *
 * Covers the Track 1–5 surfaces introduced by migrations 096–101:
 *   - Track 1: /organizer/apply (public organizer onboarding page)
 *   - Track 3: /runner/merch, /runner/merch/orders, Supabase REST merch_products
 *   - Track 4: /api/repc/scanner-session (missing & invalid x-scanner-token -> 401/403/400)
 *   - Track 5: Supabase REST photo_tags (read-only RLS query)
 *
 * Usage:
 *   K6_SUPABASE_URL=https://<ref>.supabase.co \
 *   K6_SUPABASE_ANON_KEY=<public anon key> \
 *   k6 run k6/load-test.tracks.js
 *
 * Staging NFR01/NFR08 500-VU run:
 *   K6_VUS=500 \
 *   K6_SUPABASE_URL=https://<ref>.supabase.co \
 *   K6_SUPABASE_ANON_KEY=<public anon key> \
 *   WEB_BASE_URL=https://staging.example.com \
 *   k6 run k6/load-test.tracks.js
 *
 * Environment variables:
 *   K6_SUPABASE_URL      — hosted Supabase project URL (required)
 *   K6_SUPABASE_ANON_KEY — public anon key (required, ships in the browser bundle)
 *   K6_TEST_EMAIL        — seeded login email (default: runner1@pelikat.test)
 *   K6_PASSWORD          — seeded login password (default: Pelikat-Dev-2026!)
 *   WEB_BASE_URL         — Base URL (default: http://localhost:3000)
 *   K6_VUS               — Max VU count (default: 50; supports up to 500)
 *   K6_P95_MS            — p(95) latency threshold in ms (default: 1000)
 *   K6_ERROR_RATE        — Max http_req_failed rate (default: 0.01)
 */

const SB_URL = (__ENV.K6_SUPABASE_URL || '').replace(/\/+$/, '');
const APIKEY = __ENV.K6_SUPABASE_ANON_KEY || '';
const BASE_URL = (__ENV.WEB_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const MAX_VUS = Math.min(Math.max(parseInt(__ENV.K6_VUS, 10) || 50, 1), 500);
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
  stages: [
    // Integer targets only — k6 rejects fractional stage targets.
    { duration: '15s', target: Math.min(Math.ceil(MAX_VUS * 0.3), 100) },
    { duration: '30s', target: MAX_VUS },
    { duration: '10s', target: 0 },
  ],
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

  // ── Track 1: Public organizer application page ──
  const applyRes = http.get(`${BASE_URL}/organizer/apply`, {
    tags: { name: 'organizer apply' },
  });
  check(applyRes, { 'Organizer apply 200': (r) => r.status === 200 });

  // ── Track 3: Unified merch marketplace & orders (authed runner) ──
  const merchRes = http.get(`${BASE_URL}/runner/merch`, {
    ...authHeaders,
    redirects: 0,
    tags: { name: 'runner merch' },
  });
  check(merchRes, { 'Runner merch 200 (authed)': (r) => r.status === 200 });

  const ordersRes = http.get(`${BASE_URL}/runner/merch/orders`, {
    ...authHeaders,
    redirects: 0,
    tags: { name: 'runner merch orders' },
  });
  check(ordersRes, { 'Runner merch orders 200 (authed)': (r) => r.status === 200 });

  // ── Track 4: REPC scanner-session rejects missing/invalid tokens ──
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

  // ── Track 3: Supabase REST read-only query on merch_products (migrations 012/097/098) ──
  const merchRestRes = http.get(
    `${SB_URL}/rest/v1/merch_products?select=id,event_id,organizer_id,name,price,is_active,fulfillment_mode,delivery_fee,delivery_notes,order_deadline,platform_fee_pct&is_active=eq.true&limit=50`,
    { ...restHeaders, tags: { name: 'merch_products rest' } },
  );
  check(merchRestRes, { 'merch_products REST 200': (r) => r.status === 200 });

  // ── Track 5: Supabase REST read-only query on photo_tags (migrations 009/022/088; joined by 100) ──
  const photoTagsRestRes = http.get(
    `${SB_URL}/rest/v1/photo_tags?select=id,event_id,organizer_id,storage_path,bib_number,confidence,status,batch_id,runner_id,registration_id,reviewed_at,created_at&limit=50`,
    { ...restHeaders, tags: { name: 'photo_tags rest' } },
  );
  check(photoTagsRestRes, { 'photo_tags REST 200': (r) => r.status === 200 });

  sleep(Math.random() * 1.5 + 0.5);
}
