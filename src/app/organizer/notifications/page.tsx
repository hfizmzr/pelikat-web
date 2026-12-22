import type { Metadata } from 'next'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { NotificationList, type InboxItem } from '@/components/notifications/notification-list'

export const metadata: Metadata = {
  title: 'Notifications - Pelikat',
  description: 'Notifications sent to your organizer account',
}

// Organizer mirror of /runner/notifications: same inbox data source
// (notifications table, user-scoped RLS) and the same NotificationList UI.
export default async function OrganizerNotificationsPage() {
  const supabase = await createClient()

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
    <div className="flex flex-col w-full min-h-full bg-background px-6 py-8">
      <div className="flex flex-col gap-5 max-w-2xl w-full mx-auto">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] leading-[36px] tracking-[-0.02em] font-medium text-foreground">Notifications</h1>
          <p className="text-[14px] leading-[20px] text-muted-foreground">Notifications sent to your organizer account.</p>
        </div>
        <NotificationList
          items={items}
          emptyText={
            <>
              Notifications sent to you will show up here. To send one to your runners, open an event from{' '}
              <Link href="/organizer/events" className="font-medium text-primary underline underline-offset-2">
                Events
              </Link>{' '}
              and choose Messages to runners.
            </>
          }
        />
      </div>
    </div>
  )
}
