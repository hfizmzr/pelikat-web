import { MapPin, Smartphone } from 'lucide-react'
import { StatusTag } from '@/components/ui/status-tag'

/** Physical/virtual tag for organizer event lists. Unknown or missing event_type → no tag. */
export function EventTypeTag({ eventType }: { eventType: string | null | undefined }) {
  if (eventType === 'virtual') return <StatusTag tone="primary" icon={Smartphone}>Virtual run</StatusTag>
  // Neutral, not amber: amber means something is waiting on the organizer.
  if (eventType === 'physical') return <StatusTag tone="neutral" icon={MapPin}>Physical</StatusTag>
  return null
}
