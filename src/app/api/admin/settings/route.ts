import { createClient } from '@/lib/supabase/server'
import { getUserRole } from '@/lib/auth/requireRole'
import { COMMISSION_SETTING_KEYS, parseFeePct } from '@/lib/admin/commissions'
import { NextResponse } from 'next/server'

export async function GET() {
  const supabase = await createClient()

  const { data: user } = await supabase.auth.getUser()
  if (!user.user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }

  const role = getUserRole(user.user)
  if (role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
  }

  const { data, error } = await supabase
    .from('platform_settings')
    .select('*')
    .order('key')

  if (error) {
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    )
  }

  const settings: Record<string, unknown> = {}
  for (const row of data || []) {
    settings[row.key] = row.value
  }

  return NextResponse.json({ success: true, data: settings })
}

export async function PATCH(request: Request) {
  const supabase = await createClient()

  const { data: user } = await supabase.auth.getUser()
  if (!user.user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }

  const role = getUserRole(user.user)
  if (role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
  }

  const body = await request.json()
  const { settings } = body

  if (!settings || typeof settings !== 'object') {
    return NextResponse.json(
      { success: false, error: 'Invalid request body' },
      { status: 400 }
    )
  }

  const updates = []
  for (const [key, value] of Object.entries(settings)) {
    if (COMMISSION_SETTING_KEYS.has(key)) {
      const parsed = parseFeePct(value, { allowNull: false })
      if (!parsed.ok) {
        return NextResponse.json(
          { success: false, error: parsed.error },
          { status: 400 }
        )
      }

      const { error, count } = await supabase
        .from('platform_settings')
        .update(
          {
            value: parsed.value,
            updated_by: user.user.id,
          },
          { count: 'exact' }
        )
        .eq('key', key)

      if (error) {
        return NextResponse.json(
          { success: false, error: error.message },
          { status: 500 }
        )
      }

      if (!count) {
        return NextResponse.json(
          { success: false, error: `Unknown setting key: ${key}` },
          { status: 404 }
        )
      }
    } else {
      const { error, count } = await supabase
        .from('platform_settings')
        .update(
          {
            value,
            updated_by: user.user.id,
          },
          { count: 'exact' }
        )
        .eq('key', key)

      if (error) {
        return NextResponse.json(
          { success: false, error: error.message },
          { status: 500 }
        )
      }

      if (!count) {
        // All platform_settings rows are seeded by migrations; 0 rows
        // updated means an unknown key (upsert is not an option: RLS
        // grants only SELECT + UPDATE — migration 073 — so an INSERT
        // would always be denied).
        return NextResponse.json(
          { success: false, error: `Unknown setting key: ${key}` },
          { status: 404 }
        )
      }
    }

    updates.push(key)
  }

  return NextResponse.json({
    success: true,
    data: { updated: updates },
  })
}
