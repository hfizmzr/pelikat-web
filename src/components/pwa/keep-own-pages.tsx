'use client'

import { useEffect } from 'react'
import { keepPagesOf } from '@/lib/bib-cache'
import { createClient } from '@/lib/supabase/client'

/** Removes pages another account left on this phone. Shows nothing. */
export function KeepOwnPages() {
  useEffect(() => {
    void createClient()
      .auth.getSession()
      .then(({ data }) => {
        // From the session, not the page: offline, the page can be an older copy.
        if (data.session) return keepPagesOf(data.session.user.id)
      })
      .catch(() => {})
  }, [])
  return null
}
