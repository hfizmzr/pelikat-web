// Guard: native <select> elements are banned in app code — use shadcn Select
// (src/components/ui/select.tsx). Radix gives consistent keyboard/portal
// behavior and styling; hand-rolled native selects with ChevronDown overlays
// drift visually and are inaccessible.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(process.cwd(), 'src')
const EXCLUDE = [/^src\/components\/ui\/select\.tsx$/, /\.test\.tsx?$/]

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      yield* walk(full)
    } else if (/\.(ts|tsx)$/.test(entry)) {
      yield relative(process.cwd(), full).replaceAll('\\', '/')
    }
  }
}

describe('no native <select> in app code', () => {
  it('src/app and src/components contain no literal <select', () => {
    const offenders: string[] = []
    for (const file of [...walk(ROOT)].sort()) {
      if (EXCLUDE.some((re) => re.test(file))) continue
      if (!/^(src\/app|src\/components)\//.test(file)) continue
      if (readFileSync(file, 'utf8').includes('<select')) offenders.push(file)
    }
    expect(offenders).toEqual([])
  })
})
