'use client'

import { useRef, useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { StatusTag } from '@/components/ui/status-tag'
import { cn } from '@/lib/utils'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Settings, Trash2, Globe, EyeOff, XCircle, Loader2, Clock, Save, Trophy } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { fromMalaysiaDateTimeLocal, toMalaysiaDateTimeLocal } from '@/lib/merch'
import { deleteEvent, updateEventStatus, updateEventDates, setResultsPublished } from '@/components/events/actions'

type EventStatus = 'draft' | 'published' | 'closed'

interface EventSettingsPanelProps {
  eventId: string
  currentStatus: EventStatus
  eventName: string
  regOpen: string | null
  regClose: string | null
  resultsPublished: boolean
}

const STATUS_OPTIONS: { value: EventStatus; label: string; icon: React.ReactNode; description: string }[] = [
  {
    value: 'draft',
    label: 'Draft',
    icon: <EyeOff className="size-5" />,
    description: 'Visible only to you. Runners cannot register.',
  },
  {
    value: 'published',
    label: 'Published',
    icon: <Globe className="size-5" />,
    description: 'Publicly visible. Runners can browse and register.',
  },
  {
    value: 'closed',
    label: 'Closed',
    icon: <XCircle className="size-5" />,
    description: 'Registration closed. Past results remain visible.',
  },
]

export function EventSettingsPanel({ eventId, currentStatus, eventName, regOpen, regClose, resultsPublished }: EventSettingsPanelProps) {
  const [isPending, startTransition] = useTransition()
  const [isDeleting, startDeleting] = useTransition()
  const [open, setOpen] = useState(false)
  const [regOpenValue, setRegOpenValue] = useState(regOpen ? toMalaysiaDateTimeLocal(regOpen) : '')
  const [regCloseValue, setRegCloseValue] = useState(regClose ? toMalaysiaDateTimeLocal(regClose) : '')
  const [resultsPublishedValue, setResultsPublishedValue] = useState(resultsPublished)
  const [savingResults, setSavingResults] = useState(false)
  const [resultsError, setResultsError] = useState<string | null>(null)
  const [savingDates, setSavingDates] = useState(false)
  const regOpenRef = useRef<HTMLInputElement>(null)
  const regCloseRef = useRef<HTMLInputElement>(null)
  const [datesError, setDatesError] = useState<string | null>(null)

  const handleStatusChange = (newStatus: EventStatus) => {
    if (newStatus === currentStatus) return
    startTransition(async () => {
      await updateEventStatus(eventId, newStatus)
    })
  }

  const handleDelete = () => {
    startDeleting(async () => {
      await deleteEvent(eventId)
    })
  }

  const handleSaveDates = async () => {
    const reg_open = fromMalaysiaDateTimeLocal(regOpenValue)
    const reg_close = fromMalaysiaDateTimeLocal(regCloseValue)
    // null means "no limit", so a date that can't be read must not be saved.
    // The browser gives a half-filled date an empty value and sets badInput.
    const halfFilled = [regOpenRef, regCloseRef].some((ref) => ref.current?.validity.badInput)
    if (halfFilled || (regOpenValue && !reg_open) || (regCloseValue && !reg_close)) {
      setDatesError('Check the registration dates. Fill in the full date and time, with a 4-digit year.')
      return
    }
    setDatesError(null)
    setSavingDates(true)
    await updateEventDates(eventId, { reg_open, reg_close })
    setSavingDates(false)
  }

  // Publishing emails + pushes every confirmed runner (FR-30), so turning
  // it on asks first; hiding results again is instant.
  const [confirmPublishOpen, setConfirmPublishOpen] = useState(false)

  const handleResultsToggle = (checked: boolean) => {
    if (checked) {
      setConfirmPublishOpen(true)
      return
    }
    applyResultsPublished(false)
  }

  const applyResultsPublished = (checked: boolean) => {
    const previous = resultsPublishedValue
    setResultsPublishedValue(checked)
    setSavingResults(true)
    setResultsError(null)
    startTransition(async () => {
      try {
        await setResultsPublished(eventId, checked)
      } catch {
        setResultsPublishedValue(previous)
        setResultsError('Failed to update results visibility. Please try again.')
      } finally {
        setSavingResults(false)
      }
    })
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="outline">
          <Settings />
          Settings
        </Button>
      </SheetTrigger>

      <SheetContent className="w-full gap-0 sm:max-w-[480px]">
        <SheetHeader className="p-5 pr-14 pb-4 sm:p-6 sm:pr-14 sm:pb-4">
          <SheetTitle className="text-xl font-semibold">Event settings</SheetTitle>
          <SheetDescription>
            Manage settings for <span className="font-medium text-foreground">{eventName}</span>
          </SheetDescription>
        </SheetHeader>

        {/* Only this part scrolls, so the close button always stays in reach. */}
        <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto overscroll-contain px-5 pt-2 pb-5 sm:px-6 sm:pb-6">
          {/* ── Status Section ─────────────────────────────── */}
          <div className="flex flex-col gap-3">
            <h3 className="font-semibold">
              Event status
            </h3>
            <div className="flex flex-col gap-2">
              {STATUS_OPTIONS.map((option) => {
                const isActive = currentStatus === option.value
                return (
                  <button
                    type="button"
                    key={option.value}
                    onClick={() => handleStatusChange(option.value)}
                    disabled={isPending || isActive}
                    className={cn(
                      'flex w-full items-start gap-3 rounded-2xl p-4 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
                      isActive
                        ? 'cursor-default bg-secondary text-secondary-foreground'
                        : 'cursor-pointer bg-muted hover:bg-accent',
                    )}
                  >
                    <div aria-hidden="true" className="mt-0.5">
                      {option.icon}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex min-h-6 items-center gap-2">
                        <span className="font-medium">{option.label}</span>
                        {isActive && (
                          <StatusTag tone="success">Current</StatusTag>
                        )}
                        {isPending && !isActive && (
                          <Loader2 className="size-4 animate-spin text-muted-foreground" />
                        )}
                      </div>
                      <p className={cn('mt-0.5 text-[13px]', !isActive && 'text-muted-foreground')}>{option.description}</p>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* ── Registration Window ──────────────────────── */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Clock aria-hidden="true" className="size-4 text-muted-foreground" />
              <h3 className="font-semibold">
                Registration window
              </h3>
            </div>
            <div className="grid gap-4">
              <div className="grid gap-2">
                <Label htmlFor="reg-open">Opens</Label>
                <Input
                  id="reg-open"
                  ref={regOpenRef}
                  type="datetime-local"
                  value={regOpenValue}
                  onChange={(e) => setRegOpenValue(e.target.value)}
                />
                <p className="text-[13px] text-muted-foreground">
                  If set, runners cannot register before this date
                </p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="reg-close">Closes</Label>
                <Input
                  id="reg-close"
                  ref={regCloseRef}
                  type="datetime-local"
                  value={regCloseValue}
                  onChange={(e) => setRegCloseValue(e.target.value)}
                />
                <p className="text-[13px] text-muted-foreground">
                  If set, runners cannot register after this date
                </p>
              </div>
              {datesError && (
                <p role="alert" className="text-[13px] text-destructive">{datesError}</p>
              )}
              <Button
                className="w-fit"
                variant="secondary"
                onClick={handleSaveDates}
                disabled={savingDates}
              >
                {savingDates ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <Save />
                )}
                Save Dates
              </Button>
            </div>
          </div>
          {/* ── Results Visibility (FR-69) ───────────────────── */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Trophy aria-hidden="true" className="size-4 text-muted-foreground" />
              <h3 className="font-semibold">
                Results visibility
              </h3>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-muted p-4">
              <div className="flex-1 min-w-0">
                <p className="font-medium">Publish results</p>
                <p className="text-[13px] text-muted-foreground mt-0.5">
                  {resultsPublishedValue
                    ? 'Runners can see the leaderboard and their rank.'
                    : 'Runner leaderboard is hidden until you publish. Publishing notifies every confirmed runner.'}
                </p>
              </div>
              {savingResults ? (
                <Loader2 className="size-5 shrink-0 animate-spin text-muted-foreground" />
              ) : (
                <Switch
                  checked={resultsPublishedValue}
                  onCheckedChange={handleResultsToggle}
                  aria-label="Publish results"
                />
              )}
            </div>
            {resultsError && (
              <p role="alert" className="text-[13px] text-destructive">{resultsError}</p>
            )}
            <AlertDialog open={confirmPublishOpen} onOpenChange={setConfirmPublishOpen}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Publish results for &ldquo;{eventName}&rdquo;?</AlertDialogTitle>
                  <AlertDialogDescription>
                    The leaderboard becomes visible to runners, and every confirmed runner gets an
                    email and a push notification that results are out. Runners are only notified the
                    first time you publish.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => applyResultsPublished(true)}>
                    Publish &amp; notify
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>

          <div className="flex flex-col gap-3">
            <h3 className="font-semibold text-destructive">
              Danger zone
            </h3>
            <div className="flex flex-col items-start gap-4 rounded-2xl bg-destructive/10 p-4">
              <div>
                <p className="font-medium">Delete event</p>
                <p className="text-[13px] text-muted-foreground mt-0.5">
                  Permanently delete this event and all related data (categories, registrations, photos).
                  This action cannot be undone.
                </p>
              </div>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="destructive" disabled={isDeleting}>
                    {isDeleting ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <Trash2 />
                    )}
                    Delete Event
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete &ldquo;{eventName}&rdquo;?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This will permanently delete the event along with all race categories,
                      registrations, and photo records. This action <strong>cannot</strong> be undone.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={handleDelete}
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    >
                      Yes, delete event
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
