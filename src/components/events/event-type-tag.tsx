import { StatusTag } from '@/components/ui/status-tag'

/** Physical/virtual tag for organizer event lists. Unknown or missing event_type → no tag. */
export function EventTypeTag({ eventType }: { eventType: string | null | undefined }) {
  if (eventType === 'virtual') return <StatusTag tone="primary">Virtual run</StatusTag>
  // Physical = amber (warning) vs Virtual run = teal (primary): the tag's only
  // coloured element is its dot, and the neutral secondary dot read as
  // "no status" next to real status tags in the event list.
  if (eventType === 'physical') return <StatusTag tone="warning">Physical</StatusTag>
  return null
}
