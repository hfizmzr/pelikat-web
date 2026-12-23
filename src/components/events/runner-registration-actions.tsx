'use client'

import { Check, CircleAlert, LoaderCircle, User } from "lucide-react"
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { MERCH_SIZE_PRESETS } from '@/lib/merch'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

interface RaceCategory {
  id: string
  name: string
  gender: string | null
  min_age: number | null
  max_age: number | null
  price: number | null
  max_slots: number | null
}

interface RunnerRegistrationActionsProps {
  eventId: string
  eventName?: string
  isVirtual?: boolean
  categories: RaceCategory[]
  hasRunnerProfile: boolean
  runner: {
    name: string | null
    email: string | null
    tShirtSize: string | null
    emergencyContactName: string | null
    emergencyContactPhone: string | null
    dob: string | null
    gender: string | null
    phone: string | null
    icOnFile: boolean
  }
}

function formatCategoryPrice(price: number | null) {
  if (price != null && Number(price) === 0) return 'Free (RM 0)'
  if (price == null) return 'Price TBA'
  return `RM ${price}`
}

function DetailRow({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'success' | 'warning' }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'min-w-0 text-right font-medium wrap-break-word',
          tone === 'success' && 'text-success',
          tone === 'warning' && 'text-warning',
        )}
      >
        {value}
      </dd>
    </div>
  )
}

function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="flex items-center gap-2.5 rounded-xl bg-destructive/10 p-4 text-sm text-destructive">
      <CircleAlert aria-hidden="true" className="size-5 shrink-0" />
      {children}
    </p>
  )
}

export function RunnerRegistrationActions({
  eventId,
  eventName,
  isVirtual = false,
  categories,
  hasRunnerProfile,
  runner,
}: RunnerRegistrationActionsProps) {
  const router = useRouter()
  const supabase = createClient()
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [selectedCategoryId, setSelectedCategoryId] = useState(categories[0]?.id ?? '')
  const [reviewOpen, setReviewOpen] = useState(false)
  const [shirtSize, setShirtSize] = useState(runner.tShirtSize ?? '')

  const selectedCategory = categories.find((c) => c.id === selectedCategoryId) ?? null
  const isFreeCategory = selectedCategory?.price != null && Number(selectedCategory.price) === 0

  const handleOpenReview = () => {
    setError(null)

    if (!hasRunnerProfile) {
      setError('Complete your runner profile before registering.')
      return
    }
    if (!selectedCategoryId || !selectedCategory) {
      setError('Choose a race category before registering.')
      return
    }

    setShirtSize((prev) => prev || runner.tShirtSize || '')
    setReviewOpen(true)
  }

  const handleConfirmRegister = () => {
    setError(null)

    if (!hasRunnerProfile) {
      setError('Complete your runner profile before registering.')
      return
    }
    if (!selectedCategoryId || !selectedCategory) {
      setError('Choose a race category before registering.')
      return
    }
    if (!isVirtual && !shirtSize) {
      setError('Choose a t-shirt size before confirming.')
      return
    }

    startTransition(async () => {
      const { error } = await supabase.rpc('register_for_event', {
        p_event_id: eventId,
        p_category_id: selectedCategoryId,
      })
      if (error) {
        // Unique violation on (event_id, runner_id) → HTTP 409 from PostgREST
        setError(
          error.code === '23505' &&
            error.message.includes('registrations_event_runner_unique')
            ? 'You are already registered for this event.'
            : error.message
        )
        return
      }

      if (shirtSize && shirtSize !== (runner.tShirtSize ?? '')) {
        const { data: { user } } = await supabase.auth.getUser()
        const { error: profileError } = user
          ? await supabase
              .from('runner_profiles')
              .update({ t_shirt_size: shirtSize })
              .eq('user_id', user.id)
          : { error: new Error('Not signed in') }
        if (profileError) {
          toast.warning('Registration saved, but your saved t-shirt size could not be updated.')
        }
      }

      setReviewOpen(false)
      // Confirmation email + push (UC11 step 8, FR-29) are sent by the
      // registrations_notify_confirmed trigger once confirmed with a BIB
      // (immediately for RM 0 categories via migration 107, or after payment
      // for paid categories via migration 084) — nothing to send from here.
      router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-4">
      {categories.length > 0 && (
        <div role="group" aria-label="Race category" className="flex flex-col gap-2">
          {categories.map((category) => {
            const isSelected = selectedCategoryId === category.id
            return (
              <button
                key={category.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelectedCategoryId(category.id)}
                disabled={isPending}
                className={cn(
                  'flex items-center gap-3.5 rounded-2xl p-4 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-60 forced-colors:aria-pressed:outline-2',
                  isSelected ? 'bg-secondary text-secondary-foreground' : 'bg-card text-card-foreground hover:bg-muted',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex size-6 shrink-0 items-center justify-center rounded-full',
                    isSelected ? 'bg-secondary-foreground text-secondary' : 'border-2 border-input',
                  )}
                >
                  {isSelected && <Check className="size-4" strokeWidth={3} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3 font-semibold">
                    <span className="min-w-0 wrap-break-word">{category.name}</span>
                    <span className="shrink-0">{formatCategoryPrice(category.price)}</span>
                  </span>
                  <span className={cn('mt-0.5 block text-sm', !isSelected && 'text-muted-foreground')}>
                    {[
                      category.gender || 'Any',
                      !category.min_age && !category.max_age ? 'All ages' : `Ages ${category.min_age || 0} to ${category.max_age || 99}`,
                      category.max_slots && `${category.max_slots} slots max`,
                    ].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      )}

      {/* Re-registration prefill (FR-46): one-glance saved profile data */}
      {hasRunnerProfile && (
        <Card className="gap-3 p-5">
          <div className="flex items-center justify-between gap-3">
            <p className="flex items-center gap-2.5 font-semibold">
              <User aria-hidden="true" className="size-5 shrink-0" />
              Using your saved profile
            </p>
            <Button asChild variant="link" size="sm" className="-my-2 -mr-3">
              {/* A plain link on purpose: Next.js reuses this page on Back after a
                  <Link>, which would still show the details from before the edit. */}
              <a href="/runner/profile">Edit</a>
            </Button>
          </div>

          <dl className="flex flex-col gap-2 text-sm">
            <DetailRow label="Name" value={runner.name || 'Not set'} />
            <DetailRow label="Email" value={runner.email || 'Not set'} />
            <DetailRow
              label="Date of birth"
              value={runner.dob ? new Date(runner.dob).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Not set'}
            />
            <DetailRow
              label="Gender"
              value={runner.gender === 'M' ? 'Male' : runner.gender === 'F' ? 'Female' : runner.gender || 'Not set'}
            />
            {/* IC count never leaves the database encrypted; display matches the profile page's own policy. */}
            <DetailRow
              label="IC / passport"
              value={runner.icOnFile ? 'Securely on file (encrypted)' : 'Not set'}
              tone={runner.icOnFile ? 'success' : 'warning'}
            />
            <DetailRow label="Phone" value={runner.phone || 'Not set'} />
            <DetailRow label="T-shirt size" value={runner.tShirtSize || 'Not set'} tone={runner.tShirtSize ? undefined : 'warning'} />
            <DetailRow
              label="Emergency contact"
              value={
                runner.emergencyContactName
                  ? [runner.emergencyContactName, runner.emergencyContactPhone].filter(Boolean).join(' · ')
                  : 'Not set'
              }
              tone={runner.emergencyContactName ? undefined : 'warning'}
            />
          </dl>

          {!runner.tShirtSize && (
            <p className="rounded-xl bg-attention p-3 text-sm text-attention-foreground">
              Set a t-shirt size in your profile so the right shirt is reserved at REPC.
            </p>
          )}
        </Card>
      )}

      {error && !reviewOpen && <ErrorNote>{error}</ErrorNote>}

      <Button
        type="button"
        size="lg"
        onClick={handleOpenReview}
        disabled={isPending || categories.length === 0}
        className="h-14 w-full text-base"
      >
        Register now
      </Button>

      <Dialog open={reviewOpen} onOpenChange={(open) => !isPending && setReviewOpen(open)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Review registration</DialogTitle>
            <DialogDescription>
              {eventName ? `Confirm your details for ${eventName}.` : 'Confirm your category and t-shirt size before registering.'}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4">
            <dl className="flex flex-col gap-2 rounded-2xl bg-muted p-4 text-[15px]">
              <DetailRow label="Category" value={selectedCategory?.name} />
              <DetailRow
                label="Fee"
                value={formatCategoryPrice(selectedCategory?.price ?? null)}
                tone={isFreeCategory ? 'success' : undefined}
              />
              <DetailRow label="Runner" value={runner.name || 'Not set'} />
              {runner.emergencyContactName && <DetailRow label="Emergency contact" value={runner.emergencyContactName} />}
            </dl>

            {!isVirtual && (
              <div className="flex flex-col gap-2">
                <label htmlFor="review_t_shirt_size" className="text-sm font-medium">
                  T-shirt size
                </label>
                <Select
                  value={shirtSize || undefined}
                  disabled={isPending}
                  onValueChange={(value) => {
                    setShirtSize(value)
                    if (error) setError(null)
                  }}
                >
                  <SelectTrigger id="review_t_shirt_size" className="w-full">
                    <SelectValue placeholder="Select size" />
                  </SelectTrigger>
                  <SelectContent>
                    {MERCH_SIZE_PRESETS.map((size) => (
                      <SelectItem key={size} value={size}>{size}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {isFreeCategory && (
              <p className="text-sm text-success">
                No payment required — your registration{isVirtual ? '' : ' and BIB'} will be confirmed immediately.
              </p>
            )}

            {error && <ErrorNote>{error}</ErrorNote>}
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" size="lg" onClick={() => setReviewOpen(false)} disabled={isPending}>
              Back
            </Button>
            <Button type="button" size="lg" onClick={handleConfirmRegister} disabled={isPending}>
              {isPending ? (
                <>
                  <LoaderCircle aria-hidden="true" className="animate-spin" />
                  Processing...
                </>
              ) : isFreeCategory ? (
                'Confirm free registration'
              ) : (
                'Confirm registration'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
