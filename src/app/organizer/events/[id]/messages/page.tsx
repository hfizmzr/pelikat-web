import type { Metadata } from 'next'
import { ChevronDown, CircleAlert, Eye, Mail, Smartphone } from 'lucide-react'
import { notFound } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { PageHeader } from '@/components/app/page-header'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { StatusTag } from '@/components/ui/status-tag'
import { BroadcastComposer } from '@/components/notifications/broadcast-composer'

export const metadata: Metadata = {
  title: 'Messages - Pelikat',
  description: 'Send broadcast messages to registered runners',
}

interface BroadcastHistoryRow {
  id: string
  subject: string
  body: string
  send_email: boolean
  send_push: boolean
  recipient_count: number
  created_at: string
  sent_by_email: string | null
  email_sent: number
  email_failed: number
  email_pending: number
  push_sent: number
  push_no_device: number
  read_count: number
}

export default async function OrganizerEventMessagesPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, supabase] = await Promise.all([params, createClient()])

  const { data: event } = await supabase.from('events').select('id, name').eq('id', id).single()
  if (!event) notFound()

  const [{ data: confirmed }, { data: history, error: historyError }] = await Promise.all([
    // Same audience as send_event_broadcast: paid or complimentary registrations
    supabase
      .from('registrations')
      .select('runner_id, guest_email')
      .eq('event_id', id)
      .in('payment_status', ['paid', 'waived']),
    supabase.rpc('get_event_broadcasts', { p_event_id: id }),
  ])

  const accountCount = (confirmed ?? []).filter((r) => r.runner_id).length
  const recipientCount = accountCount + (confirmed ?? []).filter((r) => !r.runner_id && r.guest_email).length
  const broadcasts = (history ?? []) as BroadcastHistoryRow[]

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <PageHeader
        back={{ href: `/organizer/events/${id}`, label: 'Back to event' }}
        title="Messages"
        description={`Broadcast updates to runners registered for ${event.name}`}
      />

      <BroadcastComposer
        eventId={id}
        eventName={event.name}
        recipientCount={recipientCount}
        accountCount={accountCount}
      />

      <Card className="gap-3">
        <CardHeader>
          <CardTitle className="text-lg leading-snug">Sent messages</CardTitle>
          <CardDescription>Delivery updates within a minute of sending</CardDescription>
        </CardHeader>
        <CardContent>
          {historyError ? (
            <p role="alert" className="text-destructive">Could not load message history: {historyError.message}</p>
          ) : broadcasts.length === 0 ? (
            <p className="py-6 text-center text-muted-foreground">No messages sent for this event yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {broadcasts.map((b) => {
                const emailTarget = Number(b.email_sent) + Number(b.email_failed) + Number(b.email_pending)
                return (
                  <li key={b.id} className="py-1">
                    <details className="group">
                      <summary className="flex min-h-14 cursor-pointer list-none items-start gap-3 rounded-2xl py-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
                        <div className="flex min-w-0 flex-1 flex-col gap-2 lg:flex-row lg:items-start lg:justify-between lg:gap-4">
                          <div className="min-w-0">
                            <p className="font-medium wrap-break-word">{b.subject}</p>
                            <p className="text-[13px] wrap-anywhere text-muted-foreground">
                              {new Date(b.created_at).toLocaleString('en-MY', { dateStyle: 'medium', timeStyle: 'short' })}
                              {b.sent_by_email ? ` · ${b.sent_by_email}` : ''} · {b.recipient_count} recipients
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-1.5 lg:shrink-0">
                            {b.send_email && (
                              <StatusTag tone="neutral" icon={Mail}>
                                {b.email_sent}/{emailTarget} emailed
                              </StatusTag>
                            )}
                            {b.send_email && Number(b.email_failed) > 0 && (
                              <StatusTag tone="destructive" icon={CircleAlert}>{b.email_failed} failed</StatusTag>
                            )}
                            {b.send_push && (
                              <StatusTag tone="neutral" icon={Smartphone}>{b.push_sent} pushed</StatusTag>
                            )}
                            <StatusTag tone="neutral" icon={Eye}>{b.read_count} read in app</StatusTag>
                          </div>
                        </div>
                        <ChevronDown aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                      </summary>
                      <p className="mb-3 rounded-2xl bg-muted p-4 text-sm wrap-break-word whitespace-pre-line">{b.body}</p>
                    </details>
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
