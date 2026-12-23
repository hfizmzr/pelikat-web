"use client"

import { usePathname } from "next/navigation"
import { useTheme } from "next-themes"
import { useMounted } from "@/components/theme-toggle"

/** The page background in each theme (globals.css --background). */
export const BAR_COLORS = { light: "#e9efed", dark: "#0f1514" }

/**
 * Browser bar colour that follows the theme picked in the app, not only the
 * device. Next's viewport export can't do this because the choice lives in the
 * browser. The landing page and public event pages export their own themeColor;
 * the browser uses the first tag it finds, so this one stays out of the way.
 */
export function ThemeColor() {
  const pathname = usePathname()
  const mounted = useMounted()
  const { theme } = useTheme()
  if (pathname === "/" || pathname.startsWith("/events/")) return null

  // Before mount, render what the server did (the device's colour), or React
  // keeps the server's tags after a reload.
  if (mounted && (theme === "light" || theme === "dark")) return <meta name="theme-color" content={BAR_COLORS[theme]} />
  return (
    <>
      <meta name="theme-color" media="(prefers-color-scheme: light)" content={BAR_COLORS.light} />
      <meta name="theme-color" media="(prefers-color-scheme: dark)" content={BAR_COLORS.dark} />
    </>
  )
}
