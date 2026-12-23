'use client'

import { useEffect } from 'react'
import { saveBibPage } from '@/lib/bib-cache'

/** Saves the bib page at `path`, so it opens without a connection. Shows nothing. */
export function SaveBibOffline({ path }: { path: string }) {
  useEffect(() => {
    void saveBibPage(path)
  }, [path])
  return null
}
