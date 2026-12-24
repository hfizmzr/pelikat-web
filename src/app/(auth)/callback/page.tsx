'use client'

import { LoaderCircle } from 'lucide-react'
import { Suspense, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { redirectAfterLogin } from '@/lib/auth/redirectAfterLogin'

function CallbackContent() {
  const router = useRouter()
  const params = useSearchParams()
  const code = params.get('code')
  const supabase = createClient()

  useEffect(() => {
    if (!code) {
      router.push('/login?error=no-code')
      return
    }

    const process = async () => {
      const { data, error } = await supabase.auth.exchangeCodeForSession(code)

      if (error || !data?.user) {
        router.push('/login?error=auth-failed')
        return
      }

      await redirectAfterLogin(data.user, router, supabase)
    }

    process()
  }, [code, router, supabase])

  return null
}

export default function CallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-background">
          <div className="text-center">
            <LoaderCircle aria-hidden="true" className="mx-auto mb-4 size-8 animate-spin text-muted-foreground" />
            <p className="text-muted-foreground">Processing login...</p>
          </div>
        </div>
      }
    >
      <CallbackContent />
    </Suspense>
  )
}
