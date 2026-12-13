import { NextResponse } from 'next/server'
import { REPC_SCANNER_TOKEN_HEADER } from '@/lib/repc'
import { linkErrorResponse, loadScannerSession } from '@/lib/repc-server'

// First call of the part-timer scan page, then polled to lock the page
// as soon as the organizer revokes the link.
export async function GET(request: Request) {
  const token = request.headers.get(REPC_SCANNER_TOKEN_HEADER)
  if (!token) return linkErrorResponse('invalid')

  const loaded = await loadScannerSession(token.trim())
  if (!loaded.ok) return loaded.response

  const { session } = loaded
  return NextResponse.json(
    {
      link_status: 'valid',
      event: { id: session.eventId, name: session.eventName, date: session.eventDate },
      label: session.label,
      expires_at: session.expiresAt,
      shirt_stock: session.shirtStock,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
