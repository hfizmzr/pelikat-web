"use client"

import { usePathname } from "next/navigation"
import { useTheme } from "next-themes"
import { useMounted } from "@/components/theme-toggle"

/** The page background in each theme (globals.css --background). */
export const BAR_COLORS = { light: "#e9efed", dark: "#0f1514" }
/** The landing page is white in the light theme (landing.module.css --page). */
const LANDING_COLORS = { ...BAR_COLORS, light: "#ffffff" }

/**
 * Browser bar colour that follows the theme picked in the app, not only the
 * device. Next's viewport export can't do this because the choice lives in the
 * browser. Public event pages export their own themeColor; the browser uses the
 * first tag it finds, so this one stays out of the way.
 */
export function ThemeColor() {
  const pathname = usePathname()
  const mounted = useMounted()
  const { theme } = useTheme()
  if (pathname.startsWith("/events/")) return null
  const colors = pathname === "/" ? LANDING_COLORS : BAR_COLORS

  // Before mount, render what the server did (the device's colour), or React
  // keeps the server's tags after a reload.
  if (mounted && (theme === "light" || theme === "dark")) return <meta name="theme-color" content={colors[theme]} />
  return (
    <>
      <meta name="theme-color" media="(prefers-color-scheme: light)" content={colors.light} />
      <meta name="theme-color" media="(prefers-color-scheme: dark)" content={colors.dark} />
    </>
  )
}
