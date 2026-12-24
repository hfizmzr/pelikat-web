/**
 * Public shareable event page (/events/[slug], P3 Task 5). Reads go through
 * the widened anon SELECT policy (082: published OR closed). Drafts are
 * denied HERE regardless of session — the public route never previews a
 * draft (owner edits happen via the organizer dashboard; plan Global
 * Constraints "owner preview path NOT built in P3").
 *
 * The slug lands in a parameterized `.eq` — hostile path segments simply
 * return 0 rows → notFound() (plan review focus #2). The service-role
 * organizer-name fetch happens ONLY after the visibility gate (safe-name.ts
 * contract, plan review focus #4).
 *
 * Explicit column select (review focus #1): the closed-event page must not
 * load — let alone render — protected organizer columns (contact_email, …).
 *
 * P3 Task 6: generateMetadata + generateViewport share the SAME loader/gate
 * below (plan review focus #5 — double-resolve is the accepted contract).
 * Both degrade silently: drafts/unknown slugs and any loader surprise give
 * empty/platform metadata with zero service-role reads, never a throw.
 */
import { StatusTag, statusLabel } from '@/components/ui/status-tag'
import { CalendarDays, MapPin, Smartphone, Trophy, UserPlus } from 'lucide-react'
import { ListRow } from '@/components/app/list-row'
import { SectionCard } from '@/components/app/section-card'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/server'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata, Viewport } from 'next'
import type { SupabaseClient } from '@supabase/supabase-js'
import { EventThemeScope } from '@/components/theme/event-theme-scope'
import { fetchOrganizerName } from '@/lib/supabase/safe-name'
import { getSurfaceTheme } from '@/lib/theme/surface'
import { deriveTheme } from '@/lib/theme/resolve'
import { storageAssetUrl } from '@/lib/theme/assets'

/** Copy used when the event row carries no description (pre-existing static copy). */
const FALLBACK_DESCRIPTION = 'View public event details'

/** Exactly the anon-readable columns this page renders (no PII). */
type PublicEventRow = {
  id: string
  name: string
  description: string | null
  event_date: string
  location: string | null
  status: string
  event_type: string | null
  target_distance_km: number | null
  reg_open: string | null
  reg_close: string | null
  results_published: boolean | null
  theme_preset_id: string | null
  theme_config: unknown
  slug: string
  organizer_id: string | null
}

/**
 * The single anon gate shared by the page, generateMetadata and
 * generateViewport: same explicit-column SELECT, same visibility matrix —
 * visible only when a row exists and `status !== 'draft'` (082: published
 * OR closed). Null on draft/missing/not-a-string slug AND on any loader
 * failure — every caller degrades silently, so no path here can produce a
 * hard 500 or reach a service-role read (safe-name contract preserved: that
 * fetch stays in the page component, strictly post-gate).
 */
async function loadPublicEvent(
  slug: string,
): Promise<{ event: PublicEventRow; supabase: SupabaseClient } | null> {
  try {
    const supabase = await createClient()
    if (typeof slug !== 'string' || slug.length === 0) return null
    const { data: event } = await supabase
      .from('events')
      .select('id, name, description, event_date, location, status, event_type, target_distance_km, reg_open, reg_close, results_published, theme_preset_id, theme_config, slug, organizer_id')
      .eq('slug', slug)
      .maybeSingle()
    if (!event || event.status === 'draft') return null
    return { event: event as PublicEventRow, supabase }
  } catch {
    return null
  }
}

/**
 * Theme resolution per the Task 6 contract: `getSurfaceTheme` (never throws,
 * null = the unthemed fast path) with `deriveTheme({}, null, null)` as the
 * pure platform fallback so callers always have a full ResolvedTheme (the
 * viewport's themeColor must be a string even for unthemed events).
 */
async function resolvePublicTheme(event: PublicEventRow, supabase: SupabaseClient) {
  const resolved = await getSurfaceTheme(event, supabase)
  return resolved ?? deriveTheme({}, null, null)
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  const loaded = await loadPublicEvent(slug)
  // Draft/missing slug → not-generated metadata (empty object), NOT a 500:
  // the page component owns the notFound() response for the request itself.
  if (!loaded) return {}
  const { event, supabase } = loaded
  const theme = await resolvePublicTheme(event, supabase)
  const description = event.description ?? FALLBACK_DESCRIPTION
  // og:image: the EXPANDED https storage form via storageAssetUrl — the raw
  // bucket path is never spliced in. No banner (unthemed / degraded config) →
  // the static platform fallback image (public/icons/icon-512.png) as an
  // ABSOLUTE url (og images must be absolute for link unfurls) built from the
  // same app origin chain as shareable links (tunnel in dev, APP_URL in prod).
  const appUrl =
    process.env.NEXT_PUBLIC_TUNNEL_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    'http://localhost:3000'
  const ogImage = theme.assets.banner
    ? storageAssetUrl(theme.assets.banner)
    : new URL('/icons/icon-512.png', appUrl).href
  return {
    title: event.name,
    description,
    openGraph: {
      title: event.name,
      description,
      ...(ogImage ? { images: [ogImage] } : {}),
    },
    twitter: { card: 'summary_large_image' },
  }
}

export async function generateViewport({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Viewport> {
  const { slug } = await params
  const loaded = await loadPublicEvent(slug)
  // Same gate. themeColor is ALWAYS a string — themed events carry their
  // resolved primary (light-mode oklch), everything else the platform
  // literal — never undefined, never a per-scheme bake-off.
  const theme = loaded ? await resolvePublicTheme(loaded.event, loaded.supabase) : null
  return {
    width: 'device-width',
    initialScale: 1,
    themeColor: (theme ?? deriveTheme({}, null, null)).primary.light,
  }
}

export default async function PublicEventPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const loaded = await loadPublicEvent(slug)

  // Missing row OR draft → 404 for anon (082 also hides drafts at RLS; the
  // explicit status check pins the app layer against future policy drift).
  if (!loaded) {
    notFound()
  }

  const publicEvent = loaded.event

  // Post-visibility only (safe-name contract): the row passed the gate above,
  // so the service-role read can never resolve a draft's organizer name. The
  // organizers RLS has no public SELECT (019), so no anon join — the helper
  // is the only name source. Absent → the line is simply omitted.
  const organizerName = await fetchOrganizerName(publicEvent.organizer_id)

  const eventDate = new Date(publicEvent.event_date)
  const isVirtual = publicEvent.event_type === 'virtual'
  const now = new Date()
  // "Open" = published AND inside the reg window; null bounds stay open.
  const registrationOpen =
    publicEvent.status === 'published' &&
    (publicEvent.reg_open === null || new Date(publicEvent.reg_open) <= now) &&
    (publicEvent.reg_close === null || new Date(publicEvent.reg_close) >= now)

  return (
    <EventThemeScope event={publicEvent} showAssets>
      <main className="mx-auto flex min-h-full w-full max-w-xl flex-col gap-4 bg-background px-5 py-6">
        <div className="flex flex-col gap-3 rounded-3xl bg-card p-5 text-card-foreground">
          <div className="flex flex-wrap items-center gap-2">
            <StatusTag status={publicEvent.status}>{statusLabel(publicEvent.status)}</StatusTag>
            {isVirtual && publicEvent.target_distance_km != null && (
              <StatusTag tone="primary" icon={Smartphone}>Virtual run · {Number(publicEvent.target_distance_km)} km</StatusTag>
            )}
          </div>
          <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-balance wrap-break-word">
            {publicEvent.name}
          </h1>
          <div className="-mx-3 -mb-2 flex flex-col">
            <ListRow
              icon={CalendarDays}
              title={eventDate.toLocaleDateString('en-MY', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              description="Date"
            />
            {publicEvent.location && <ListRow icon={MapPin} title={publicEvent.location} description="Location" />}
          </div>
        </div>

        <SectionCard title="About the race">
          <p className="text-[15px] leading-relaxed wrap-break-word whitespace-pre-line text-muted-foreground">
            {publicEvent.description || 'No description available for this event.'}
          </p>
          {organizerName && (
            <p className="text-sm text-muted-foreground">
              Organized by <span className="font-medium text-foreground">{organizerName}</span>
            </p>
          )}
        </SectionCard>

        {(publicEvent.results_published || registrationOpen) && (
          <div className="flex flex-col gap-3">
            {publicEvent.results_published && (
              <Button asChild size="lg">
                <Link href={`/runner/leaderboard?event_id=${publicEvent.id}`}>
                  <Trophy aria-hidden="true" />
                  View leaderboard
                </Link>
              </Button>
            )}
            {registrationOpen && (
              <Button asChild size="lg" variant={publicEvent.results_published ? 'secondary' : 'default'}>
                <Link href={`/runner/events/${publicEvent.id}`}>
                  <UserPlus aria-hidden="true" />
                  Register for this event
                </Link>
              </Button>
            )}
          </div>
        )}
      </main>
    </EventThemeScope>
  )
}
