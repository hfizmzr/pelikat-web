'use client'

import { CircleAlert, LoaderCircle, User } from "lucide-react"
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { MERCH_SIZE_PRESETS } from '@/lib/merch'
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
        <div className="flex flex-col gap-2">
          {categories.map((category) => {
            const isSelected = selectedCategoryId === category.id
            return (
              <button
                key={category.id}
                onClick={() => setSelectedCategoryId(category.id)}
                disabled={isPending}
                className={`flex flex-col text-left p-4 rounded-xl border transition-[color,background-color,border-color,opacity] ${
                  isSelected 
                    ? 'bg-primary/10 border-primary' 
                    : 'bg-card border-border/60 hover:border-muted-foreground/30'
                }`}
              >
                <div className="flex justify-between items-center w-full mb-1">
                  <span className={`text-[14px] font-medium ${isSelected ? 'text-primary' : 'text-foreground'}`}>
                    {category.name}
                  </span>
                  <span className={`text-[14px] font-medium ${isSelected ? 'text-primary' : 'text-foreground'}`}>
                    {formatCategoryPrice(category.price)}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  <span>{category.gender || 'Any'}</span>
                  <span>•</span>
                  <span>{!category.min_age && !category.max_age ? 'All ages' : `Ages ${category.min_age || 0} to ${category.max_age || 99}`}</span>
                  {category.max_slots && (
                    <>
                      <span>•</span>
                      <span>{category.max_slots} slots max</span>
                    </>
                  )}
                </div>
              </button>
            )
          })}
        </div>
      )}

      {/* Re-registration prefill (FR-46): one-glance saved profile data */}
      {hasRunnerProfile && (
        <div className={`p-4 rounded-xl border ${
          runner.tShirtSize
            ? 'bg-card border-border/60'
            : 'bg-warning dark:bg-warning/5 border-warning dark:border-warning/30'
        } flex flex-col gap-3`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <User className="size-[18px] text-success" />
              <span className="text-[12px] font-medium text-foreground">Using your saved profile</span>
            </div>
            <a href="/runner/profile" className="text-[11px] font-medium text-primary hover:underline shrink-0">
              Edit
            </a>
          </div>

          <div className="grid gap-2 text-[12px]">
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Name</span>
              <span className="text-foreground font-medium text-right truncate">{runner.name || 'Not set'}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Email</span>
              <span className="text-foreground font-medium text-right truncate">{runner.email || 'Not set'}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Date of birth</span>
              <span className="text-foreground font-medium text-right truncate">
                {runner.dob ? new Date(runner.dob).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Not set'}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Gender</span>
              <span className="text-foreground font-medium text-right truncate">
                {!!runner.gender && (runner.gender === 'M' ? 'Male' : runner.gender === 'F' ? 'Female' : runner.gender)}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">IC / passport</span>
              <span className={runner.icOnFile ? 'text-success font-medium' : 'text-warning font-medium'}>
                {/* IC count never leaves the database encrypted; display matches the profile page's own policy. */}
                {runner.icOnFile ? 'Securely on file (encrypted)' : 'Not set'}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Phone</span>
              <span className="text-foreground font-medium text-right truncate">{runner.phone || 'Not set'}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">T-shirt size</span>
              <span className={`font-medium text-right ${runner.tShirtSize ? 'text-foreground' : 'text-warning'}`}>
                {runner.tShirtSize || 'Not set'}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Emergency contact</span>
              <span className={`font-medium text-right truncate ${runner.emergencyContactName ? 'text-foreground' : 'text-warning'}`}>
                {runner.emergencyContactName
                  ? `${runner.emergencyContactName}${runner.emergencyContactPhone ? ` · ${runner.emergencyContactPhone}` : ''}`
                  : 'Not set'}
              </span>
            </div>
          </div>

          {!runner.tShirtSize && (
            <p className="text-[11px] text-warning">Set a t-shirt size in your profile so the right shirt is reserved at REPC.</p>
          )}
        </div>
      )}

      {error && !reviewOpen && (
        <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 dark:border-destructive/20 text-destructive text-[12px] flex items-center gap-2">
          <CircleAlert className="size-[16px]" />
          {error}
        </div>
      )}

      <button
        type="button"
        onClick={handleOpenReview}
        disabled={isPending || categories.length === 0}
        className="w-full py-3.5 mt-2 rounded-xl bg-primary text-primary-foreground text-[14px] font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-transform disabled:opacity-50"
      >
        Register now
      </button>

      <Dialog open={reviewOpen} onOpenChange={(open) => !isPending && setReviewOpen(open)}>
        <DialogContent className="sm:max-w-md max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Review registration</DialogTitle>
            <DialogDescription>
              {eventName ? `Confirm your details for ${eventName}.` : 'Confirm your category and t-shirt size before registering.'}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4 py-1">
            <div className="rounded-xl border border-border/60 bg-card p-3.5 grid gap-2 text-[13px]">
              <div className="flex justify-between gap-3">
                <span className="text-muted-foreground">Category</span>
                <span className="text-foreground font-medium text-right">{selectedCategory?.name}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-muted-foreground">Fee</span>
                <span className={`font-medium text-right ${isFreeCategory ? 'text-success' : 'text-foreground'}`}>
                  {formatCategoryPrice(selectedCategory?.price ?? null)}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-muted-foreground">Runner</span>
                <span className="text-foreground font-medium text-right truncate">{runner.name || 'Not set'}</span>
              </div>
              {runner.emergencyContactName && (
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">Emergency contact</span>
                  <span className="text-foreground font-medium text-right truncate">
                    {runner.emergencyContactName}
                  </span>
                </div>
              )}
            </div>

            {!isVirtual && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="review_t_shirt_size" className="text-[12px] font-medium text-muted-foreground">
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
                  <SelectTrigger id="review_t_shirt_size" className="w-full min-h-[44px] rounded-xl bg-muted text-[14px]">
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
              <p className="text-[12px] text-success">
                No payment required — your registration{isVirtual ? '' : ' and BIB'} will be confirmed immediately.
              </p>
            )}

            {error && (
              <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 dark:border-destructive/20 text-destructive text-[12px] flex items-center gap-2">
                <CircleAlert className="size-[16px] shrink-0" />
                {error}
              </div>
            )}
          </div>

          <DialogFooter>
            <button
              type="button"
              onClick={() => setReviewOpen(false)}
              disabled={isPending}
              className="min-h-[44px] px-4 rounded-xl bg-accent text-foreground text-[14px] font-medium disabled:opacity-50"
            >
              Back
            </button>
            <button
              type="button"
              onClick={handleConfirmRegister}
              disabled={isPending}
              className="min-h-[44px] px-5 rounded-xl bg-primary text-primary-foreground text-[14px] font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-transform disabled:opacity-50"
            >
              {isPending ? (
                <>
                  <LoaderCircle className="size-[16px] animate-spin" />
                  Processing...
                </>
              ) : isFreeCategory ? (
                'Confirm free registration'
              ) : (
                'Confirm registration'
              )}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
