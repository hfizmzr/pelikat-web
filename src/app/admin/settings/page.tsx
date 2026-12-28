'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { CommissionOverridesCard } from '@/components/admin/commission-overrides-card'
import { LoaderCircle } from "lucide-react"
import { AdminCard } from '@/components/admin/admin-card'
import { PageHeader } from '@/components/app/page-header'
import { Label } from '@/components/ui/label'
import { StatusTag } from '@/components/ui/status-tag'
import { toast } from 'sonner'

interface PlatformSettings {
  platform_name: string
  support_email: string
  feature_virtual_run: boolean
  feature_photo_ai: boolean
  feature_repc_collection: boolean
  maintenance_mode: boolean
}

interface CommissionDefaults {
  registration: string
  merch: string
  photo: string
}

const DEFAULT_FEE_KEYS = {
  registration: 'default_registration_fee_pct',
  merch: 'default_merch_fee_pct',
  photo: 'default_photo_fee_pct',
} as const

export default function AdminSettingsPage() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [settings, setSettings] = useState<PlatformSettings>({
    platform_name: 'Pelikat running platform',
    support_email: 'support@pelikat.com',
    feature_virtual_run: true,
    feature_photo_ai: true,
    feature_repc_collection: true,
    maintenance_mode: false,
  })
  const [commissions, setCommissions] = useState<CommissionDefaults>({
    registration: '5',
    merch: '5',
    photo: '5',
  })
  const [savingCommissions, setSavingCommissions] = useState(false)
  const [commissionsDirty, setCommissionsDirty] = useState(false)
  // Rates as last loaded or saved, to tell which ones were really changed.
  const [savedRates, setSavedRates] = useState<Record<string, number>>({})
  // Both buttons can write the rates, so only one save runs at a time and the
  // rates can't be edited until it is done.
  const busy = saving || savingCommissions
  const [commissionRefreshKey, setCommissionRefreshKey] = useState(0)

  useEffect(() => {
    async function fetchSettings() {
      const res = await fetch('/api/admin/settings')
      if (res.ok) {
        const json = await res.json()
        if (json.success && json.data) {
          setSettings((prev) => ({
            platform_name: json.data.platform_name || prev.platform_name,
            support_email: json.data.support_email || prev.support_email,
            feature_virtual_run: json.data.feature_virtual_run ?? true,
            feature_photo_ai: json.data.feature_photo_ai ?? true,
            feature_repc_collection: json.data.feature_repc_collection ?? true,
            maintenance_mode: json.data.maintenance_mode ?? false,
          }))
          setSavedRates(
            Object.fromEntries(Object.values(DEFAULT_FEE_KEYS).map((key) => [key, Number(json.data[key] ?? Number.NaN)]))
          )
          setCommissions({
            registration: String(json.data[DEFAULT_FEE_KEYS.registration] ?? 5),
            merch: String(json.data[DEFAULT_FEE_KEYS.merch] ?? 5),
            photo: String(json.data[DEFAULT_FEE_KEYS.photo] ?? 5),
          })
        }
      }
      setLoading(false)
    }
    fetchSettings()
  }, [])

  /** The three default rates as numbers, or null after showing what is wrong. */
  const parseCommissions = () => {
    const entries = [
      ['Registration', commissions.registration],
      ['Merch', commissions.merch],
      ['Org-owned photo', commissions.photo],
    ] as const
    const parsed: number[] = []
    for (const [label, raw] of entries) {
      const trimmed = raw.trim()
      const val = trimmed === '' ? Number.NaN : Number(trimmed)
      if (!Number.isFinite(val) || val < 0 || val > 100) {
        toast.error(`${label} commission must be between 0% and 100%`)
        return null
      }
      parsed.push(val)
    }
    const [reg, merch, photo] = parsed
    return {
      [DEFAULT_FEE_KEYS.registration]: Number(reg.toFixed(2)),
      [DEFAULT_FEE_KEYS.merch]: Number(merch.toFixed(2)),
      [DEFAULT_FEE_KEYS.photo]: Number(photo.toFixed(2)),
    }
  }

  const handleSaveCommissions = async () => {
    const rates = parseCommissions()
    if (!rates) return

    setSavingCommissions(true)
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: rates }),
      })
      const json = await res.json()
      if (json.success) {
        setSavedRates(rates)
        setCommissionsDirty(false)
        setCommissionRefreshKey((k) => k + 1)
        toast.success('Default commission rates updated')
      } else {
        toast.error(json.error || 'Failed to update commission rates')
      }
    } catch {
      toast.error('Network error updating commission rates')
    } finally {
      setSavingCommissions(false)
    }
  }

  const handleSave = async () => {
    // This button sits above the whole page, so it saves edited rates too.
    const allRates: Record<string, number> | null = commissionsDirty ? parseCommissions() : {}
    if (!allRates) return
    // Only the changed ones, so a rate another admin just set is not undone.
    const rates = Object.fromEntries(Object.entries(allRates).filter(([key, value]) => value !== savedRates[key]))

    setSaving(true)
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { ...settings, ...rates } }),
      })
      const json = await res.json()
      if (json.success) {
        if (commissionsDirty) {
          setSavedRates((prev) => ({ ...prev, ...rates }))
          setCommissionsDirty(false)
          setCommissionRefreshKey((k) => k + 1)
        }
        toast.success('Settings saved successfully')
      } else {
        toast.error(json.error || 'Failed to save settings')
      }
    } catch {
      toast.error('Network error saving settings')
    } finally {
      setSaving(false)
    }
  }

  const updateSetting = <K extends keyof PlatformSettings>(key: K, value: PlatformSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }))
  }

  if (loading) {
    return (
      <LoaderCircle aria-label="Loading settings" className="mx-auto my-20 size-7 animate-spin text-muted-foreground" />
    )
  }

  const flags = [
    {
      key: 'feature_virtual_run' as const,
      label: 'Virtual run tracking',
      desc: 'Enable GPS-based virtual run tracking and verification',
    },
    {
      key: 'feature_photo_ai' as const,
      label: 'AI BIB photo vision',
      desc: 'Enable AI-powered race photo bib number recognition (OCR)',
    },
    {
      key: 'feature_repc_collection' as const,
      label: 'REPC consent collection',
      desc: 'Enable participant consent data collection at check-in',
    },
  ]

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Settings"
        description="Commission rates, feature flags and maintenance mode"
        actions={
          <Button onClick={handleSave} disabled={busy}>
            {saving && <LoaderCircle aria-hidden="true" className="animate-spin" />}
            Save changes
          </Button>
        }
      />

      <AdminCard title="General settings" note="Basic platform identity and contact configuration" className="pb-6">
        <div className="grid gap-5 px-6 pt-2 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="platform-name">Platform name</Label>
            <Input
              id="platform-name"
              value={settings.platform_name}
              onChange={(e) => updateSetting('platform_name', e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="support-email">Support email</Label>
            <Input
              id="support-email"
              type="email"
              value={settings.support_email}
              onChange={(e) => updateSetting('support_email', e.target.value)}
            />
          </div>
        </div>
      </AdminCard>

      <AdminCard
        title="Platform commission defaults"
        note="Deducted from organizer listed price (percentage only, no tax) when no item override is set"
        className="pb-6"
      >
        <div className="flex flex-col gap-5 px-6 pt-2">
          <div className="grid gap-4 sm:grid-cols-3">
            {[
              { id: 'default-reg-fee', key: 'registration' as const, label: 'Registration default (%)' },
              { id: 'default-merch-fee', key: 'merch' as const, label: 'Merch default (%)' },
              { id: 'default-photo-fee', key: 'photo' as const, label: 'Org-owned photo default (%)' },
            ].map((field) => (
              <div key={field.key} className="flex flex-col justify-end gap-2">
                <Label htmlFor={field.id}>{field.label}</Label>
                <Input
                  id={field.id}
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={commissions[field.key]}
                  disabled={busy}
                  onChange={(e) => {
                    setCommissions((prev) => ({ ...prev, [field.key]: e.target.value }))
                    setCommissionsDirty(true)
                  }}
                />
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={handleSaveCommissions} disabled={busy}>
              {savingCommissions && <LoaderCircle aria-hidden="true" className="animate-spin" />}
              Save commission defaults
            </Button>
            {commissionsDirty && <StatusTag tone="warning">Unsaved changes</StatusTag>}
          </div>
        </div>
      </AdminCard>

      <CommissionOverridesCard refreshKey={commissionRefreshKey} />

      <AdminCard title="Feature flags" note="Enable or disable platform features globally">
        <ul className="divide-y px-6">
          {flags.map((flag) => (
            <li key={flag.key}>
              <label className="flex cursor-pointer items-center justify-between gap-4 py-4">
                <span className="min-w-0">
                  <span className="block font-medium">{flag.label}</span>
                  <span className="block text-sm text-muted-foreground">{flag.desc}</span>
                </span>
                <Switch checked={settings[flag.key]} onCheckedChange={(checked) => updateSetting(flag.key, checked)} />
              </label>
            </li>
          ))}
        </ul>
      </AdminCard>

      <AdminCard title="Danger zone" note="Affects everyone who uses the platform">
        <label className="flex cursor-pointer items-center justify-between gap-4 px-6 py-4">
          <span className="min-w-0">
            <span className="block font-medium text-destructive">Maintenance mode</span>
            <span className="block text-sm text-muted-foreground">
              Blocks all non-admin access to the platform. Use during deployments.
            </span>
          </span>
          <Switch
            checked={settings.maintenance_mode}
            onCheckedChange={(checked) => updateSetting('maintenance_mode', checked)}
            className="data-[state=checked]:bg-destructive"
          />
        </label>
      </AdminCard>
    </div>
  )
}
