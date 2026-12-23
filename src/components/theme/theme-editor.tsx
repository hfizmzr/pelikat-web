'use client'

import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { StatusTag } from '@/components/ui/status-tag'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Loader2, Moon, Paintbrush, RotateCcw, Save, Sun, UploadCloud } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { saveEventTheme } from '@/components/events/actions'
import { useThemeDirtyReporter } from '@/components/events/event-tabs'
import { MiniThemePreview } from '@/components/theme/mini-theme-preview'
import { ThemedImage, THEME_ASPECTS } from '@/components/theme/themed-image'
import { validateThemeConfig } from '@/lib/theme/validate'
import { deriveTheme } from '@/lib/theme/resolve'
import { normalizeThemeDraft, seedThemeDraft, themeDraftEquals } from '@/lib/theme/draft'
import { HEX_RE } from '@/lib/theme/utils'
import {
  ASSET_LIMITS,
  FAMILY_FONT_URLS,
  FONT_LIMIT,
  storageAssetUrl,
  uploadThemeAsset,
  type AssetKind,
  type FontKind,
  type ImageAssetKey,
  type ThemeAssetKind,
} from '@/lib/theme/assets'
import {
  LABEL_KEYS,
  LABEL_MAX,
  fallbackLabel,
  labelPreview,
  sanitizeDraftLabel,
} from '@/lib/theme/labels'
import { PLATFORM_BG_HEX, contrastRatio, hexToOklch, oklchToString } from '@/lib/theme/color'
import type { LabelKey, ThemeTokens } from '@/lib/theme/types'
import { cn } from '@/lib/utils'

export type ThemePresetOption = {
  id: string
  name: string
  tokens: ThemeTokens
  // Task 8: absent/undefined counts as active; only an explicit `false` hides
  // the preset from the gallery (deactivated-but-themed events keep
  // rendering — resolve.ts unchanged).
  is_active?: boolean | null
}

const COLOR_ROLES = ['primary', 'secondary', 'accent', 'ring'] as const
type ColorRole = (typeof COLOR_ROLES)[number]

const ROLE_LABELS: Record<ColorRole, string> = {
  primary: 'Primary',
  secondary: 'Secondary',
  accent: 'Accent',
  ring: 'Ring',
}

// Same strict HEX contract the tokens use (validate.ts / 076).
// ── Assets section (P2 Task 7, spec §6/§8) ───────────────────────────────────
// Aspect keys are the exported THEME_ASPECTS from Task 6 (note: the badge
// key is `badge`, the kind is `badge_icon` — mapped explicitly here).
const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp'

const ASSET_ROWS: { key: ImageAssetKey; kind: AssetKind; label: string; aspect: string; hint: string }[] = [
  {
    key: 'banner_url',
    kind: 'banner',
    label: 'Banner',
    aspect: THEME_ASPECTS.banner,
    hint: `${(ASSET_LIMITS.banner.maxBytes / 1_048_576).toFixed(1)} MB max · PNG, JPEG or WebP`,
  },
  {
    key: 'logo_url',
    kind: 'logo',
    label: 'Logo',
    aspect: THEME_ASPECTS.logo,
    hint: `${(ASSET_LIMITS.logo.maxBytes / 1024).toFixed(0)} KB max · PNG, JPEG or WebP`,
  },
  {
    key: 'badge_icon_url',
    kind: 'badge_icon',
    label: 'Badge icon',
    aspect: THEME_ASPECTS.badge,
    hint: `${(ASSET_LIMITS.badge_icon.maxBytes / 1024).toFixed(0)} KB max · PNG, JPEG or WebP`,
  },
  {
    key: 'certificate_background_url',
    kind: 'certificate_background',
    label: 'Certificate background',
    aspect: THEME_ASPECTS.certificate_background,
    hint: `${(ASSET_LIMITS.certificate_background.maxBytes / 1_048_576).toFixed(1)} MB max · PNG, JPEG or WebP`,
  },
]

const FONT_SLOTS: { kind: FontKind; urlKey: 'heading_font_url' | 'body_font_url'; label: string }[] = [
  { kind: 'heading_font', urlKey: 'heading_font_url', label: 'Heading font' },
  { kind: 'body_font', urlKey: 'body_font_url', label: 'Body font' },
]

const FONT_FAMILY_ITEMS = Object.entries(FAMILY_FONT_URLS)
const FONT_URL_TO_FAMILY = new Map(FONT_FAMILY_ITEMS.map(([name, url]) => [url, name]))

/**
 * Theme tab (spec §8, plan Task 13): preset gallery + custom color pickers +
 * vocabulary fields with a live preview — everything renders through the same
 * `.event-theme` engine as the runner pages. The WCAG gate UX: Save is
 * hard-blocked only on the validateThemeConfig `errors` (the primary <3:1
 * rule); secondary/accent/ring warn-and-degrade.
 */
export function ThemeEditor({
  eventId,
  organizerId,
  canEdit,
  savedPresetId,
  savedConfig,
  presets,
}: {
  eventId: string
  organizerId: string
  canEdit: boolean
  savedPresetId: string | null
  savedConfig: ThemeTokens | null
  presets: ThemePresetOption[]
}) {
  const [selectedPresetId, setSelectedPresetId] = useState(savedPresetId)
  const [draft, setDraft] = useState<ThemeTokens>(() => seedThemeDraft(savedConfig))
  const [baseline, setBaseline] = useState(() => ({
    presetId: savedPresetId,
    config: normalizeThemeDraft(seedThemeDraft(savedConfig)),
  }))
  const [saving, setSaving] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [saveWarnings, setSaveWarnings] = useState<string[]>([])
  const [dark, setDark] = useState(false)
  // P2 Task 7 — in-flight upload keyed by asset kind / font kind; last
  // structured upload error carries its row (one upload at a time) so the
  // message renders AT the affected row only.
  const [uploading, setUploading] = useState<ThemeAssetKind | null>(null)
  const [uploadError, setUploadError] = useState<{ kind: ThemeAssetKind; message: string } | null>(null)

  const payload = useMemo(() => normalizeThemeDraft(draft), [draft])
  const validation = useMemo(() => validateThemeConfig(payload), [payload])
  const dirty =
    !themeDraftEquals(payload, baseline.config) || selectedPresetId !== baseline.presetId

  const selectedPreset = presets.find((p) => p.id === selectedPresetId) ?? null
  const previewResolved = useMemo(
    () => deriveTheme(selectedPreset?.tokens ?? {}, payload, selectedPresetId),
    [selectedPreset, payload, selectedPresetId],
  )

  // Dirty-state badge on the tab + leave confirmation (EventPageTabs shell).
  const reportDirty = useThemeDirtyReporter()
  useEffect(() => {
    reportDirty?.(dirty)
    return () => reportDirty?.(false)
  }, [dirty, reportDirty])

  function setColor(role: ColorRole, hex: string) {
    setDraft((d) => ({ ...d, colors: { ...(d.colors ?? {}), [role]: hex } }))
  }

  // Per-key reset = OMIT the key (carried requirement): the preset value (or
  // the platform default, for Custom) flows through the merge instead.
  function resetColor(role: ColorRole) {
    setDraft((d) => {
      const colors = { ...(d.colors ?? {}) }
      delete colors[role]
      const next = { ...d }
      if (Object.keys(colors).length > 0) next.colors = colors
      else delete next.colors
      return next as ThemeTokens
    })
  }

  function setVocab(key: LabelKey, raw: string) {
    // Draft path: sanitize WITHOUT trim/collapse so tail spaces survive
    // mid-typing (review carry). The save payload passes through
    // normalizeThemeDraft, which applies full sanitizeLabel → the DB keeps
    // trimmed canonical values.
    const clean = sanitizeDraftLabel(raw)
    setDraft((d) => {
      const vocabulary = { ...(d.vocabulary ?? {}) }
      if (clean.length === 0) delete vocabulary[key]
      else vocabulary[key] = clean
      const next = { ...d }
      if (Object.keys(vocabulary).length > 0) next.vocabulary = vocabulary
      else delete next.vocabulary
      return next as ThemeTokens
    })
  }

  // ── Assets (P2 Task 7 + Task 11 rider) ──────────────────────────────────────
  // Image slots draft the BUCKET-RELATIVE path (result.path — 076-legal, so
  // Save passes on any origin; publicUrl would be origin-absolute and fail
  // assetValueOk on http dev stacks). Font slots keep the public URL (§5.4
  // https allowlist). Thumbnails/consumers expand paths via storageAssetUrl;
  // the client gate in assets.ts rejects BEFORE any network call when
  // size/type/ext is off.
  function setAssetUrl(key: ImageAssetKey, url: string | null) {
    setDraft((d) => {
      const assets = { ...(d.assets ?? {}) }
      if (url === null) delete assets[key]
      else assets[key] = url
      const next = { ...d }
      if (Object.keys(assets).length > 0) next.assets = assets
      else delete next.assets
      return next as ThemeTokens
    })
  }

  function setFontUrl(urlKey: 'heading_font_url' | 'body_font_url', url: string | null) {
    setDraft((d) => {
      const typography = { ...(d.typography ?? {}) }
      if (url === null) delete typography[urlKey]
      else typography[urlKey] = url
      const next = { ...d }
      if (Object.keys(typography).length > 0) next.typography = typography
      else delete next.typography
      return next as ThemeTokens
    })
  }

  // One lookup at upload time keeps the shared uploader dumb about where the
  // public URL lands (assets vs typography slot) — no per-kind callback map.
  async function handleUpload(kind: ThemeAssetKind, file: File) {
    // CodeRabbit fix: uploads must not START while a save is running either —
    // the object an upload creates isn't in the config being saved, so
    // post-save cleanup could delete it (dangling ref on the next save).
    if (!canEdit || uploading || saving) return
    setUploadError(null)
    setUploading(kind)
    try {
      const result = await uploadThemeAsset(createClient(), {
        organizerId,
        eventId,
        kind,
        file,
      })
      // Task 11 rider: image asset values are stored (and drafted) as the
      // bucket-relative path; font slots stay absolute https (allowlist).
      const slot = [...ASSET_ROWS, ...FONT_SLOTS].find((r) => r.kind === kind)
      if (!slot) return
      if ('key' in slot) setAssetUrl(slot.key, result.path)
      else setFontUrl(slot.urlKey, result.publicUrl)
    } catch (err) {
      setUploadError({
        kind,
        message: err instanceof Error ? err.message : 'Upload failed — please try again.',
      })
    } finally {
      setUploading(null)
    }
  }

  async function handleSave() {
    // CodeRabbit fix: block Save while an upload is in flight — persisting a
    // config without the pending asset would let post-save cleanup delete the
    // just-uploaded object (data loss + a dangling reference on the next save).
    if (!canEdit || saving || uploading || !validation.ok || !dirty) return
    setSaving(true)
    setActionError(null)
    setSaveWarnings([])
    try {
      const result = await saveEventTheme(eventId, {
        theme_preset_id: selectedPresetId,
        theme_config: payload,
      })
      if (result.ok) {
        setBaseline({ presetId: selectedPresetId, config: payload })
        setSaveWarnings(result.warnings)
      } else {
        setActionError(result.error)
      }
    } catch {
      setActionError('Could not save the theme. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      {/* Two-col panel chain (audit #3): min-w-0 guards each grid item so a
      min-content-preset blowout can't widen the whole lg:[1fr_360px] panel. */}
      <div className="flex min-w-0 flex-col gap-4">
        {!canEdit && (
          <p className="rounded-2xl bg-secondary p-4 text-secondary-foreground">
            You can only theme events you organize — this tab is read-only.
          </p>
        )}

        {/* ── Preset gallery (cards rendered through the same .event-theme engine) ── */}
        <section className="flex flex-col gap-4 rounded-3xl bg-card p-4 sm:p-6">
          <h3 className="text-lg leading-snug font-semibold">
            Preset
          </h3>
          {/* Audit #3: the old idle grid-cols-2 blew out min-content tracks
          (~406px on a 390 viewport, widening the whole two-col panel). Scale
          substitution for the audit's `min-[420px]:` (arbitrary-value syntax,
          no xs breakpoint in the v4 @theme): single column until sm, 3 cols
          from md (before the lg two-col split). */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
            {/* Task 8: gallery = ACTIVE presets only (fail-closed second gate
                after the page query); `selectedPreset` resolves against the
                FULL list so a deactivated-but-saved preset keeps seeding its
                own values. CodeRabbit fix: the deactivated preset the event
                SAVES is the one exception — its card stays visible (marked,
                not removed) keyed off the SAVED reference, so switching the
                draft to Custom doesn't erase the organizer's only view of
                their saved selection; it still can't be (re)selected (Task 8
                fail-closed read-only semantics for deactivated presets). */}
            {presets.map((preset) => {
              const inactive = preset.is_active === false
              if (inactive && savedPresetId !== preset.id) return null
              return (
              <button
                key={preset.id}
                type="button"
                disabled={!canEdit || inactive}
                onClick={() => setSelectedPresetId(preset.id)}
                aria-pressed={selectedPresetId === preset.id}
                className={cn(
                  'min-w-0 cursor-pointer rounded-2xl bg-muted p-2 text-left outline-none transition-[background-color,box-shadow] focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60',
                  inactive && 'grayscale',
                  selectedPresetId === preset.id
                    ? 'bg-secondary text-secondary-foreground ring-2 ring-primary'
                    : 'hover:bg-accent',
                )}
              >
                <MiniThemePreview resolved={deriveTheme(preset.tokens, null, preset.id)} eventId={eventId} />
                <p className="mt-2 truncate px-1 pb-0.5 text-sm font-medium">
                  {preset.name}
                  {inactive && <span className="block text-[13px] text-muted-foreground">(deactivated)</span>}
                </p>
              </button>
              )
            })}
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => setSelectedPresetId(null)}
              aria-pressed={selectedPresetId === null}
              className={cn(
                'flex min-h-24 min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl bg-muted p-3 text-center outline-none transition-[background-color,box-shadow] focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60',
                selectedPresetId === null
                  ? 'bg-secondary text-secondary-foreground ring-2 ring-primary'
                  : 'text-muted-foreground hover:bg-accent',
              )}
            >
              <Paintbrush aria-hidden="true" className="size-5" />
              <span className="text-sm font-medium">Custom</span>
              <span className="text-[13px]">Platform + your overrides</span>
            </button>
          </div>
        </section>

        {/* ── Colors: native picker + HEX, live oklch chip, WCAG meter, per-row reset ── */}
        <section className="flex flex-col gap-4 rounded-3xl bg-card p-4 sm:p-6">
          <h3 className="text-lg leading-snug font-semibold">
            Colors
          </h3>
          <div className="flex flex-col gap-2">
            {COLOR_ROLES.map((role) => (
              <ColorRow
                key={role}
                role={role}
                value={effectiveColor(draft, selectedPreset, role)}
                overridden={isOverridden(draft, role)}
                canEdit={canEdit}
                onChange={(hex) => setColor(role, hex)}
                onReset={() => resetColor(role)}
              />
            ))}
          </div>
        </section>

        {/* ── Assets (P2 Task 7): per-kind ThemedImage thumbnails, drag-drop +
             picker uploads with the §6 client gate, omit-key remove ──── */}
        <section className="flex flex-col gap-4 rounded-3xl bg-card p-4 sm:p-6">
          <h3 className="text-lg leading-snug font-semibold">
            Assets
          </h3>
          <div className="flex flex-col gap-2">
            {ASSET_ROWS.map((row) => (
              <AssetRow
                key={row.key}
                rowKey={row.key}
                label={row.label}
                aspect={row.aspect}
                hint={row.hint}
                url={
                  storageAssetUrl(
                    typeof draft.assets?.[row.key] === 'string' ? (draft.assets?.[row.key] as string) : null,
                  ) ?? undefined
                }
                busy={uploading === row.kind}
                error={uploadError?.kind === row.kind ? uploadError.message : null}
                canEdit={canEdit && !saving}
                onPick={(file) => void handleUpload(row.kind, file)}
                onRemove={() => setAssetUrl(row.key, null)}
              />
            ))}
            {FONT_SLOTS.map((slot) => (
              <FontRow
                key={slot.kind}
                label={slot.label}
                value={draft.typography?.[slot.urlKey]}
                presetValue={selectedPreset?.tokens?.typography?.[slot.urlKey]}
                busy={uploading === slot.kind}
                error={uploadError?.kind === slot.kind ? uploadError.message : null}
                canEdit={canEdit && !saving}
                onSelect={(url) => setFontUrl(slot.urlKey, url === '' ? null : url)}
                onPick={(file) => void handleUpload(slot.kind, file)}
                onRemove={() => setFontUrl(slot.urlKey, null)}
              />
            ))}
          </div>
        </section>

        {/* ── Vocabulary: six inputs, live 40-char cap + sanitized on input ── */}
        <section className="flex flex-col gap-4 rounded-3xl bg-card p-4 sm:p-6">
          <h3 className="text-lg leading-snug font-semibold">
            Vocabulary
          </h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {LABEL_KEYS.map((key) => {
              const labelKey = key as LabelKey
              const override = draft.vocabulary?.[labelKey]
              const presetValue = selectedPreset?.tokens?.vocabulary?.[labelKey]
              const effective =
                override ??
                (typeof presetValue === 'string' ? presetValue : fallbackLabel(labelKey))
              return (
                <div key={key} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor={`vocab-${key}`}>
                      {fallbackLabel(labelKey)}
                    </Label>
                    <span className="text-[13px] text-muted-foreground">
                      {(override ?? '').length}/{LABEL_MAX}
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    <Input
                      id={`vocab-${key}`}
                      value={override ?? ''}
                      maxLength={LABEL_MAX}
                      disabled={!canEdit}
                      placeholder={typeof presetValue === 'string' ? presetValue : fallbackLabel(labelKey)}
                      onChange={(e) => setVocab(labelKey, e.target.value)}
                    />
                    {override !== undefined && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={!canEdit}
                        aria-label={`Reset ${fallbackLabel(labelKey)}`}
                        onClick={() => setVocab(labelKey, '')}
                      >
                        <RotateCcw />
                      </Button>
                    )}
                  </div>
                  <p className="text-[13px] text-muted-foreground">{labelPreview(effective)}</p>
                </div>
              )
            })}
          </div>
        </section>
      </div>

      {/* ── Sticky live preview + save bar ─────────────────────────────── */}
      <div className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-20 lg:self-start">
        <div className="flex items-center justify-between">
          <h3 className="text-lg leading-snug font-semibold">
            Live preview
          </h3>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Toggle dark mode preview"
            aria-pressed={dark}
            onClick={() => setDark((v) => !v)}
          >
            {dark ? <Sun /> : <Moon />}
          </Button>
        </div>
        {/* `.dark` ancestor + .event-theme descendant = pure-CSS dark
            re-resolution (brand vars); the preview root ALSO carries `.dark`
            via the mode prop so `dark:` and .dark-scoped semantic tokens
            (bg-background/90, text-foreground, text-muted-foreground) flip. */}
        <div className={dark ? 'dark' : undefined}>
          <MiniThemePreview resolved={previewResolved} eventId={eventId} mode={dark ? 'dark' : 'light'} />
        </div>

        {canEdit && (
          <div className="flex flex-col gap-2.5 rounded-3xl bg-card p-5">
            <div className="flex items-center justify-between">
              <span className="text-lg font-semibold">Save</span>
              {dirty && <StatusTag tone="warning">Unsaved changes</StatusTag>}
            </div>
            {validation.errors.map((error) => (
              <p key={error} className="text-[13px] text-destructive">
                {error}
              </p>
            ))}
            {[...new Set([...validation.warnings, ...saveWarnings])].map((warning) => (
              <p key={warning} className="text-[13px] text-warning">
                {warning}
              </p>
            ))}
            {actionError && <p className="text-[13px] text-destructive">{actionError}</p>}
            {uploading && <p className="text-[13px] text-muted-foreground">Upload in progress…</p>}
            <Button
              type="button"
              onClick={handleSave}
              disabled={saving || uploading !== null || !validation.ok || !dirty}
              className="w-full"
            >
              {saving ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Save />
              )}
              Save theme
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

function isOverridden(draft: ThemeTokens, role: ColorRole): boolean {
  return typeof draft.colors?.[role] === 'string'
}

function effectiveColor(
  draft: ThemeTokens,
  preset: ThemePresetOption | null,
  role: ColorRole,
): string {
  const override = draft.colors?.[role]
  if (typeof override === 'string') return override
  const presetValue = preset?.tokens?.colors?.[role]
  return typeof presetValue === 'string' ? presetValue : ''
}

/**
 * One color row: native picker + HEX field (valid full HEX commits to the
 * draft mid-typing; invalid input stays local until it is valid or reverted),
 * live oklch chip, WCAG meter, per-row reset.
 */
function ColorRow({
  role,
  value,
  overridden,
  canEdit,
  onChange,
  onReset,
}: {
  role: ColorRole
  value: string
  overridden: boolean
  canEdit: boolean
  onChange: (hex: string) => void
  onReset: () => void
}) {
  const [text, setText] = useState(value)
  // Follow preset switches / resets: adjust-on-prop-change during render (the
  // React-documented pattern — avoids a cascading-render effect).
  const [lastValue, setLastValue] = useState(value)
  if (value !== lastValue) {
    setLastValue(value)
    setText(value)
  }

  const valid = HEX_RE.test(text)
  const ratio = valid ? contrastRatio(text, PLATFORM_BG_HEX) : null

  // Mirror of validate.ts's contrastGate verdicts (validate.ts stays the
  // save-gate authority — this is per-row presentation only).
  const verdict =
    ratio === null
      ? null
      : ratio < 3
        ? role === 'primary'
          ? 'blocked'
          : 'degrades'
        : 'pass'

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-muted p-3 sm:flex-nowrap">
      <span
        aria-hidden
        className="size-11 shrink-0 rounded-[14px] border border-border"
        style={valid ? { backgroundColor: text } : undefined}
      />
      <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-56px)]">
        <div className="flex flex-wrap items-center gap-x-2">
          <Label>{ROLE_LABELS[role]}</Label>
          {valid && (
            <span className="text-[13px] text-muted-foreground">{oklchToString(hexToOklch(text))}</span>
          )}
        </div>
        <p className="text-[13px] text-muted-foreground">
          {ratio === null
            ? 'Enter a 6-digit HEX color'
            : `${ratio.toFixed(2)}:1 vs platform background${
                verdict === 'pass'
                  ? ' — pass'
                  : verdict === 'blocked'
                    ? ' — save blocked'
                    : ' — will degrade to platform color'
              } · dark mode auto (derived)`}
        </p>
      </div>
      <input
        type="color"
        aria-label={`${ROLE_LABELS[role]} color picker`}
        value={valid ? text : '#000000'}
        disabled={!canEdit}
        onChange={(e) => {
          setText(e.target.value)
          onChange(e.target.value)
        }}
        className="size-11 shrink-0 cursor-pointer rounded-lg border border-border bg-card p-1 disabled:cursor-not-allowed max-sm:ml-14"
      />
      <Input
        aria-label={`${ROLE_LABELS[role]} hex value`}
        value={text}
        maxLength={7}
        disabled={!canEdit}
        placeholder="Platform"
        onChange={(e) => {
          const next = e.target.value
          setText(next)
          if (HEX_RE.test(next)) onChange(next)
        }}
        onBlur={() => setText(value)} // revert invalid/partial input
        className="w-28 bg-card tabular-nums"
      />
      {overridden && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={!canEdit}
          aria-label={`Reset ${ROLE_LABELS[role]} to preset`}
          onClick={onReset}
        >
          <RotateCcw />
        </Button>
      )}
    </div>
  )
}

/**
 * One asset row (P2 Task 7, spec §8 component 3): ThemedImage reserved-box
 * thumbnail (draft value when set — omit-reset semantics when removed),
 * drag-drop + file-picker upload with the §6 client gate, per-kind limit
 * hint, upload-in-progress and structured error states.
 */
function AssetRow({
  rowKey,
  label,
  aspect,
  hint,
  url,
  busy,
  error,
  canEdit,
  onPick,
  onRemove,
}: {
  rowKey: ImageAssetKey
  label: string
  aspect: string
  hint: string
  url?: string
  busy: boolean
  error: string | null
  canEdit: boolean
  onPick: (file: File) => void
  onRemove: () => void
}) {
  return (
    <div
      className="flex items-start gap-3 rounded-2xl bg-muted p-3 max-sm:flex-col"
      onDragOver={(e) => {
        if (canEdit && !busy) e.preventDefault()
      }}
      onDrop={(e) => {
        e.preventDefault()
        const file = e.dataTransfer.files?.[0]
        if (canEdit && !busy && file) onPick(file)
      }}
    >
      <ThemedImage src={url} alt={label} aspect={aspect} className="max-w-[240px] rounded-xl border border-border" />
      <div className="flex w-full min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <Label className="shrink-0">{label}</Label>
          {url && <span className="min-w-0 truncate text-[13px] text-muted-foreground">{url.split('/').pop()}</span>}
        </div>
        <p className="text-[13px] text-muted-foreground">{hint}</p>
        {error && <p className="text-[13px] text-destructive">{error}</p>}
        <div className="flex items-center gap-1.5">
          <Label
            htmlFor={`asset-${rowKey}`}
            aria-label={`Upload ${label}`}
            className={cn(
              'inline-flex h-11 cursor-pointer items-center gap-2 rounded-full bg-card px-4 text-sm font-medium transition-colors hover:bg-accent has-[+input:focus-visible]:ring-[3px] has-[+input:focus-visible]:ring-ring/50',
              (!canEdit || busy) && 'pointer-events-none opacity-50',
            )}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <UploadCloud className="size-4" />}
            {busy ? 'Uploading…' : 'Upload'}
          </Label>
          <input
            id={`asset-${rowKey}`}
            type="file"
            accept={IMAGE_ACCEPT}
            multiple={false}
            className="sr-only"
            disabled={!canEdit || busy}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) onPick(file)
              e.target.value = ''
            }}
          />
          {url && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={!canEdit || busy}
              aria-label={`Remove ${label}`}
              onClick={onRemove}
            >
              <RotateCcw />
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

// The 'platform-default' deferred option: when the selected preset defines
// the slot, dropping to it restores the PRESET font — label honestly
// (display-only; the onValueChange behavior is the same).
export function fontDefaultLabel(presetValue?: string) {
  return presetValue ? 'Preset default' : 'Platform default'
}

/**
 * One font row (P2 Task 7): curated gstatic family dropdown (URL values land
 * in `draft.typography.{heading,body}_font_url`) OR a .woff2 upload ≤ the
 * font limit; the saved URL is re-gated by `themeFontUrlOk` at save+resolve.
 */
function FontRow({
  label,
  value,
  presetValue,
  busy,
  error,
  canEdit,
  onSelect,
  onPick,
  onRemove,
}: {
  label: string
  value?: string
  presetValue?: string
  busy: boolean
  error: string | null
  canEdit: boolean
  onSelect: (url: string) => void
  onPick: (file: File) => void
  onRemove: () => void
}) {
  const family = value ? FONT_URL_TO_FAMILY.get(value) : undefined
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-muted p-3">
      <div className="flex min-w-[180px] flex-1 flex-col gap-1">
        <Label>{label}</Label>
        <p className="text-[13px] text-muted-foreground">
          {`Google OFL families or your own .woff2 (≤ ${(FONT_LIMIT / 1_048_576).toFixed(1)} MB)`}
        </p>
        {error && <p className="text-[13px] text-destructive">{error}</p>}
      </div>
      <Select
        value={family ?? (value ? 'custom' : 'platform-default')}
        disabled={!canEdit || busy}
        onValueChange={(v) => {
          // The sentinel "custom" is a display-only option for an already
          // uploaded custom .woff2 (picked via the file input) — never a
          // value to write to the draft.
          if (v === 'custom') return
          onSelect(v === 'platform-default' ? '' : v)
        }}
      >
        <SelectTrigger aria-label={`${label} family`} className="w-[180px] bg-card">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="platform-default">{fontDefaultLabel(presetValue)}</SelectItem>
          {value && family === undefined && <SelectItem value="custom">Custom upload</SelectItem>}
          {FONT_FAMILY_ITEMS.map(([name, url]) => (
            <SelectItem key={url} value={url}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Label
        htmlFor={`font-${label.replace(/\s+/g, '-').toLowerCase()}`}
        aria-label={`Upload custom ${label.toLowerCase()}`}
        className={cn(
          'inline-flex h-11 cursor-pointer items-center justify-center rounded-full bg-card px-3.5 text-sm font-medium transition-colors hover:bg-accent has-[+input:focus-visible]:ring-[3px] has-[+input:focus-visible]:ring-ring/50',
          (!canEdit || busy) && 'pointer-events-none opacity-50',
        )}
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <UploadCloud className="size-4" />}
      </Label>
      <input
        id={`font-${label.replace(/\s+/g, '-').toLowerCase()}`}
        type="file"
        accept=".woff2"
        multiple={false}
        className="sr-only"
        disabled={!canEdit || busy}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) onPick(file)
          e.target.value = ''
        }}
      />
      {value !== undefined && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={!canEdit || busy}
          aria-label={`Reset ${label.toLowerCase()}`}
          onClick={onRemove}
        >
          <RotateCcw />
        </Button>
      )}
    </div>
  )
}
