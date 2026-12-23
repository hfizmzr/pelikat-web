// Covers: FR-13 (UC04 platform theme defaults)

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BAR_COLORS } from '@/components/theme-color'
import { PLATFORM_BG_HEX, contrastRatio } from '@/lib/theme/color'
import { deriveTheme } from '@/lib/theme/resolve'

const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8')

function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`)
  const body = css.slice(start, css.indexOf('\n}', start))
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]))
}

const modes = { light: tokens(':root, .light'), dark: tokens('\n.dark') }

describe('platform colours', () => {
  it('resolve.ts and color.ts hold the same values as globals.css', () => {
    const theme = deriveTheme({}, null, null)
    for (const role of ['primary', 'secondary', 'accent'] as const) {
      expect(theme[role]).toEqual({
        light: modes.light[role],
        dark: modes.dark[role],
        fgLight: modes.light[`${role}-foreground`],
        fgDark: modes.dark[`${role}-foreground`],
      })
    }
    expect(theme.ring.light).toBe(modes.light.ring)
    expect(theme.ring.dark).toBe(modes.dark.ring)
    expect(PLATFORM_BG_HEX).toBe(modes.light.background)
  })

  it('the browser bar uses the page background', () => {
    expect(BAR_COLORS).toEqual({ light: modes.light.background, dark: modes.dark.background })
  })

  it.each(['light', 'dark'] as const)('%s text and outlines are readable', (mode) => {
    const t = modes[mode]
    const low: string[] = []
    const check = (fg: string, bg: string, min: number) => {
      const ratio = contrastRatio(t[fg], t[bg])
      if (ratio < min) low.push(`${fg} on ${bg}: ${ratio.toFixed(2)}`)
    }
    for (const bg of ['background', 'card', 'popover', 'muted']) {
      for (const fg of ['foreground', 'muted-foreground', 'primary', 'destructive', 'success', 'warning']) check(fg, bg, 4.5)
    }
    for (const fill of ['primary', 'secondary', 'accent', 'destructive', 'hero', 'attention']) check(`${fill}-foreground`, fill, 4.5)
    for (const bg of ['background', 'card']) check('input', bg, 3)
    expect(low).toEqual([])
  })
})
