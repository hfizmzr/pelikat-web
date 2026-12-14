import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/service-role'
import { logAudit } from '@/lib/audit'
import { isValidUuid, parseFeePct, requireAdmin } from '@/lib/admin/commissions'

function firstRel<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null
  return Array.isArray(value) ? value[0] ?? null : value
}

function toNumOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export async function GET(request: Request) {
  const gate = await requireAdmin()
  if (gate.error) return gate.error

  const { searchParams } = new URL(request.url)
  const eventId = searchParams.get('eventId')
  const organizerId = searchParams.get('organizerId')

  if (eventId && !isValidUuid(eventId)) {
    return NextResponse.json({ success: false, error: 'Invalid eventId' }, { status: 400 })
  }
  if (organizerId && !isValidUuid(organizerId)) {
    return NextResponse.json({ success: false, error: 'Invalid organizerId' }, { status: 400 })
  }

  let eventsQuery = supabaseAdmin
    .from('events')
    .select('id, name, event_type, organizer_id, platform_fee_pct, photo_fee_pct, organizers:organizer_id (id, name)')
    .order('event_date', { ascending: false })
  if (eventId) eventsQuery = eventsQuery.eq('id', eventId)
  if (organizerId) eventsQuery = eventsQuery.eq('organizer_id', organizerId)

  let categoriesQuery = supabaseAdmin
    .from('race_categories')
    .select('id, event_id, organizer_id, name, price, platform_fee_pct, events:event_id (id, name, event_type, platform_fee_pct, photo_fee_pct)')
    .order('name', { ascending: true })
  if (eventId) categoriesQuery = categoriesQuery.eq('event_id', eventId)
  if (organizerId) categoriesQuery = categoriesQuery.eq('organizer_id', organizerId)

  let merchQuery = supabaseAdmin
    .from('merch_products')
    .select('id, event_id, organizer_id, name, price, platform_fee_pct, events:event_id (id, name), organizers:organizer_id (id, name)')
    .order('created_at', { ascending: false })
  if (eventId) merchQuery = merchQuery.eq('event_id', eventId)
  if (organizerId) merchQuery = merchQuery.eq('organizer_id', organizerId)

  const [settingsRes, eventsRes, categoriesRes, merchRes] = await Promise.all([
    supabaseAdmin
      .from('platform_settings')
      .select('key, value')
      .in('key', [
        'default_registration_fee_pct',
        'default_merch_fee_pct',
        'default_photo_fee_pct',
      ]),
    eventsQuery,
    categoriesQuery,
    merchQuery,
  ])

  const firstError =
    settingsRes.error || eventsRes.error || categoriesRes.error || merchRes.error
  if (firstError) {
    return NextResponse.json({ success: false, error: firstError.message }, { status: 500 })
  }

  const defaultsMap = new Map<string, number>()
  for (const row of settingsRes.data ?? []) {
    const parsed = Number(row.value)
    if (Number.isFinite(parsed)) defaultsMap.set(row.key, parsed)
  }

  const defaults = {
    registration: defaultsMap.get('default_registration_fee_pct') ?? 5,
    merch: defaultsMap.get('default_merch_fee_pct') ?? 5,
    photo: defaultsMap.get('default_photo_fee_pct') ?? 5,
  }

  const events = (eventsRes.data ?? []).map((ev) => {
    const org = firstRel(ev.organizers as { id: string; name: string } | { id: string; name: string }[] | null)
    const isVirtual = ev.event_type === 'virtual'
    const platformFeePct = toNumOrNull(ev.platform_fee_pct)
    const photoFeePct = isVirtual ? null : toNumOrNull(ev.photo_fee_pct)
    return {
      id: ev.id,
      name: ev.name,
      eventType: ev.event_type ?? null,
      organizerId: ev.organizer_id,
      organizerName: org?.name ?? 'Unknown organizer',
      platformFeePct,
      photoFeePct,
      effectiveRegistrationPct: platformFeePct ?? defaults.registration,
      effectivePhotoPct: isVirtual ? null : (photoFeePct ?? defaults.photo),
    }
  })

  const categories = (categoriesRes.data ?? []).map((cat) => {
    const ev = firstRel(
      cat.events as
        | {
            id: string
            name: string
            event_type: string | null
            platform_fee_pct: number | null
            photo_fee_pct: number | null
          }
        | {
            id: string
            name: string
            event_type: string | null
            platform_fee_pct: number | null
            photo_fee_pct: number | null
          }[]
        | null
    )
    const isVirtual = ev?.event_type === 'virtual'
    const platformFeePct = toNumOrNull(cat.platform_fee_pct)
    const eventPct = toNumOrNull(ev?.platform_fee_pct)
    const photoFeePct = isVirtual ? null : toNumOrNull(ev?.photo_fee_pct)
    return {
      id: cat.id,
      eventId: cat.event_id,
      eventName: ev?.name ?? 'Unknown event',
      eventType: ev?.event_type ?? null,
      name: cat.name,
      price: Number(cat.price ?? 0),
      platformFeePct,
      effectiveFeePct: platformFeePct ?? eventPct ?? defaults.registration,
      photoFeePct,
      effectivePhotoPct: isVirtual ? null : (photoFeePct ?? defaults.photo),
    }
  })

  const merchProducts = (merchRes.data ?? []).map((prod) => {
    const ev = firstRel(prod.events as { id: string; name: string } | { id: string; name: string }[] | null)
    const org = firstRel(prod.organizers as { id: string; name: string } | { id: string; name: string }[] | null)
    const platformFeePct = toNumOrNull(prod.platform_fee_pct)
    return {
      id: prod.id,
      eventId: prod.event_id ?? null,
      eventName: ev?.name ?? null,
      organizerId: prod.organizer_id,
      organizerName: org?.name ?? 'Unknown organizer',
      name: prod.name,
      price: Number(prod.price ?? 0),
      platformFeePct,
      effectiveFeePct: platformFeePct ?? defaults.merch,
    }
  })

  return NextResponse.json({
    success: true,
    defaults,
    events,
    categories,
    merchProducts,
  })
}

export async function PATCH(request: Request) {
  const gate = await requireAdmin()
  if (gate.error) return gate.error

  const body = await request.json().catch(() => null)
  const targetType = body?.targetType
  const targetId = body?.targetId

  if (targetType !== 'event' && targetType !== 'category' && targetType !== 'merch') {
    return NextResponse.json(
      { success: false, error: "targetType must be 'event', 'category', or 'merch'" },
      { status: 400 }
    )
  }
  if (!isValidUuid(targetId)) {
    return NextResponse.json({ success: false, error: 'Valid targetId is required' }, { status: 400 })
  }

  const hasPlatformFee = Object.prototype.hasOwnProperty.call(body, 'platformFeePct')
  const hasPhotoFee = Object.prototype.hasOwnProperty.call(body, 'photoFeePct')

  if (!hasPlatformFee && !hasPhotoFee) {
    return NextResponse.json(
      { success: false, error: 'At least one of platformFeePct or photoFeePct is required' },
      { status: 400 }
    )
  }
  if (hasPhotoFee && targetType !== 'event') {
    return NextResponse.json(
      { success: false, error: "photoFeePct override is only supported for targetType 'event'" },
      { status: 400 }
    )
  }

  const updateFields: Record<string, number | null> = {}
  const responseFields: Record<string, number | null> = {}

  if (hasPlatformFee) {
    const parsed = parseFeePct(body.platformFeePct, { allowNull: true })
    if (!parsed.ok) {
      return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
    }
    updateFields.platform_fee_pct = parsed.value
    responseFields.platformFeePct = parsed.value
  }

  if (hasPhotoFee) {
    const parsed = parseFeePct(body.photoFeePct, { allowNull: true })
    if (!parsed.ok) {
      return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
    }
    updateFields.photo_fee_pct = parsed.value
    responseFields.photoFeePct = parsed.value
  }

  if (targetType === 'event' && hasPhotoFee && updateFields.photo_fee_pct !== null) {
    const { data: eventRow, error: eventLookupError } = await supabaseAdmin
      .from('events')
      .select('id, event_type')
      .eq('id', targetId.trim())
      .maybeSingle()

    if (eventLookupError) {
      return NextResponse.json({ success: false, error: eventLookupError.message }, { status: 500 })
    }
    if (!eventRow) {
      return NextResponse.json({ success: false, error: 'Target record not found' }, { status: 404 })
    }
    if (eventRow.event_type === 'virtual') {
      return NextResponse.json(
        { success: false, error: 'Photo commission is only applicable to physical events' },
        { status: 400 }
      )
    }
  }

  const table =
    targetType === 'event'
      ? 'events'
      : targetType === 'category'
        ? 'race_categories'
        : 'merch_products'

  const { data, error } = await supabaseAdmin
    .from(table)
    .update(updateFields)
    .eq('id', targetId.trim())
    .select('id')
    .maybeSingle()

  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
  if (!data) {
    return NextResponse.json({ success: false, error: 'Target record not found' }, { status: 404 })
  }

  await logAudit(gate.supabase, 'commission_rate_updated', targetId.trim(), {
    target_type: targetType,
    ...updateFields,
  })

  return NextResponse.json({
    success: true,
    updated: {
      targetType,
      targetId: targetId.trim(),
      ...responseFields,
    },
  })
}
