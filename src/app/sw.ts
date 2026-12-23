import { defaultCache } from "@serwist/next/worker";
import type { PrecacheEntry, SerwistGlobalConfig, RouteMatchCallbackOptions } from "serwist";
import { CacheFirst, CacheableResponsePlugin, ExpirationPlugin, NetworkFirst, NetworkOnly, Serwist } from "serwist";
import {
  THEME_ASSET_CACHE_NAME,
  THEME_ASSET_MAX_AGE_SECONDS,
  THEME_ASSET_MAX_ENTRIES,
  themeAssetMatcherSource,
} from "../lib/theme/serwist";
import { BIB_CACHE_NAME, isCompleteBibPage } from "../lib/bib-cache";
import { parsePushMessage, safeNotificationPath } from "../lib/notifications/push-payload";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

// The SW is compiled as a separate webpack child compilation, so the platform
// storage origin is NOT inlined by Next's NEXT_PUBLIC_ DefinePlugin —
// next.config.ts injects it here via webpackCompilationPlugins instead
// (always a string literal; "" disables the theme-asset rule entirely).
const storageOrigin = process.env.NEXT_PUBLIC_SUPABASE_URL;

// P2 Task 7 (spec §5.3 cache-safety): cache-first 7-day runtime caching for
// event-themes bucket objects ONLY — the matcher (src/lib/theme/serwist.ts,
// unit-tested) anchors the escaped platform storage origin + the public
// event-themes prefix, so other buckets (certificates) and other hosts never
// match. The `-v{ts}` versioned filenames make every re-upload a new URL, so
// cache-first can never serve a stale overwrite.
const themeAssetRuntimeCache = (() => {
  const matcherSource = themeAssetMatcherSource(storageOrigin);
  if (!matcherSource) return [];
  return [
    {
      matcher: new RegExp(matcherSource),
      handler: new CacheFirst({
        cacheName: THEME_ASSET_CACHE_NAME,
        plugins: [
          // statuses [0, 200]: Cross-origin Storage responses come back OPAQUE
          // (status 0) whenever the bucket's CORS headers don't cover the
          // page's origin — an opaque response is unmodifiable and NOT an
          // error, so caching a binary asset read-only is safe. [200] alone
          // made every such theme fetch fall through uncached. Matcher stays
          // exactly scoped to the event-themes bucket, other hosts/buckets
          // never match, and defaultCache is untouched.
          new CacheableResponsePlugin({ statuses: [0, 200] }),
          new ExpirationPlugin({
            maxEntries: THEME_ASSET_MAX_ENTRIES,
            maxAgeSeconds: THEME_ASSET_MAX_AGE_SECONDS,
          }),
        ],
      }),
    },
  ];
})();

// FR-39/NFR03: offline digital BIB. NetworkFirst runtime caching for the
// /runner/events/{uuid}/bib DOCUMENT route only (tapping through to the page
// loads no document, so the page also saves itself: lib/bib-cache.ts) — after one online visit the
// server-rendered pass (BIB card + number) is cached, so an offline reload
// renders it from the cache instead of failing. navigationPreload stays on:
// Workbox's strategy handles a failed preload response by falling back to
// cache. Matcher is a callback (request.mode === 'navigate') + a tight UUID
// pathname regex, so /bib/consent, other routes and cross-origin requests
// never match. Headers stay no-store — Cache API storage is not governed by
// HTTP cache headers, so no next.config change is needed.
const BIB_NAV_MATCHER: RegExp = /^\/runner\/events\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/bib\/?$/;
const bibPageRuntimeCache = [
  {
    matcher: ({ request, url }: RouteMatchCallbackOptions) =>
      request.mode === "navigate" && BIB_NAV_MATCHER.test(url.pathname),
    handler: new NetworkFirst({
      cacheName: BIB_CACHE_NAME,
      plugins: [
        // A page without its QR code never replaces a good copy.
        { cacheWillUpdate: async ({ response }) => ((await isCompleteBibPage(response)) ? response : null) },
      ],
    }),
  },
  // Every other request for a bib (its page data, and the copy bib-cache.ts
  // fetches) goes to the network only. defaultCache would keep it past logout
  // and could answer the next runner on this phone with it. Offline, a tap on
  // the bib link falls back to a full page load, which the rule above answers.
  {
    matcher: ({ request, url, sameOrigin }: RouteMatchCallbackOptions) =>
      sameOrigin && request.mode !== "navigate" && BIB_NAV_MATCHER.test(url.pathname),
    handler: new NetworkOnly(),
  },
];

// Track 4 part-timer scanner links carry a secret token in the URL, and REPC
// API answers hold runner details: never keep either in Cache Storage
// (defaultCache would otherwise store the scan page under its token URL).
const repcNoCache = [
  {
    matcher: ({ url, sameOrigin }: RouteMatchCallbackOptions) =>
      sameOrigin && (url.pathname.startsWith("/repc/scan/") || url.pathname.startsWith("/api/repc/")),
    handler: new NetworkOnly(),
  },
];

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  // A page that is neither saved nor reachable: say so, and link the saved bibs.
  // next.config.ts adds /offline to the manifest.
  fallbacks: {
    entries: [{ url: "/offline", matcher: ({ request }) => request.mode === "navigate" }],
  },
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [...repcNoCache, ...bibPageRuntimeCache, ...themeAssetRuntimeCache, ...defaultCache],
});

serwist.addEventListeners();

// FR-31 Web Push: show what the dispatch-notifications edge function sent
// and light the home-screen badge (Badging API, iOS 16.4+ / Chromium).
self.addEventListener("push", (event) => {
  const { title, options } = parsePushMessage(event.data?.text());
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      self.navigator.setAppBadge?.().catch(() => {}),
    ]),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = safeNotificationPath(event.notification.data?.url);
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const existing = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (existing) {
        await existing.focus();
        if ("navigate" in existing) await existing.navigate(target).catch(() => {});
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
