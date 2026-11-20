import { StatusTag } from '@/components/ui/status-tag'

/** Physical/virtual tag for organizer event lists. Unknown or missing event_type → no tag. */
export function EventTypeTag({ eventType }: { eventType: string | null | undefined }) {
  if (eventType === 'virtual') return <StatusTag tone="primary">Virtual run</StatusTag>
  if (eventType === 'physical') return <StatusTag tone="secondary">Physical</StatusTag>
  return null
}
