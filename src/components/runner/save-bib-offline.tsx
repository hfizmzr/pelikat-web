'use client'

import { useEffect } from 'react'
import { saveBibPage } from '@/lib/bib-cache'
import { createClient } from '@/lib/supabase/client'

/** Saves the bib page at `path`, so it opens without a connection. Shows nothing. */
export function SaveBibOffline({ path }: { path: string }) {
  useEffect(() => {
    void createClient()
      .auth.getSession()
      .then(({ data }) => {
        if (data.session) return saveBibPage(path, data.session.user.id)
      })
      .catch(() => {})
  }, [path])
  return null
}
