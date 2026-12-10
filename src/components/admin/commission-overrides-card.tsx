'use client'

import { useState, useEffect, useCallback } from 'react'
import { Loader2, Percent, RotateCcw, Save } from 'lucide-react'
import { toast } from 'sonner'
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
  organizerId: string | null
  organizerName: string
  platformFeePct: number | null
  photoFeePct: number | null
  effectiveRegistrationPct: number
  effectivePhotoPct: number
}

interface CommissionCategory {
  id: string
  eventId: string
  eventName: string
  name: string
  price: number
  platformFeePct: number | null
  effectiveFeePct: number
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

export function CommissionOverridesCard({ refreshKey = 0 }: { refreshKey?: number }) {
  const [data, setData] = useState<CommissionsPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [eventFilter, setEventFilter] = useState<string>('all')
  const [savingKey, setSavingKey] = useState<string | null>(null)

  // Local draft string maps keyed by target ID
  const [eventRegDrafts, setEventRegDrafts] = useState<Record<string, string>>({})
  const [eventPhotoDrafts, setEventPhotoDrafts] = useState<Record<string, string>>({})
  const [categoryDrafts, setCategoryDrafts] = useState<Record<string, string>>({})
  const [merchDrafts, setMerchDrafts] = useState<Record<string, string>>({})

  const fetchCommissions = useCallback(async () => {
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
        setEventRegDrafts(
          Object.fromEntries(payload.events.map((e) => [e.id, fmtInput(e.platformFeePct)])),
        )
        setEventPhotoDrafts(
          Object.fromEntries(payload.events.map((e) => [e.id, fmtInput(e.photoFeePct)])),
        )
        setCategoryDrafts(
          Object.fromEntries(payload.categories.map((c) => [c.id, fmtInput(c.platformFeePct)])),
        )
        setMerchDrafts(
          Object.fromEntries(payload.merchProducts.map((m) => [m.id, fmtInput(m.platformFeePct)])),
        )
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
    fetchCommissions()
  }, [fetchCommissions, refreshKey])

  const patchOverride = async (
    key: string,
    body: {
      targetType: 'event' | 'category' | 'merch'
      targetId: string
      platformFeePct?: number | null
      photoFeePct?: number | null
    },
    successMsg: string,
  ) => {
    setSavingKey(key)
    try {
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
      toast.success(successMsg)
      await fetchCommissions()
    } catch {
      toast.error('Network error updating commission override')
    } finally {
      setSavingKey(null)
    }
  }

  const saveEvent = (evt: CommissionEvent) => {
    const regParsed = parseOptionalPct(eventRegDrafts[evt.id] ?? '')
    if (!regParsed.ok) return toast.error(regParsed.error)
    const photoParsed = parseOptionalPct(eventPhotoDrafts[evt.id] ?? '')
    if (!photoParsed.ok) return toast.error(photoParsed.error)
    return patchOverride(
      `event-${evt.id}`,
      {
        targetType: 'event',
        targetId: evt.id,
        platformFeePct: regParsed.value,
        photoFeePct: photoParsed.value,
      },
      `Updated commission override for ${evt.name}`,
    )
  }

  const saveCategory = (cat: CommissionCategory) => {
    const parsed = parseOptionalPct(categoryDrafts[cat.id] ?? '')
    if (!parsed.ok) return toast.error(parsed.error)
    return patchOverride(
      `category-${cat.id}`,
      { targetType: 'category', targetId: cat.id, platformFeePct: parsed.value },
      `Updated commission override for ${cat.name}`,
    )
  }

  const saveMerch = (item: CommissionMerch) => {
    const parsed = parseOptionalPct(merchDrafts[item.id] ?? '')
    if (!parsed.ok) return toast.error(parsed.error)
    return patchOverride(
      `merch-${item.id}`,
      { targetType: 'merch', targetId: item.id, platformFeePct: parsed.value },
      `Updated commission override for ${item.name}`,
    )
  }

  const events = data?.events ?? []
  const filteredEvents =
    eventFilter === 'all' ? events : events.filter((e) => e.id === eventFilter)
  const filteredCategories =
    eventFilter === 'all'
      ? data?.categories ?? []
      : (data?.categories ?? []).filter((c) => c.eventId === eventFilter)
  const filteredMerch =
    eventFilter === 'all'
      ? data?.merchProducts ?? []
      : (data?.merchProducts ?? []).filter((m) => m.eventId === eventFilter)

  return (
    <div className="rounded-xl bg-card border border-border/30 overflow-hidden">
      <div className="p-5 border-b border-border/30 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <Percent className="text-primary size-5" />
          <div>
            <h2 className="font-jakarta font-medium text-[16px] text-foreground">
              Commission overrides
            </h2>
            <p className="text-[11px] text-muted-foreground font-inter">
              Most specific rate wins: Category &rarr; Event &rarr; Platform default. Leave blank to
              inherit.
            </p>
          </div>
        </div>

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
      </div>

      <div className="p-5">
        {loading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          </div>
        ) : (
          <Tabs defaultValue="events" className="gap-4">
            <TabsList className="w-full sm:w-fit overflow-x-auto justify-start">
              <TabsTrigger value="events">Events ({filteredEvents.length})</TabsTrigger>
              <TabsTrigger value="categories">Categories ({filteredCategories.length})</TabsTrigger>
              <TabsTrigger value="merch">Merch ({filteredMerch.length})</TabsTrigger>
            </TabsList>

            <TabsContent value="events">
              {filteredEvents.length === 0 ? (
                <p className="text-[13px] text-muted-foreground py-6 text-center">No events found.</p>
              ) : (
                <div className="divide-y divide-border/40">
                  {filteredEvents.map((evt) => {
                    const busy = savingKey === `event-${evt.id}`
                    const hasOverride = evt.platformFeePct != null || evt.photoFeePct != null
                    return (
                      <div
                        key={evt.id}
                        className="py-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-foreground truncate">
                            {evt.name}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {evt.organizerName} · Effective: Reg {evt.effectiveRegistrationPct}% ·
                            Photo {evt.effectivePhotoPct}%
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="flex items-center gap-1.5">
                            <label
                              htmlFor={`evt-reg-${evt.id}`}
                              className="text-[11px] text-muted-foreground"
                            >
                              Reg %
                            </label>
                            <Input
                              id={`evt-reg-${evt.id}`}
                              type="number"
                              min="0"
                              max="100"
                              step="0.01"
                              placeholder={`${data?.defaults.registration ?? 5}`}
                              value={eventRegDrafts[evt.id] ?? ''}
                              onChange={(e) =>
                                setEventRegDrafts((p) => ({ ...p, [evt.id]: e.target.value }))
                              }
                              className="w-24 h-8 text-[12px]"
                              disabled={busy}
                            />
                          </div>
                          <div className="flex items-center gap-1.5">
                            <label
                              htmlFor={`evt-photo-${evt.id}`}
                              className="text-[11px] text-muted-foreground"
                            >
                              Photo %
                            </label>
                            <Input
                              id={`evt-photo-${evt.id}`}
                              type="number"
                              min="0"
                              max="100"
                              step="0.01"
                              placeholder={`${data?.defaults.photo ?? 5}`}
                              value={eventPhotoDrafts[evt.id] ?? ''}
                              onChange={(e) =>
                                setEventPhotoDrafts((p) => ({ ...p, [evt.id]: e.target.value }))
                              }
                              className="w-24 h-8 text-[12px]"
                              disabled={busy}
                            />
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => saveEvent(evt)}
                            disabled={busy}
                          >
                            {busy ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <Save className="size-3.5" />
                            )}
                            <span>Save</span>
                          </Button>
                          {hasOverride && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                patchOverride(
                                  `event-${evt.id}`,
                                  {
                                    targetType: 'event',
                                    targetId: evt.id,
                                    platformFeePct: null,
                                    photoFeePct: null,
                                  },
                                  `Cleared overrides for ${evt.name}`,
                                )
                              }
                              disabled={busy}
                              aria-label={`Reset overrides for ${evt.name}`}
                            >
                              <RotateCcw className="size-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </TabsContent>

            <TabsContent value="categories">
              {filteredCategories.length === 0 ? (
                <p className="text-[13px] text-muted-foreground py-6 text-center">
                  No categories found.
                </p>
              ) : (
                <div className="divide-y divide-border/40">
                  {filteredCategories.map((cat) => {
                    const busy = savingKey === `category-${cat.id}`
                    return (
                      <div
                        key={cat.id}
                        className="py-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-foreground truncate">
                            {cat.name}{' '}
                            <span className="font-normal text-muted-foreground">
                              · RM {Number(cat.price).toFixed(2)}
                            </span>
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {cat.eventName} · Effective: {cat.effectiveFeePct}%
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Input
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
                            className="w-24 h-8 text-[12px]"
                            disabled={busy}
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => saveCategory(cat)}
                            disabled={busy}
                          >
                            {busy ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <Save className="size-3.5" />
                            )}
                            <span>Save</span>
                          </Button>
                          {cat.platformFeePct != null && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                patchOverride(
                                  `category-${cat.id}`,
                                  {
                                    targetType: 'category',
                                    targetId: cat.id,
                                    platformFeePct: null,
                                  },
                                  `Cleared override for ${cat.name}`,
                                )
                              }
                              disabled={busy}
                              aria-label={`Reset override for ${cat.name}`}
                            >
                              <RotateCcw className="size-3.5" />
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
                <p className="text-[13px] text-muted-foreground py-6 text-center">
                  No merch products found.
                </p>
              ) : (
                <div className="divide-y divide-border/40">
                  {filteredMerch.map((item) => {
                    const busy = savingKey === `merch-${item.id}`
                    return (
                      <div
                        key={item.id}
                        className="py-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-foreground truncate">
                            {item.name}{' '}
                            <span className="font-normal text-muted-foreground">
                              · RM {Number(item.price).toFixed(2)}
                            </span>
                          </p>
                          <p className="text-[11px] text-muted-foreground">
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
                            className="w-24 h-8 text-[12px]"
                            disabled={busy}
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => saveMerch(item)}
                            disabled={busy}
                          >
                            {busy ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <Save className="size-3.5" />
                            )}
                            <span>Save</span>
                          </Button>
                          {item.platformFeePct != null && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                patchOverride(
                                  `merch-${item.id}`,
                                  {
                                    targetType: 'merch',
                                    targetId: item.id,
                                    platformFeePct: null,
                                  },
                                  `Cleared override for ${item.name}`,
                                )
                              }
                              disabled={busy}
                              aria-label={`Reset override for ${item.name}`}
                            >
                              <RotateCcw className="size-3.5" />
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
    </div>
  )
}
