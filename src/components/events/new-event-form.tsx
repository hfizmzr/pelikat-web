'use client'

import { Footprints, LoaderCircle, Shirt } from "lucide-react"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { logAudit } from '@/lib/audit'
import { fromMalaysiaDateTimeLocal, MERCH_SIZE_PRESETS } from '@/lib/merch'
import { PageHeader } from '@/components/app/page-header'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

const SHIRT_SIZES = MERCH_SIZE_PRESETS

type ShirtSize = (typeof SHIRT_SIZES)[number]

interface FormData {
  name: string
  description: string
  event_date: string
  event_type: 'physical' | 'virtual'
  location: string
  target_km: string
  status: string
  reg_open: string
  reg_close: string
}

interface FormErrors {
  name?: string
  event_date?: string
  reg_open?: string
  reg_close?: string
  target_km?: string
  submit?: string
}

function createEmptyInventory(): Record<ShirtSize, string> {
  return { XS: '0', S: '0', M: '0', L: '0', XL: '0', XXL: '0' }
}

function parseInventoryQuantity(value: string) {
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed) || parsed < 0) return 0
  return parsed
}

export function NewEventForm({ redirectVirtual = false }: { redirectVirtual?: boolean }) {
  const router = useRouter()
  const supabase = createClient()

  const [loading, setLoading] = useState(false)
  const [errors, setErrors] = useState<FormErrors>({})
  const [shirtInventory, setShirtInventory] = useState<Record<ShirtSize, string>>(createEmptyInventory)
  const [formData, setFormData] = useState<FormData>({
    name: '', description: '', event_date: '', event_type: 'physical', location: '',
    target_km: '', status: 'draft', reg_open: '', reg_close: '',
  })

  const backHref = redirectVirtual ? '/organizer/mobile/events' : '/organizer/events'

  const validate = (): boolean => {
    const newErrors: FormErrors = {}
    if (!formData.name.trim()) newErrors.name = 'Event name is required'
    if (!formData.event_date) newErrors.event_date = 'Event date is required'
    if (formData.event_type === 'virtual' && (!formData.target_km || Number(formData.target_km) <= 0)) {
      newErrors.target_km = 'Target distance is required for virtual runs (km, min 0.1)'
    }
    // An unreadable date would be saved as "no limit".
    for (const key of ['reg_open', 'reg_close'] as const) {
      if (formData[key] && !fromMalaysiaDateTimeLocal(formData[key])) {
        newErrors[key] = 'Check this date. The year must have 4 digits.'
      }
    }
    setErrors(newErrors)
    return Object.keys(newErrors).length === 0
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!validate()) return
    setLoading(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return router.push('/login')
      const organizerId = user.app_metadata?.organizer_id
      if (!organizerId) return router.push('/login')

      const { data: event, error } = await supabase
        .from('events')
        .insert({
          organizer_id: organizerId,
          name: formData.name.trim(),
          description: formData.description.trim() || null,
          event_date: formData.event_date,
          event_type: formData.event_type,
          target_distance_km: formData.event_type === 'virtual' ? Number(formData.target_km) : null,
          location: formData.event_type === 'virtual' ? null : (formData.location.trim() || null),
          status: formData.status,
          reg_open: fromMalaysiaDateTimeLocal(formData.reg_open),
          reg_close: fromMalaysiaDateTimeLocal(formData.reg_close),
        })
        .select('id')
        .single()
      if (error) throw error

      try {
        if (formData.event_type === 'physical') {
          const inventoryRows = SHIRT_SIZES.map((size) => ({
            event_id: event.id,
            organizer_id: organizerId,
            size,
            initial_qty: parseInventoryQuantity(shirtInventory[size]),
            claimed_qty: 0,
          }))
          const { error: inventoryError } = await supabase.from('event_shirt_inventory').upsert(inventoryRows, { onConflict: 'event_id,size' })
          if (inventoryError) throw inventoryError
        }
      } catch (setupError) {
        // The event insert succeeded but its setup failed — remove the
        // half-created event and confirm the cleanup actually happened
        // (an RLS/constraint failure would otherwise leave a duplicate
        // on retry).
        const { data: deleted, error: deleteError } = await supabase
          .from('events')
          .delete()
          .eq('id', event.id)
          .select('id')
        if (deleteError || !deleted?.length) {
          throw new Error(
            'Event setup failed and it could not be removed automatically — check your event list for a leftover draft.'
          )
        }
        throw setupError
      }

      await logAudit(supabase, 'organizer_create_event', event.id, { name: formData.name, event_date: formData.event_date, event_type: formData.event_type })
      if (redirectVirtual) {
        router.push('/organizer/mobile/events')
      } else if (formData.event_type === 'virtual') {
        router.push(`/organizer/events/${event.id}/categories`)
      } else {
        router.push(`/organizer/events/${event.id}/repc`)
      }
    } catch (error) {
      console.error('Error creating event:', error)
      setErrors({
        submit: error instanceof Error && error.message
          ? `Failed to create event: ${error.message}`
          : 'Failed to create event. Please try again.',
      })
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <PageHeader back={{ href: backHref, label: 'Back to events' }} title="Create event" />

      <form onSubmit={handleSubmit} className="@container flex flex-col gap-4">
        <Card>
          <CardContent className="grid grid-cols-1 gap-5 max-sm:px-5 @2xl:grid-cols-2">
            <div className="flex flex-col gap-2 @2xl:col-span-2">
              <Label htmlFor="event-name">Event name *</Label>
              <Input
                id="event-name"
                type="text"
                placeholder="e.g., KL Marathon 2027"
                value={formData.name}
                onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                aria-invalid={!!errors.name}
                aria-describedby={errors.name ? 'event-name-error' : undefined}
              />
              {errors.name && <p id="event-name-error" className="text-[13px] text-destructive">{errors.name}</p>}
            </div>
            <div className="flex flex-col gap-2 @2xl:col-span-2">
              <Label htmlFor="event-description">Description</Label>
              <Textarea
                id="event-description"
                placeholder="Describe your event..."
                value={formData.description}
                onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                rows={4}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="event-date">Event date *</Label>
              <Input
                id="event-date"
                type="date"
                value={formData.event_date}
                onChange={(e) => setFormData(prev => ({ ...prev, event_date: e.target.value }))}
                aria-invalid={!!errors.event_date}
                aria-describedby={errors.event_date ? 'event-date-error' : undefined}
              />
              {errors.event_date && <p id="event-date-error" className="text-[13px] text-destructive">{errors.event_date}</p>}
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="event-type">Event type *</Label>
              <Select
                value={formData.event_type}
                onValueChange={(v) => setFormData(prev => ({ ...prev, event_type: v as FormData['event_type'] }))}
              >
                <SelectTrigger id="event-type" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="physical">Physical event</SelectItem>
                  <SelectItem value="virtual">Virtual run</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {formData.event_type === 'virtual' && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="event-target">Target distance (km)</Label>
                <Input
                  id="event-target"
                  type="number"
                  min="0.1"
                  step="0.1"
                  placeholder="e.g., 21.1"
                  value={formData.target_km}
                  onChange={(e) => setFormData(prev => ({ ...prev, target_km: e.target.value }))}
                  aria-invalid={!!errors.target_km}
                  aria-describedby={errors.target_km ? 'event-target-error' : undefined}
                />
                {errors.target_km && <p id="event-target-error" className="text-[13px] text-destructive">{errors.target_km}</p>}
              </div>
            )}
            {formData.event_type === 'physical' && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="event-location">Location</Label>
                <Input
                  id="event-location"
                  type="text"
                  placeholder="e.g., Kuala Lumpur, Malaysia"
                  value={formData.location}
                  onChange={(e) => setFormData(prev => ({ ...prev, location: e.target.value }))}
                />
              </div>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="event-reg-open">Registration opens</Label>
              <Input
                id="event-reg-open"
                type="datetime-local"
                value={formData.reg_open}
                onChange={(e) => setFormData(prev => ({ ...prev, reg_open: e.target.value }))}
                aria-invalid={!!errors.reg_open}
                aria-describedby={errors.reg_open ? 'event-reg-open-error' : undefined}
              />
              {errors.reg_open && <p id="event-reg-open-error" className="text-[13px] text-destructive">{errors.reg_open}</p>}
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="event-reg-close">Registration closes</Label>
              <Input
                id="event-reg-close"
                type="datetime-local"
                value={formData.reg_close}
                onChange={(e) => setFormData(prev => ({ ...prev, reg_close: e.target.value }))}
                aria-invalid={!!errors.reg_close}
                aria-describedby={errors.reg_close ? 'event-reg-close-error' : undefined}
              />
              {errors.reg_close && <p id="event-reg-close-error" className="text-[13px] text-destructive">{errors.reg_close}</p>}
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="event-status">Status</Label>
              <Select
                value={formData.status}
                onValueChange={(v) => setFormData(prev => ({ ...prev, status: v }))}
              >
                <SelectTrigger id="event-status" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="draft">Draft</SelectItem>
                  <SelectItem value="published">Published</SelectItem>
                  <SelectItem value="closed">Closed</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        {/* Inventory Section (physical events only) */}
        {formData.event_type === 'physical' && (
          <Card className="gap-5">
            <div className="flex items-center gap-3.5 px-5 sm:px-6">
              <span
                aria-hidden="true"
                className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-secondary text-secondary-foreground"
              >
                <Shirt className="size-5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-lg leading-snug font-semibold text-balance">Race Entry Pack Collection (REPC) shirt inventory</h2>
                <p className="text-sm text-muted-foreground">Initial race kit stock by size for runner pickup</p>
              </div>
            </div>
            <CardContent className="grid grid-cols-3 gap-4 max-sm:px-5 @2xl:grid-cols-6">
              {SHIRT_SIZES.map((size) => (
                <div key={size} className="flex flex-col gap-2">
                  <Label htmlFor={`shirt-${size}`} className="justify-center">{size}</Label>
                  <Input
                    id={`shirt-${size}`}
                    type="number"
                    min={0}
                    value={shirtInventory[size]}
                    onChange={(e) => setShirtInventory(curr => ({ ...curr, [size]: e.target.value }))}
                    className="text-center tabular-nums"
                  />
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {formData.event_type === 'virtual' && (
          <div className="flex items-start gap-3 rounded-3xl bg-secondary p-5 text-secondary-foreground">
            <Footprints aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
            <p>
              Virtual run: no venue, race-kit collection or physical bibs.
              Participants submit their runs and sync to a live leaderboard.
              Next: add distance categories for the run.
            </p>
          </div>
        )}

        {errors.submit && (
          <p role="alert" className="rounded-2xl bg-destructive/10 p-4 text-destructive">{errors.submit}</p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="lg" onClick={() => router.push(backHref)}>
            Cancel
          </Button>
          <Button type="submit" size="lg" disabled={loading}>
            {loading ? (
              <>
                <LoaderCircle className="animate-spin" />
                Creating...
              </>
            ) : (
              'Create event'
            )}
          </Button>
        </div>
      </form>
    </div>
  )
}
