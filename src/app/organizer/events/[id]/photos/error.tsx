'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export default function OrganizerEventPhotosError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const params = useParams<{ id: string }>()
  const eventHref = params?.id ? `/organizer/events/${params.id}` : '/organizer/events'

  return (
    <div className="px-4 pt-2 pb-8 sm:px-6">
      <Card className="mx-auto max-w-2xl">
        <CardHeader>
          <div className="flex items-center gap-2 text-destructive">
            <AlertCircle aria-hidden="true" className="size-5" />
            <CardTitle>Could not load photo management</CardTitle>
          </div>
          <CardDescription>
            There was a problem loading photos for this event. You can retry or return to the event overview.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error.digest && (
            <p className="text-[13px] text-muted-foreground">Reference: {error.digest}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => reset()}>
              Try again
            </Button>
            <Button asChild variant="outline">
              <Link href={eventHref}>Back to event</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
