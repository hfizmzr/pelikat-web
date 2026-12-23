'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ImagePlus, Loader2, Plus, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { createClient } from '@/lib/supabase/client'
import {
  MERCH_FULFILLMENT_MODE_LABEL,
  MERCH_IMAGE_BUCKET,
  MERCH_SIZE_PRESETS,
  fromMalaysiaDateTimeLocal,
  merchImageUrl,
  toMalaysiaDateTimeLocal,
  type MerchFulfillmentMode,
  type MerchProduct,
} from '@/lib/merch'
import { saveMerchProduct, type MerchVariantInput } from '@/components/merch/actions'
import type { MerchEventOption } from '@/components/merch/queries'

const STORE_WIDE = 'store'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

type VariantRow = {
  key: string
  id?: string
  size: string
  color: string
  stock: string
}

type ProductFormDialogProps = {
  events: MerchEventOption[]
  /** Event preselected for a new product (the one being viewed), if any */
  defaultEventId: string | null
  organizerId: string
  product?: MerchProduct
  trigger: React.ReactNode
}

function toRows(product?: MerchProduct): VariantRow[] {
  if (!product || product.merch_variants.length === 0) {
    return [{ key: crypto.randomUUID(), size: '', color: '', stock: '0' }]
  }
  return product.merch_variants.map((v) => ({
    key: v.id,
    id: v.id,
    size: v.size ?? '',
    color: v.color ?? '',
    stock: String(v.stock),
  }))
}

function initialSelling(product: MerchProduct | undefined, defaultEventId: string | null) {
  const eventId = product ? product.event_id : defaultEventId
  return {
    eventValue: eventId ?? STORE_WIDE,
    mode: product?.fulfillment_mode ?? (eventId ? 'pickup' : 'delivery'),
    deadline: product?.order_deadline ? toMalaysiaDateTimeLocal(product.order_deadline) : '',
  } as { eventValue: string; mode: MerchFulfillmentMode; deadline: string }
}

export function ProductFormDialog({ events, defaultEventId, organizerId, product, trigger }: ProductFormDialogProps) {
  const router = useRouter()
  const isEdit = Boolean(product)
  const [open, setOpen] = useState(false)
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [isActive, setIsActive] = useState(product?.is_active ?? true)
  const [variants, setVariants] = useState<VariantRow[]>(() => toRows(product))
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(merchImageUrl(product?.image_path ?? null))
  const [removeImage, setRemoveImage] = useState(false)
  const [selling, setSelling] = useState(() => initialSelling(product, defaultEventId))
  const eventId = selling.eventValue === STORE_WIDE ? null : selling.eventValue
  const selectedEvent = events.find((e) => e.id === eventId)
  const offersDelivery = selling.mode !== 'pickup'
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Release the local preview blob when it is replaced, cleared or the dialog unmounts
  useEffect(() => {
    if (!imagePreview?.startsWith('blob:')) return
    return () => URL.revokeObjectURL(imagePreview)
  }, [imagePreview])

  const resetState = () => {
    setError(null)
    setIsActive(product?.is_active ?? true)
    setVariants(toRows(product))
    setImageFile(null)
    setImagePreview(merchImageUrl(product?.image_path ?? null))
    setRemoveImage(false)
    setSelling(initialSelling(product, defaultEventId))
  }

  const changeEvent = (value: string) => {
    setSelling((current) => ({
      ...current,
      eventValue: value,
      // Pickup happens at an event's REPC: store-wide products deliver
      mode: value === STORE_WIDE ? 'delivery' : current.mode,
    }))
  }

  const handleOpenChange = (next: boolean) => {
    if (isPending) return
    if (next) resetState()
    setOpen(next)
  }

  const handleImageChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
      setError('Image must be JPG, PNG or WebP.')
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError('Image must be 5MB or smaller.')
      return
    }
    setError(null)
    setImageFile(file)
    setRemoveImage(false)
    setImagePreview(URL.createObjectURL(file))
  }

  const clearImage = () => {
    setImageFile(null)
    setImagePreview(null)
    setRemoveImage(true)
  }

  const updateVariant = (key: string, patch: Partial<VariantRow>) => {
    setVariants((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  }

  const addVariant = (size = '') => {
    setVariants((rows) => {
      // Replace the untouched starter row instead of stacking an empty one
      if (rows.length === 1 && !rows[0].id && !rows[0].size && !rows[0].color && rows[0].stock === '0') {
        return [{ ...rows[0], size }]
      }
      return [...rows, { key: crypto.randomUUID(), size, color: '', stock: '0' }]
    })
  }

  const addSizeRun = () => {
    setVariants((rows) => {
      const existing = new Set(rows.map((r) => r.size.toUpperCase()))
      const kept = rows.filter((r) => r.id || r.size || r.color || r.stock !== '0')
      const added = MERCH_SIZE_PRESETS.filter((s) => !existing.has(s)).map((size) => ({
        key: crypto.randomUUID(),
        size,
        color: '',
        stock: '0',
      }))
      return [...kept, ...added]
    })
  }

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)

    const variantInputs: MerchVariantInput[] = variants.map((row) => ({
      id: row.id,
      size: row.size || null,
      color: row.color || null,
      stock: Number.parseInt(row.stock || '0', 10),
    }))

    let orderDeadline: string | null = null
    if (selling.deadline) {
      orderDeadline = fromMalaysiaDateTimeLocal(selling.deadline)
      if (!orderDeadline) {
        setError('Order deadline is not a valid date.')
        return
      }
    } else if (!eventId) {
      setError('Set an order deadline for this product.')
      return
    }

    setError(null)
    startTransition(async () => {
      const supabase = createClient()
      let imagePath = removeImage ? null : (product?.image_path ?? null)
      let uploadedPath: string | null = null

      if (imageFile) {
        const ext = imageFile.name.split('.').pop()?.toLowerCase() || 'jpg'
        uploadedPath = `${organizerId}/${eventId ?? STORE_WIDE}/${crypto.randomUUID()}.${ext}`
        const { error: uploadError } = await supabase.storage
          .from(MERCH_IMAGE_BUCKET)
          .upload(uploadedPath, imageFile, { contentType: imageFile.type })
        if (uploadError) {
          setError(`Image upload failed: ${uploadError.message}`)
          return
        }
        imagePath = uploadedPath
      }

      const result = await saveMerchProduct({
        id: product?.id,
        eventId,
        orderDeadline,
        fulfillmentMode: selling.mode,
        deliveryFee: Number.parseFloat(String(formData.get('delivery_fee') || '0')),
        deliveryNotes: String(formData.get('delivery_notes') ?? ''),
        name: String(formData.get('name') ?? ''),
        description: String(formData.get('description') ?? ''),
        price: Number.parseFloat(String(formData.get('price') || '0')),
        lowStockThreshold: Number.parseInt(String(formData.get('low_stock_threshold') || '0'), 10),
        isActive,
        imagePath,
        variants: variantInputs,
      })

      if (!result.ok) {
        if (uploadedPath) await supabase.storage.from(MERCH_IMAGE_BUCKET).remove([uploadedPath])
        setError(result.error)
        return
      }

      toast.success(isEdit ? 'Product updated' : 'Product created')
      setOpen(false)
      router.refresh()
    })
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>

      <DialogContent className="sm:max-w-[640px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit product' : 'Create product'}</DialogTitle>
          <DialogDescription>
            Runners see active products in the Pelikat merch store until the order deadline. Fields marked * are
            required.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5 mt-2">
          {/* Image + core fields */}
          <div className="grid gap-4 sm:grid-cols-[140px_1fr]">
            <div className="flex flex-col gap-2">
              <Label>Image</Label>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isPending}
                className="relative flex aspect-square w-full max-w-40 cursor-pointer items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-input text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {imagePreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={imagePreview} alt="Product preview" className="h-full w-full object-cover" />
                ) : (
                  <span className="flex flex-col items-center gap-1 text-sm font-medium">
                    <ImagePlus aria-hidden="true" className="size-6" />
                    Upload
                  </span>
                )}
              </button>
              {imagePreview && (
                <Button type="button" variant="ghost" size="sm" onClick={clearImage} disabled={isPending}>
                  <X aria-hidden="true" /> Remove
                </Button>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPTED_IMAGE_TYPES.join(',')}
                className="hidden"
                onChange={handleImageChange}
              />
            </div>

            <div className="grid gap-4">
              <div className="grid gap-1.5">
                <Label htmlFor="merch-name">Name *</Label>
                <Input
                  id="merch-name"
                  name="name"
                  defaultValue={product?.name}
                  placeholder="e.g. Finisher Tee"
                  required
                  maxLength={120}
                  disabled={isPending}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="merch-description">Description</Label>
                <Textarea
                  id="merch-description"
                  name="description"
                  defaultValue={product?.description ?? ''}
                  placeholder="Material, fit, what's included…"
                  rows={3}
                  maxLength={1000}
                  disabled={isPending}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-1.5">
                  <Label htmlFor="merch-price">Price (RM) *</Label>
                  <Input
                    id="merch-price"
                    name="price"
                    type="number"
                    min={0}
                    step="0.01"
                    defaultValue={product?.price ?? ''}
                    placeholder="0.00"
                    required
                    disabled={isPending}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="merch-threshold">Low-stock alert at</Label>
                  <Input
                    id="merch-threshold"
                    name="low_stock_threshold"
                    type="number"
                    min={0}
                    step={1}
                    defaultValue={product?.low_stock_threshold ?? 5}
                    disabled={isPending}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Selling: event, fulfilment, deadline */}
          <div className="grid gap-4 rounded-2xl bg-muted p-4">
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="merch-event">Event</Label>
                <Select value={selling.eventValue} onValueChange={changeEvent} disabled={isPending}>
                  <SelectTrigger id="merch-event" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={STORE_WIDE}>No event (store-wide)</SelectItem>
                    {events.map((event) => (
                      <SelectItem key={event.id} value={event.id}>
                        {event.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selectedEvent && selectedEvent.status !== 'published' && (
                  <p className="text-[13px] text-warning">Runners see it once this event is published.</p>
                )}
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="merch-fulfillment">How runners get it *</Label>
                <Select
                  value={selling.mode}
                  onValueChange={(mode) => setSelling((c) => ({ ...c, mode: mode as MerchFulfillmentMode }))}
                  disabled={isPending}
                >
                  <SelectTrigger id="merch-fulfillment" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(['pickup', 'delivery', 'both'] as const).map((mode) => (
                      <SelectItem key={mode} value={mode} disabled={!eventId && mode !== 'delivery'}>
                        {MERCH_FULFILLMENT_MODE_LABEL[mode]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!eventId && (
                  <p className="text-[13px] text-muted-foreground">Pickup needs an event (collected at its REPC).</p>
                )}
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="merch-deadline">Order deadline (Malaysia time){eventId ? '' : ' *'}</Label>
              <Input
                id="merch-deadline"
                type="datetime-local"
                value={selling.deadline}
                onChange={(e) => setSelling((c) => ({ ...c, deadline: e.target.value }))}
                required={!eventId}
                disabled={isPending}
                className="sm:w-64"
              />
              <p className="text-[13px] text-muted-foreground">
                {eventId
                  ? 'Leave empty to close orders at the end of the event day.'
                  : 'The product leaves the store after this time.'}
              </p>
            </div>

            {offersDelivery && (
              <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
                <div className="grid gap-1.5">
                  <Label htmlFor="merch-delivery-fee">Delivery fee (RM)</Label>
                  <Input
                    id="merch-delivery-fee"
                    name="delivery_fee"
                    type="number"
                    min={0}
                    step="0.01"
                    defaultValue={product?.delivery_fee ?? 0}
                    disabled={isPending}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="merch-delivery-notes">Delivery notes</Label>
                  <Input
                    id="merch-delivery-notes"
                    name="delivery_notes"
                    defaultValue={product?.delivery_notes ?? ''}
                    placeholder="e.g. Ships within 5 working days, Peninsular only"
                    maxLength={500}
                    disabled={isPending}
                  />
                </div>
                <p className="sm:col-span-2 text-[13px] text-muted-foreground -mt-2">
                  You ship delivery orders yourself. The runner pays one delivery fee per order (the highest among its
                  items), and it goes to you in full. Pelikat&apos;s fee applies to item prices only.
                </p>
              </div>
            )}
          </div>

          {/* Variants */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>Variants & stock *</Label>
              <div className="flex flex-wrap gap-1.5">
                <Button type="button" variant="outline" size="sm" onClick={addSizeRun} disabled={isPending}>
                  Add XS–XXL
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => addVariant()} disabled={isPending}>
                  <Plus aria-hidden="true" /> Variant
                </Button>
              </div>
            </div>
            <p className="text-[13px] text-muted-foreground">
              Leave size and color empty for single-SKU items like tumblers.
            </p>

            <div className="space-y-2">
              <div className="hidden sm:grid grid-cols-[1fr_1fr_100px_40px] gap-2 px-1 text-[13px] text-muted-foreground">
                <span>Size</span>
                <span>Color</span>
                <span>Stock</span>
                <span />
              </div>
              {variants.map((row) => (
                <div key={row.key} className="grid grid-cols-[1fr_1fr_80px_40px] sm:grid-cols-[1fr_1fr_100px_40px] gap-2">
                  <Input
                    aria-label="Size"
                    value={row.size}
                    onChange={(e) => updateVariant(row.key, { size: e.target.value })}
                    placeholder="One size"
                    maxLength={20}
                    list="merch-size-presets"
                    disabled={isPending}
                  />
                  <Input
                    aria-label="Color"
                    value={row.color}
                    onChange={(e) => updateVariant(row.key, { color: e.target.value })}
                    placeholder="—"
                    maxLength={30}
                    disabled={isPending}
                  />
                  <Input
                    aria-label="Stock"
                    type="number"
                    min={0}
                    step={1}
                    value={row.stock}
                    onChange={(e) => updateVariant(row.key, { stock: e.target.value })}
                    required
                    disabled={isPending}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Remove variant"
                    onClick={() => setVariants((rows) => rows.filter((r) => r.key !== row.key))}
                    disabled={isPending || variants.length === 1}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
              <datalist id="merch-size-presets">
                {MERCH_SIZE_PRESETS.map((size) => (
                  <option key={size} value={size} />
                ))}
              </datalist>
            </div>
          </div>

          {/* Visibility */}
          <label htmlFor="merch-active" className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl bg-muted p-4">
            <span>
              <span className="block text-sm font-medium">Visible in store</span>
              <span className="block text-[13px] text-muted-foreground">Inactive products are hidden from runners.</span>
            </span>
            <Switch id="merch-active" checked={isActive} onCheckedChange={setIsActive} disabled={isPending} />
          </label>

          {error && (
            <p role="alert" className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending && <Loader2 className="animate-spin" />}
              {isEdit ? 'Save changes' : 'Create product'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
