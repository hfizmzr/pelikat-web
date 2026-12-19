import { createClient } from '@/lib/supabase/server'
import { getUserRole } from '@/lib/auth/requireRole'
import { NextResponse } from 'next/server'

export async function GET() {
  const supabase = await createClient()
  const { data: authData, error: authError } = await supabase.auth.getUser()

  if (!authData.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (getUserRole(authData.user) !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const checks: Record<string, { status: 'healthy' | 'degraded' | 'unhealthy'; message: string }> = {}

  const { error } = await supabase.from('organizers').select('id').limit(1)
  if (!error) {
    checks.database = { status: 'healthy', message: 'Database connection successful' }
  } else {
    checks.database = { status: 'unhealthy', message: error.message }
  }

  if (!authError) {
    checks.auth = { status: 'healthy', message: 'Auth service operational' }
  } else {
    checks.auth = { status: 'unhealthy', message: authError.message }
  }

  const resendApiKey = process.env.RESEND_API_KEY
  if (resendApiKey) {
    checks.email = { status: 'healthy', message: 'Email service configured' }
  } else {
    checks.email = { status: 'degraded', message: 'Email service not configured' }
  }

  const overallStatus = Object.values(checks).some((c) => c.status === 'unhealthy')
    ? 'unhealthy'
    : Object.values(checks).some((c) => c.status === 'degraded')
      ? 'degraded'
      : 'healthy'

  return NextResponse.json({
    status: overallStatus,
    timestamp: new Date().toISOString(),
    checks,
  })
}
