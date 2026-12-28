'use client'

import { useEffect, useRef, useState } from 'react'
import { Info } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

export interface CsvFormatColumn {
  name: string
  required?: boolean
  description: string
  aliases?: string[]
}

export function CsvFormatInfo({
  title = 'CSV format guide',
  acceptedFormats,
  columns,
  notes,
  example,
  triggerLabel = 'CSV format information',
}: {
  title?: string
  acceptedFormats: string
  columns: CsvFormatColumn[]
  notes?: string[]
  example: string
  triggerLabel?: string
}) {
  const [hovered, setHovered] = useState(false)
  const [pinned, setPinned] = useState(false)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const open = hovered || pinned

  const clearCloseTimer = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const handleOpenHover = () => {
    clearCloseTimer()
    setHovered(true)
  }

  const handleCloseHover = () => {
    clearCloseTimer()
    closeTimerRef.current = setTimeout(() => {
      setHovered(false)
    }, 150)
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      clearCloseTimer()
      setPinned(false)
      setHovered(false)
    }
  }

  useEffect(() => {
    return () => {
      clearCloseTimer()
    }
  }, [])

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={triggerLabel}
          onMouseEnter={handleOpenHover}
          onMouseLeave={handleCloseHover}
          onClick={(e) => {
            e.preventDefault()
            clearCloseTimer()
            setPinned((prev) => !prev)
          }}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Info aria-hidden="true" className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        // Reachable with Tab, so the keyboard can scroll it.
        tabIndex={0}
        aria-label={title}
        align="start"
        collisionPadding={12}
        onMouseEnter={handleOpenHover}
        onMouseLeave={handleCloseHover}
        onOpenAutoFocus={(e) => e.preventDefault()}
        // An open dialog blocks scrolling outside itself, and this guide is
        // drawn outside it, so keep its scroll events away from the dialog.
        onWheel={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        className="max-h-(--radix-popover-content-available-height) overflow-y-auto overscroll-contain w-80 space-y-3 p-4 text-xs focus-visible:ring-2 focus-visible:ring-ring sm:w-96"
      >
        <div className="space-y-0.5">
          <p className="text-sm font-semibold text-foreground">{title}</p>
          <p className="text-muted-foreground">{acceptedFormats}</p>
        </div>

        <ul className="space-y-2">
          {columns.map((col) => (
            <li key={col.name} className="leading-snug">
              <div className="flex flex-wrap items-center gap-1.5">
                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                  {col.name}
                </code>
                <span className={col.required ? 'font-medium text-destructive' : 'text-muted-foreground'}>
                  {col.required ? 'Required' : 'Optional'}
                </span>
              </div>
              <p className="mt-0.5 text-muted-foreground">{col.description}</p>
              {col.aliases && col.aliases.length > 0 && (
                <p className="mt-0.5 text-[11px] text-muted-foreground/80">
                  Aliases: {col.aliases.join(', ')}
                </p>
              )}
            </li>
          ))}
        </ul>

        {notes && notes.length > 0 && (
          <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}

        <div className="space-y-1">
          <p className="font-medium text-foreground">Example</p>
          <pre className="overflow-x-auto rounded-lg bg-muted p-2.5 font-mono text-[11px] leading-relaxed text-foreground">
            {example}
          </pre>
        </div>
      </PopoverContent>
    </Popover>
  )
}
