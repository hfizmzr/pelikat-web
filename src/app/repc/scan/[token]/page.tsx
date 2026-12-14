import type { Metadata } from 'next'
import { ScannerLinkClient } from '@/components/repc/scanner-link-client'

export const metadata: Metadata = {
  title: 'REPC scanner - Pelikat',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

// Public part-timer scanner (Track 4). No session: every API call carries the
// token, and the database checks it (expiry, revocation, event) on each call.
export default async function RepcScannerLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return <ScannerLinkClient token={token} />
}
