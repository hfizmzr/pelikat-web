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
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-md border-border">
        <CardHeader className="text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-destructive/10">
            <AlertCircle className="h-8 w-8 text-destructive" />
          </div>
          <CardTitle className="text-2xl">Account inactive</CardTitle>
          <CardDescription>
            Your organizer workspace is pending approval or currently deactivated
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {organizer && (
            <div className="rounded-lg border bg-muted/50 p-4 space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Workspace</span>
                <span className="font-medium">{organizer.name}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Slug</span>
                <span className="font-medium">{organizer.slug}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Status</span>
                <span className="font-medium text-destructive">Inactive</span>
              </div>
            </div>
          )}

          <p className="text-center text-sm text-muted-foreground">
            Only approved, active organizer accounts can manage events and check-ins. Contact Pelikat Admin if you need help activating your account.
          </p>

          <div className="flex flex-col gap-3">
            <Button asChild variant="outline">
              <a href={mailtoLink}>
                <Mail className="mr-2 h-4 w-4" />
                Contact admin
              </a>
            </Button>
            <Button variant="outline" onClick={handleSignOut}>
              <LogOut className="mr-2 h-4 w-4" />
              Sign out
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
