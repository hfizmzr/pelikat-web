'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { LoaderCircle, RotateCcw } from 'lucide-react'
import { AdminCard } from '@/components/admin/admin-card'
import { toast } from 'sonner'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

interface CommissionEvent {
  id: string
  name: string
  eventType?: string | null
  organizerId: string | null
  organizerName: string
  platformFeePct: number | null
  photoFeePct: number | null
  effectiveRegistrationPct: number
  effectivePhotoPct: number | null
}

interface CommissionCategory {
  id: string
  eventId: string
  eventName: string
  eventType?: string | null
  name: string
  price: number
  platformFeePct: number | null
  effectiveFeePct: number
  photoFeePct?: number | null
  effectivePhotoPct?: number | null
}

interface CommissionMerch {
  id: string
  eventId: string | null
  eventName: string | null
  organizerId: string | null
  organizerName: string
  name: string
  price: number
  platformFeePct: number | null
  effectiveFeePct: number
}

interface CommissionsPayload {
  defaults: { registration: number; merch: number; photo: number }
  events: CommissionEvent[]
  categories: CommissionCategory[]
  merchProducts: CommissionMerch[]
}

function parseOptionalPct(raw: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, value: null }
  const n = Number(trimmed)
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    return { ok: false, error: 'Commission percentage must be between 0 and 100' }
  }
  return { ok: true, value: Number(n.toFixed(2)) }
}

function fmtInput(val: number | null | undefined): string {
  return val == null ? '' : String(val)
}

type Drafts = Record<string, string>

/** Freshly loaded values, except boxes edited since the last load. */
function keepEdited(loaded: Drafts, lastLoaded: Drafts, current: Drafts): Drafts {
  return Object.fromEntries(
    Object.entries(loaded).map(([id, value]) => [
      id,
      id in current && current[id] !== lastLoaded[id] ? current[id] : value,
    ]),
  )
}

export function CommissionOverridesCard({ refreshKey = 0 }: { refreshKey?: number }) {
  const [data, setData] = useState<CommissionsPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [eventFilter, setEventFilter] = useState<string>('all')
  const [savingKey, setSavingKey] = useState<string | null>(null)

  // Local draft string maps keyed by target ID
  const [eventPhotoDrafts, setEventPhotoDrafts] = useState<Record<string, string>>({})
  const [categoryDrafts, setCategoryDrafts] = useState<Record<string, string>>({})
  const [merchDrafts, setMerchDrafts] = useState<Record<string, string>>({})

  const lastLoaded = useRef<{ photo: Drafts; category: Drafts; merch: Drafts }>({ photo: {}, category: {}, merch: {} })

  const fetchCommissions = useCallback(async (keepEdits = false) => {
    try {
      const res = await fetch('/api/admin/commissions')
      const json = await res.json()
      if (json.success) {
        const payload: CommissionsPayload = {
          defaults: json.defaults,
          events: json.events ?? [],
          categories: json.categories ?? [],
          merchProducts: json.merchProducts ?? [],
        }
        setData(payload)
        const photoDrafts: Record<string, string> = {}
        for (const cat of payload.categories) {
          if (cat.eventType !== 'virtual' && !(cat.eventId in photoDrafts)) {
            photoDrafts[cat.eventId] = fmtInput(cat.photoFeePct)
          }
        }
        for (const evt of payload.events) {
          if (evt.eventType !== 'virtual') {
            photoDrafts[evt.id] = fmtInput(evt.photoFeePct)
          }
        }
        const loaded = {
          photo: photoDrafts,
          category: Object.fromEntries(payload.categories.map((c) => [c.id, fmtInput(c.platformFeePct)])),
          merch: Object.fromEntries(payload.merchProducts.map((m) => [m.id, fmtInput(m.platformFeePct)])),
        }
        const previous = lastLoaded.current
        lastLoaded.current = loaded
        setEventPhotoDrafts((now) => (keepEdits ? keepEdited(loaded.photo, previous.photo, now) : loaded.photo))
        setCategoryDrafts((now) => (keepEdits ? keepEdited(loaded.category, previous.category, now) : loaded.category))
        setMerchDrafts((now) => (keepEdits ? keepEdited(loaded.merch, previous.merch, now) : loaded.merch))
      } else {
        toast.error(json.error || 'Failed to load commission overrides')
      }
    } catch {
      toast.error('Network error loading commission overrides')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    // Saving the default rates reloads this card; typed overrides must survive.
    fetchCommissions(true)
  }, [fetchCommissions, refreshKey])

  type OverridePatchBody = {
    targetType: 'event' | 'category' | 'merch'
    targetId: string
    platformFeePct?: number | null
    photoFeePct?: number | null
  }

  const runPatches = async (key: string, bodies: OverridePatchBody[], successMsg: string) => {
    setSavingKey(key)
    try {
      for (const body of bodies) {
        const res = await fetch('/api/admin/commissions', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        const json = await res.json()
        if (!res.ok || !json.success) {
          toast.error(json.error || 'Failed to update commission override')
          return
        }
      }
      toast.success(successMsg)
      await fetchCommissions()
    } catch {
      toast.error('Network error updating commission override')
    } finally {
      setSavingKey(null)
    }
  }

  const saveCategory = (cat: CommissionCategory) => {
    const isPhysical = cat.eventType !== 'virtual'
    const regParsed = parseOptionalPct(categoryDrafts[cat.id] ?? '')
    if (!regParsed.ok) return toast.error(regParsed.error)
    const photoParsed = isPhysical ? parseOptionalPct(eventPhotoDrafts[cat.eventId] ?? '') : null
    if (photoParsed && !photoParsed.ok) return toast.error(photoParsed.error)

    const regChanged = regParsed.value !== (cat.platformFeePct ?? null)
    const photoChanged =
      isPhysical && photoParsed != null && photoParsed.ok && photoParsed.value !== (cat.photoFeePct ?? null)

    const requests: OverridePatchBody[] = []
    if (regChanged || !photoChanged) {
      requests.push({ targetType: 'category', targetId: cat.id, platformFeePct: regParsed.value })
    }
    if (photoChanged && photoParsed?.ok) {
      requests.push({ targetType: 'event', targetId: cat.eventId, photoFeePct: photoParsed.value })
    }
    return runPatches(`category-${cat.id}`, requests, `Updated commission override for ${cat.name}`)
  }

  const resetCategory = (cat: CommissionCategory) => {
    if (cat.platformFeePct == null) return
    return runPatches(
      `category-${cat.id}`,
      [{ targetType: 'category', targetId: cat.id, platformFeePct: null }],
      `Cleared registration override for ${cat.name}`,
    )
  }

  const resetEventPhoto = (cat: CommissionCategory) => {
    if (cat.eventType === 'virtual' || cat.photoFeePct == null) return
    return runPatches(
      `photo-${cat.eventId}`,
      [{ targetType: 'event', targetId: cat.eventId, photoFeePct: null }],
      `Cleared photo override for ${cat.eventName}`,
    )
  }

  const saveMerch = (item: CommissionMerch) => {
    const parsed = parseOptionalPct(merchDrafts[item.id] ?? '')
    if (!parsed.ok) return toast.error(parsed.error)
    return runPatches(
      `merch-${item.id}`,
      [{ targetType: 'merch', targetId: item.id, platformFeePct: parsed.value }],
      `Updated commission override for ${item.name}`,
    )
  }

  const events = data?.events ?? []
  const filteredCategories =
    eventFilter === 'all'
      ? data?.categories ?? []
      : (data?.categories ?? []).filter((c) => c.eventId === eventFilter)
  const filteredMerch =
    eventFilter === 'all'
      ? data?.merchProducts ?? []
      : (data?.merchProducts ?? []).filter((m) => m.eventId === eventFilter)

  return (
    <AdminCard
      title="Commission overrides"
      note="Leave blank to inherit platform defaults. Photo % applies to physical runs only."
      action={
        <Select value={eventFilter} onValueChange={setEventFilter}>
          <SelectTrigger className="w-full sm:w-[220px]" aria-label="Filter overrides by event">
            <SelectValue placeholder="All events" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All events</SelectItem>
            {events.map((e) => (
              <SelectItem key={e.id} value={e.id}>
                {e.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    >
      <div className="px-6 pt-1 pb-3">
        {loading ? (
          <LoaderCircle aria-label="Loading commission overrides" className="mx-auto my-8 size-6 animate-spin text-muted-foreground" />
        ) : (
          <Tabs defaultValue="categories" className="gap-4">
            <TabsList className="w-full sm:w-fit overflow-x-auto justify-start">
              <TabsTrigger value="categories">Categories ({filteredCategories.length})</TabsTrigger>
              <TabsTrigger value="merch">Merch ({filteredMerch.length})</TabsTrigger>
            </TabsList>

            <TabsContent value="categories">
              {filteredCategories.length === 0 ? (
                <p className="py-6 text-center text-muted-foreground">
                  No categories found.
                </p>
              ) : (
                <div className="divide-y">
                  {filteredCategories.map((cat) => {
                    const busy = savingKey === `category-${cat.id}`
                    const photoBusy = savingKey === `photo-${cat.eventId}`
                    const isPhysical = cat.eventType !== 'virtual'
                    const effectivePhoto = cat.effectivePhotoPct ?? data?.defaults.photo ?? 5
                    const hasCategoryOverride = cat.platformFeePct != null
                    return (
                      <div
                        key={cat.id}
                        className="py-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="font-medium wrap-anywhere">
                            {cat.name}{' '}
                            <span className="font-normal text-muted-foreground">
                              · RM {Number(cat.price).toFixed(2)}
                            </span>
                          </p>
                          <p className="text-[13px] wrap-anywhere text-muted-foreground">
                            {isPhysical
                              ? `${cat.eventName} · Effective: Reg ${cat.effectiveFeePct}% · Photo ${effectivePhoto}%`
                              : `${cat.eventName} · Virtual · Effective: Reg ${cat.effectiveFeePct}%`}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="flex items-center gap-1.5">
                            <label
                              htmlFor={`cat-reg-${cat.id}`}
                              className="text-sm text-muted-foreground"
                            >
                              Reg %
                            </label>
                            <Input
                              id={`cat-reg-${cat.id}`}
                              aria-label={`Commission % for category ${cat.name}`}
                              type="number"
                              min="0"
                              max="100"
                              step="0.01"
                              placeholder={`${cat.effectiveFeePct}`}
                              value={categoryDrafts[cat.id] ?? ''}
                              onChange={(e) =>
                                setCategoryDrafts((p) => ({ ...p, [cat.id]: e.target.value }))
                              }
                              className="w-24"
                              disabled={busy || photoBusy}
                            />
                          </div>
                          {isPhysical && (
                            <div className="flex items-center gap-1.5">
                              <label
                                htmlFor={`cat-photo-${cat.id}`}
                                className="text-sm text-muted-foreground"
                              >
                                Photo %
                              </label>
                              <Input
                                id={`cat-photo-${cat.id}`}
                                aria-label={`Photo % for category ${cat.name}`}
                                type="number"
                                min="0"
                                max="100"
                                step="0.01"
                                placeholder={`${effectivePhoto}`}
                                value={eventPhotoDrafts[cat.eventId] ?? ''}
                                onChange={(e) =>
                                  setEventPhotoDrafts((p) => ({
                                    ...p,
                                    [cat.eventId]: e.target.value,
                                  }))
                                }
                                className="w-24"
                                disabled={busy || photoBusy}
                              />
                              {cat.photoFeePct != null && (
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => resetEventPhoto(cat)}
                                  disabled={busy || photoBusy}
                                  aria-label={`Reset photo override for ${cat.eventName}`}
                                  title={`Reset event photo % override for ${cat.eventName}`}
                                >
                                  {photoBusy ? (
                                    <LoaderCircle aria-hidden="true" className="animate-spin" />
                                  ) : (
                                    <RotateCcw aria-hidden="true" />
                                  )}
                                </Button>
                              )}
                              <Link
                                href={`/admin/events/${cat.eventId}/photos`}
                                className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-primary underline-offset-4 hover:underline"
                              >
                                Photos
                              </Link>
                            </div>
                          )}
                          <Button
                            variant="outline"
                            onClick={() => saveCategory(cat)}
                            disabled={busy || photoBusy}
                          >
                            {busy && <LoaderCircle aria-hidden="true" className="animate-spin" />}
                            Save
                          </Button>
                          {hasCategoryOverride && (
                            <Button
                              size="icon"
                              variant="ghost"
                              onClick={() => resetCategory(cat)}
                              disabled={busy || photoBusy}
                              aria-label={`Reset override for ${cat.name}`}
                            >
                              <RotateCcw aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </TabsContent>

            <TabsContent value="merch">
              {filteredMerch.length === 0 ? (
                <p className="py-6 text-center text-muted-foreground">
                  No merch products found.
                </p>
              ) : (
                <div className="divide-y">
                  {filteredMerch.map((item) => {
                    const busy = savingKey === `merch-${item.id}`
                    return (
                      <div
                        key={item.id}
                        className="py-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="font-medium wrap-anywhere">
                            {item.name}{' '}
                            <span className="font-normal text-muted-foreground">
                              · RM {Number(item.price).toFixed(2)}
                            </span>
                          </p>
                          <p className="text-[13px] wrap-anywhere text-muted-foreground">
                            {item.eventName ?? 'Standalone'} · {item.organizerName} · Effective:{' '}
                            {item.effectiveFeePct}%
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Input
                            aria-label={`Commission % for merch ${item.name}`}
                            type="number"
                            min="0"
                            max="100"
                            step="0.01"
                            placeholder={`${item.effectiveFeePct}`}
                            value={merchDrafts[item.id] ?? ''}
                            onChange={(e) =>
                              setMerchDrafts((p) => ({ ...p, [item.id]: e.target.value }))
                            }
                            className="w-24"
                            disabled={busy}
                          />
                          <Button
                            variant="outline"
                            onClick={() => saveMerch(item)}
                            disabled={busy}
                          >
                            {busy && <LoaderCircle aria-hidden="true" className="animate-spin" />}
                            Save
                          </Button>
                          {item.platformFeePct != null && (
                            <Button
                              size="icon"
                              variant="ghost"
                              onClick={() =>
                                runPatches(
                                  `merch-${item.id}`,
                                  [
                                    {
                                      targetType: 'merch',
                                      targetId: item.id,
                                      platformFeePct: null,
                                    },
                                  ],
                                  `Cleared override for ${item.name}`,
                                )
                              }
                              disabled={busy}
                              aria-label={`Reset override for ${item.name}`}
                            >
                              <RotateCcw aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </TabsContent>
          </Tabs>
        )}
      </div>
    </AdminCard>
  )
}
