import type { Metadata } from 'next'
import { TopBar } from '@/components/app/top-bar'
import { createClient } from '@/lib/supabase/server'
import { NotificationList, type InboxItem } from '@/components/notifications/notification-list'
import { PushSettingsCard } from '@/components/notifications/push-settings-card'

export const metadata: Metadata = {
  title: 'Notifications - Pelikat',
  description: 'Registration confirmations, results and organizer messages',
}

export default async function RunnerNotificationsPage() {
  const supabase = await createClient()

  // RLS returns only the signed-in runner's rows
  const { data } = await supabase
    .from('notifications')
    .select('id, kind, title, body, url, read_at, created_at, events(name)')
    .order('created_at', { ascending: false })
    .limit(50)

  const items: InboxItem[] = (data ?? []).map((n) => {
    const event = Array.isArray(n.events) ? n.events[0] : n.events
    return {
      id: n.id,
      kind: n.kind,
      title: n.title,
      body: n.body,
      url: n.url,
      read_at: n.read_at,
      created_at: n.created_at,
      event_name: event?.name ?? null,
    }
  })

  return (
    <div className="flex w-full flex-col">
      <TopBar href="/runner" title="Notifications" />
      <div className="flex flex-col gap-5 px-5 pt-1 pb-6">
        <PushSettingsCard />
        <NotificationList items={items} />
      </div>
    </div>
  )
}
