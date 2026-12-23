import type { Metadata } from 'next'
import { PageHeader } from '@/components/app/page-header'
import { CommandPalette } from '@/components/organizer/command-palette'
import {
  AttentionCard,
  NextRaceCard,
  PlacesFilledCard,
  RecentRegistrationsCard,
  RegistrationsPerDayCard,
} from '@/components/organizer/overview'
import {
  getAttentionItems,
  getNextRace,
  getRecentRegistrations,
  getRegistrationsPerDay,
} from '@/lib/organizer-overview'
import { createClient } from '@/lib/supabase/server'
import { cn } from '@/lib/utils'

export const metadata: Metadata = {
  title: 'Overview - Pelikat',
  description: 'Your next race, what needs doing and the latest registrations',
}

export default async function OrganizerDashboard() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const organizerId = user?.app_metadata?.organizer_id as string | undefined
  // The layout sends anyone who is not an organizer to the login page.
  if (!organizerId) return null

  const [{ race, failed }, attention, days, recent] = await Promise.all([
    getNextRace(supabase, organizerId),
    getAttentionItems(supabase, organizerId),
    getRegistrationsPerDay(supabase, organizerId),
    getRecentRegistrations(supabase, organizerId),
  ])

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <PageHeader title="Overview" actions={<CommandPalette />} className="items-center" />
      <div className="@container">
        <div className={cn('grid gap-5 @2xl:grid-cols-2', race && '@[60rem]:grid-cols-3')}>
          <NextRaceCard race={race} failed={failed} />
          {race && <PlacesFilledCard raceId={race.id} categories={race.categories} />}
          <AttentionCard items={attention} className={cn(race && '@2xl:col-span-2 @[60rem]:col-span-1')} />
        </div>
      </div>
      <RegistrationsPerDayCard days={days} />
      <RecentRegistrationsCard rows={recent} />
    </div>
  )
}
