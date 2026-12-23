'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { clearSavedPages } from '@/lib/bib-cache'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { AlertCircle, Mail, LogOut, Loader2 } from 'lucide-react'

interface Organizer {
  id: string
  name: string
  slug: string
  contact_email: string | null
  is_active: boolean
}

export default function AccountInactivePage() {
  const router = useRouter()
  const supabase = createClient()
  const [organizer, setOrganizer] = useState<Organizer | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function loadOrganizer() {
      const { data: { user } } = await supabase.auth.getUser()

      if (!user?.app_metadata?.organizer_id) {
        router.push('/')
        return
      }

      const { data } = await supabase
        .from('organizers')
        .select('id, name, slug, contact_email, is_active')
        .eq('id', user.app_metadata.organizer_id)
        .maybeSingle()

      if (data?.is_active) {
        router.replace('/organizer')
        return
      }

      if (data) {
        setOrganizer(data)
      }
      setLoading(false)
    }

    loadOrganizer()
  }, [router, supabase])

  const handleSignOut = async () => {
    await supabase.auth.signOut()
    await clearSavedPages()
    router.push('/login?switchAccount=1')
  }

  const mailtoLink = organizer
    ? `mailto:admin@pelikat.com?subject=${encodeURIComponent(`Organizer Account Activation - ${organizer.name}`)}&body=${encodeURIComponent(`Hello,\n\nOur organizer account "${organizer.name}" (slug: ${organizer.slug}) is currently inactive or pending approval.\n\nContact email: ${organizer.contact_email || 'N/A'}\n\nThank you.`)}`
    : 'mailto:admin@pelikat.com?subject=Organizer Account Support'

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Loader2 aria-label="Loading" className="size-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="justify-items-center text-center">
          <div className="mb-3 flex size-16 items-center justify-center rounded-3xl bg-destructive/10 text-destructive">
            <AlertCircle aria-hidden="true" className="size-8" />
          </div>
          <CardTitle className="text-2xl">Account inactive</CardTitle>
          <CardDescription className="text-base text-pretty">
            Your organizer workspace is pending approval or currently deactivated
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          {organizer && (
            <div className="rounded-2xl bg-muted px-4 py-2">
              <div className="flex justify-between gap-4 py-2 text-sm">
                <span className="text-muted-foreground">Workspace</span>
                <span className="min-w-0 text-right font-medium wrap-anywhere">{organizer.name}</span>
              </div>
              <div className="flex justify-between gap-4 py-2 text-sm">
                <span className="text-muted-foreground">Slug</span>
                <span className="min-w-0 text-right font-medium wrap-anywhere">{organizer.slug}</span>
              </div>
              <div className="flex justify-between gap-4 py-2 text-sm">
                <span className="text-muted-foreground">Status</span>
                <span className="font-medium text-destructive">Inactive</span>
              </div>
            </div>
          )}

          <p className="text-center text-sm text-pretty text-muted-foreground">
            Only approved, active organizer accounts can manage events and check-ins. Contact Pelikat Admin if you need help activating your account.
          </p>

          <div className="flex flex-col gap-3">
            <Button asChild size="lg">
              <a href={mailtoLink}>
                <Mail />
                Contact admin
              </a>
            </Button>
            <Button size="lg" variant="outline" onClick={handleSignOut}>
              <LogOut />
              Sign out
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
