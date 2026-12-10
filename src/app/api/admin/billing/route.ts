import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/service-role'
import { getUserRole } from '@/lib/auth/requireRole'
import { NextResponse } from 'next/server'

export async function GET() {
  const supabase = await createClient()
  const { data: authData } = await supabase.auth.getUser()

  if (!authData.user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }

  const role = getUserRole(authData.user)
  if (role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
  }

  // 1. Fetch organizers for active/inactive account counts
  const { data: organizers } = await supabaseAdmin
    .from('organizers')
    .select('id, is_active')

  const activeOrganizers = organizers?.filter((o) => o.is_active) ?? []
  const totalOrganizers = organizers?.length ?? 0

  // 2. Fetch paid registrations with categories to calculate GPV (Gross Platform Volume)
  const { data: paidRegs } = await supabaseAdmin
    .from('registrations')
    .select(`
      id,
      bib_number,
      payment_status,
      created_at,
      events:event_id (id, name),
      race_categories:category_id (id, name, price),
      organizers:organizer_id (id, name, slug)
    `)
    .eq('payment_status', 'paid')
    .order('created_at', { ascending: false })
    .limit(100)

  // 3. Pending registrations
  const { count: pendingCount } = await supabaseAdmin
    .from('registrations')
    .select('id', { count: 'exact', head: true })
    .eq('payment_status', 'pending')

  let grossPlatformVolume = 0
  for (const reg of paidRegs || []) {
    const price = Number((reg.race_categories as { price?: number } | null)?.price || 0)
    grossPlatformVolume += price
  }

  // 4. Recent paid registration transactions
  const transactions = (paidRegs || []).slice(0, 20).map((reg) => {
    const price = Number((reg.race_categories as { price?: number } | null)?.price || 0)
    const eventName = (reg.events as { name?: string } | null)?.name || 'Event Registration'
    const orgName = (reg.organizers as { name?: string } | null)?.name || 'Platform Tenant'
    return {
      id: reg.id,
      tenant: orgName,
      description: `${eventName} (BIB #${reg.bib_number})`,
      plan: 'Registration Fee',
      amount: `RM ${price.toFixed(2)}`,
      rawAmount: price,
      date: new Date(reg.created_at).toISOString().slice(0, 10),
      status: 'paid',
    }
  })

  return NextResponse.json({
    success: true,
    summary: {
      activeOrganizers: activeOrganizers.length,
      totalTenants: totalOrganizers,
      grossVolume: `RM ${grossPlatformVolume.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      pendingCount: pendingCount ?? 0,
      overdueCount: organizers?.filter((o) => !o.is_active).length ?? 0,
    },
    invoices: transactions,
  })
}
