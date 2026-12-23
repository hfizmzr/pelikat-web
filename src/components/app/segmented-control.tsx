"use client"

import type { LucideIcon } from "lucide-react"
import { useId } from "react"
import { cn } from "@/lib/utils"

export type SegmentedOption<T extends string> = { value: T; label: string; icon?: LucideIcon }

/** Pick one of a few options. Native radios, so arrow keys and form labels work. */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  className,
}: {
  /** Read out by screen readers; not shown. */
  label: string
  options: readonly SegmentedOption<T>[]
  /** undefined = nothing selected yet. */
  value: T | undefined
  onChange: (value: T) => void
  disabled?: boolean
  className?: string
}) {
  const name = useId()
  return (
    <div role="radiogroup" aria-label={label} className={cn("flex gap-1 rounded-full bg-muted p-1", className)}>
      {options.map(({ value: option, label: text, icon: Icon }) => (
        <label
          key={option}
          className="relative flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground has-checked:bg-secondary has-checked:text-secondary-foreground has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed has-disabled:opacity-60 forced-colors:has-checked:outline-2"
        >
          <input
            type="radio"
            name={name}
            value={option}
            checked={value === option}
            disabled={disabled}
            onChange={() => onChange(option)}
            className="sr-only"
          />
          {Icon && <Icon className="size-4 shrink-0" aria-hidden="true" />}
          {text}
        </label>
      ))}
    </div>
  )
}
