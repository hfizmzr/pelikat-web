import type { Metadata } from 'next'
import { Trophy } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { BADGE_DEFINITIONS } from '@/lib/badges-registry'
import { EmptyState } from '@/components/app/empty-state'
import { PageHeader } from '@/components/app/page-header'
import { BadgeCertificateButton } from '@/components/gamification/certificate-download'

// Registry lives in lib/badges-registry.ts, mirrored from pelikat-api// BADGE_RULES; unknown keys fall back to the raw badge_key rendering.

export const metadata: Metadata = {
  title: 'Badges - Pelikat',
  description: 'Your achievements and milestones',
}

export default async function RunnerBadgesPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const { data: profile } = await supabase
    .from('runner_profiles')
    .select('id')
    .eq('user_id', user?.id)
    .single()

  const { data: badges } = await supabase
    .from('runner_badges')
    .select('*, events(name)')
    .eq('runner_id', profile?.id)
    .order('awarded_at', { ascending: false })

  return (
    <div className="flex w-full flex-col pb-6">
      <PageHeader
        title="Badges"
        description={
          badges && badges.length > 0
            ? `${badges.length} ${badges.length === 1 ? 'badge' : 'badges'} earned · each comes with a certificate`
            : undefined
        }
        className="px-5 pt-5"
      />

      <div className="px-5 pt-4">
        {badges && badges.length > 0 ? (
          <ul className="flex flex-col gap-3">
            {badges.map((badge) => {
              const reg = BADGE_DEFINITIONS[badge.badge_key]
              const def = reg
                ? { name: reg.name, description: reg.description, icon: reg.lucideIcon }
                : { name: badge.badge_key.replace('_', ' '), description: 'Achievement badge', icon: Trophy }

              return (
                <li key={badge.id} className="flex flex-col gap-4 rounded-3xl bg-card p-5">
                  <div className="flex items-start gap-4">
                    <span aria-hidden="true" className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-secondary text-secondary-foreground">
                      <def.icon className="size-6" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h2 className="text-lg leading-snug font-semibold wrap-break-word first-letter:uppercase">{def.name}</h2>
                      <p className="mt-0.5 text-sm text-pretty text-muted-foreground">{def.description}</p>
                      <p className="mt-2 flex flex-wrap gap-x-1.5 text-[13px] text-muted-foreground">
                        {badge.events?.name && <span className="min-w-0 wrap-break-word text-foreground">{badge.events.name}</span>}
                        <span>
                          {new Date(badge.awarded_at).toLocaleDateString('en-MY', { month: 'short', day: 'numeric', year: 'numeric' })}
                        </span>
                      </p>
                    </div>
                  </div>
                  <BadgeCertificateButton
                    badge={{
                      runnerId: badge.runner_id,
                      badgeKey: badge.badge_key,
                      eventId: badge.event_id ?? null,
                      badgeName: def.name,
                    }}
                  />
                </li>
              )
            })}
          </ul>
        ) : (
          <EmptyState icon={Trophy} title="No badges yet">Finish events and log runs to earn badges</EmptyState>
        )}
      </div>
    </div>
  )
}
