"use client"

import { Monitor, Moon, Sun } from "lucide-react"
import { useTheme } from "next-themes"
import { useSyncExternalStore } from "react"
import { SegmentedControl } from "@/components/app/segmented-control"
import { cn } from "@/lib/utils"

// false during SSR and hydration, true afterwards: the theme is unknown
// until next-themes reads it on the client.
export function useMounted() {
  return useSyncExternalStore(() => () => {}, () => true, () => false)
}

/** Icon button for page headers (admin, organizer, organizer mobile, landing). */
export function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, systemTheme, setTheme } = useTheme()
  const mounted = useMounted()
  const next = resolvedTheme === "dark" ? "light" : "dark"
  const label = mounted ? `Switch to ${next} mode` : "Switch colour theme"

  return (
    <button
      type="button"
      // Going back to what the device uses clears the override, so the app
      // keeps following the device afterwards.
      onClick={() => setTheme(next === systemTheme ? "system" : next)}
      className={cn(
        "flex size-10 items-center justify-center rounded-full text-muted-foreground hover:text-foreground hover:bg-accent transition-colors",
        className
      )}
      aria-label={label}
      title={label}
    >
      {/* Both icons are in the markup and CSS shows one, so the right icon is
          there before the script runs. */}
      <Sun className="hidden size-[20px] dark:block" />
      <Moon className="size-[20px] dark:hidden" />
    </button>
  )
}

const OPTIONS = [
  { value: "system", label: "Device", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
] as const

/** Theme setting for settings screens (runner profile). */
export function ThemeSelect() {
  const { theme, setTheme } = useTheme()
  const mounted = useMounted()

  return (
    <SegmentedControl
      label="Theme"
      options={OPTIONS}
      value={mounted ? (theme as (typeof OPTIONS)[number]["value"]) : undefined}
      onChange={setTheme}
    />
  )
}
