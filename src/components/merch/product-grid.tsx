'use client'

import { Button } from '@/components/ui/button'
import { StatusTag } from '@/components/ui/status-tag'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Eye, EyeOff, Loader2, Pencil, Shirt, Trash2 } from "lucide-react"
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { ProductFormDialog } from '@/components/merch/product-form-dialog'
import { deleteMerchProduct, setMerchProductActive } from '@/components/merch/actions'
import {
  MERCH_FULFILLMENT_MODE_LABEL,
  formatMerchDeadline,
  formatRM,
  isMerchDeadlinePassed,
  merchImageUrl,
  stockLevel,
  variantLabel,
  type MerchProduct,
  type StockLevel,
} from '@/lib/merch'
import { cn } from '@/lib/utils'
import type { MerchEventOption } from '@/components/merch/queries'

const LEVEL_CHIP: Record<StockLevel, string> = {
  out: 'bg-destructive/10 text-destructive',
  low: 'bg-attention text-attention-foreground',
  ok: 'bg-muted text-muted-foreground',
}

type ProductGridProps = {
  products: MerchProduct[]
  events: MerchEventOption[]
  organizerId: string
  defaultMerchFeePct?: number
}

export function ProductGrid({
  products,
  events,
  organizerId,
  defaultMerchFeePct = 5,
}: ProductGridProps) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] gap-3">
      {products.map((product) => (
        <ProductCard
          key={product.id}
          product={product}
          events={events}
          organizerId={organizerId}
          defaultMerchFeePct={defaultMerchFeePct}
        />
      ))}
    </div>
  )
}

function ProductCard({
  product,
  events,
  organizerId,
  defaultMerchFeePct,
}: {
  product: MerchProduct
  events: MerchEventOption[]
  organizerId: string
  defaultMerchFeePct: number
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [deleteOpen, setDeleteOpen] = useState(false)

  const variants = product.merch_variants
  const totalStock = variants.reduce((sum, v) => sum + v.stock, 0)
  const alertCount = variants.filter((v) => stockLevel(v.stock, product.low_stock_threshold) !== 'ok').length
  const imageUrl = merchImageUrl(product.image_path)
  const eventName = product.event_id ? events.find((e) => e.id === product.event_id)?.name ?? 'Event' : null
  const deadlinePassed = isMerchDeadlinePassed(product.order_deadline)

  const toggleActive = () => {
    startTransition(async () => {
      const result = await setMerchProductActive(product.id, !product.is_active)
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      toast.success(product.is_active ? 'Hidden from store' : 'Visible in store')
      router.refresh()
    })
  }

  const handleDelete = () => {
    startTransition(async () => {
      const result = await deleteMerchProduct(product.id)
      setDeleteOpen(false)
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      toast.success('Product deleted')
      router.refresh()
    })
  }

  return (
    <article className="flex flex-col overflow-hidden rounded-3xl bg-card">
      <div className="relative flex aspect-[16/9] items-center justify-center bg-secondary text-secondary-foreground">
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={imageUrl} alt={product.name} className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <Shirt aria-hidden="true" className="size-9" strokeWidth={1.5} />
        )}
        {/* A solid tag, so it stays readable on any photo. */}
        <StatusTag
          tone={product.is_active ? 'success' : 'neutral'}
          icon={product.is_active ? Eye : EyeOff}
          className="absolute top-3 right-3 bg-card"
        >
          {product.is_active ? 'In store' : 'Hidden'}
        </StatusTag>
      </div>

      <div className="flex flex-1 flex-col gap-4 p-5">
        <div className="min-w-0">
          <h3 className="line-clamp-2 text-[17px] leading-snug font-semibold wrap-break-word">{product.name}</h3>
          {product.description && (
            <p className="mt-1 line-clamp-2 text-sm wrap-break-word text-muted-foreground">{product.description}</p>
          )}
        </div>

        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-2xl leading-7 font-semibold tracking-tight tabular-nums">{formatRM(product.price)}</p>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              Pelikat fee{' '}
              {product.platform_fee_pct != null
                ? Number(product.platform_fee_pct)
                : defaultMerchFeePct}
              %
            </p>
          </div>
          <div className="text-right">
            <p className="text-2xl leading-7 font-semibold tracking-tight tabular-nums">{totalStock}</p>
            <p className={cn('mt-0.5 text-[13px]', alertCount > 0 ? 'text-warning' : 'text-muted-foreground')}>
              {alertCount > 0 ? `${alertCount} low / sold out` : 'in stock'}
            </p>
          </div>
        </div>

        <div className="text-[13px] text-muted-foreground">
          <p className="wrap-break-word">
            {eventName ?? 'Store-wide'} · {MERCH_FULFILLMENT_MODE_LABEL[product.fulfillment_mode]}
            {product.fulfillment_mode !== 'pickup' &&
              ` · delivery ${product.delivery_fee > 0 ? formatRM(product.delivery_fee) : 'free'}`}
          </p>
          <p className={deadlinePassed ? 'text-warning' : undefined}>
            {deadlinePassed ? 'Orders closed ' : 'Orders close '}
            {formatMerchDeadline(product.order_deadline)}
          </p>
        </div>

        <ul aria-label="Variants and stock" className="flex flex-wrap gap-1.5">
          {variants.map((v) => (
            <li
              key={v.id}
              className={cn(
                'rounded-sm px-2 py-1 text-[12px] leading-4 font-medium',
                LEVEL_CHIP[stockLevel(v.stock, product.low_stock_threshold)]
              )}
            >
              {variantLabel(v)} · {v.stock}
            </li>
          ))}
        </ul>

        <div className="mt-auto flex items-center gap-1 pt-1">
          <ProductFormDialog
            events={events}
            defaultEventId={product.event_id}
            organizerId={organizerId}
            product={product}
            trigger={
              <Button variant="secondary" className="mr-1 flex-1">
                <Pencil aria-hidden="true" /> Edit
              </Button>
            }
          />
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleActive}
            disabled={isPending}
            title={product.is_active ? 'Hide from store' : 'Show in store'}
            aria-label={product.is_active ? 'Hide from store' : 'Show in store'}
          >
            {isPending ? <Loader2 className="animate-spin" /> : product.is_active ? <EyeOff /> : <Eye />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setDeleteOpen(true)}
            disabled={isPending}
            title="Delete product"
            aria-label="Delete product"
            className="hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 />
          </Button>
        </div>
      </div>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {product.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the product, its variants and image. Products that already have orders
              can&apos;t be deleted. Hide them from the store instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                handleDelete()
              }}
              disabled={isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isPending && <Loader2 className="animate-spin" />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  )
}
