// Covers: NFR04 (HTTPS/security headers) — CSP

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

describe('Security: CSP Headers', () => {
  it('next.config.ts sets Cache-Control to no-store (prevents caching of sensitive data)', () => {
    const configPath = join(process.cwd(), 'next.config.ts')
    const content = readFileSync(configPath, 'utf-8')
    
    expect(content).toContain('Cache-Control')
    expect(content).toContain('no-store')
    expect(content).toContain('max-age=0')
  })

  it('next.config.ts restricts images to Supabase Storage only', () => {
    const configPath = join(process.cwd(), 'next.config.ts')
    const content = readFileSync(configPath, 'utf-8')
    
    expect(content).toContain('images')
    expect(content).toContain('remotePatterns')
    expect(content).toContain('supabaseHostname')
    expect(content).toContain('https')
  })

  it('no wildcard allowed origins in production', () => {
    const configPath = join(process.cwd(), 'next.config.ts')
    const content = readFileSync(configPath, 'utf-8')
    
    // Should not have '*' in allowed origins
    expect(content).not.toContain("'*'")
    expect(content).not.toContain('"*"')
    
    // Should explicitly list allowed origins
    expect(content).toContain('localhost')
    expect(content).toContain('127.0.0.1')
  })

  it('proxy.ts uses database is_active as source of truth (no JWT or sub_expires_at)', () => {
    const proxyPath = join(process.cwd(), 'src', 'proxy.ts')
    const content = readFileSync(proxyPath, 'utf-8')

    // The proxy should verify against database, not just JWT
    expect(content).toContain('organizers')
    expect(content).toContain('is_active')
    expect(content).toContain('/organizer/account-inactive')
    expect(content).not.toContain('sub_expires_at')
  })

  it('next.config.ts disables poweredByHeader (NFR04)', () => {
    const configPath = join(process.cwd(), 'next.config.ts')
    const content = readFileSync(configPath, 'utf-8')

    expect(content).toMatch(/poweredByHeader\s*:\s*false/)
  })

  it('next.config.ts sets global NFR04 security headers on /:path*', () => {
    const configPath = join(process.cwd(), 'next.config.ts')
    const content = readFileSync(configPath, 'utf-8')

    const globalBlockMatch = content.match(/source:\s*["']\/:path\*["'][\s\S]*?\],/)
    expect(globalBlockMatch).not.toBeNull()
    const globalBlock = globalBlockMatch![0]

    expect(globalBlock).toMatch(/key:\s*["']X-Content-Type-Options["'],\s*value:\s*["']nosniff["']/)
    expect(globalBlock).toMatch(/key:\s*["']X-Frame-Options["'],\s*value:\s*["']DENY["']/)
    expect(globalBlock).toMatch(/key:\s*["']Referrer-Policy["'],\s*value:\s*["']same-origin["']/)
  })

  it('next.config.ts sets Track 4 hardening headers on /repc/scan/:path*', () => {
    const configPath = join(process.cwd(), 'next.config.ts')
    const content = readFileSync(configPath, 'utf-8')

    const repcBlockMatch = content.match(/source:\s*["']\/repc\/scan\/:path\*["'][\s\S]*?\],/)
    expect(repcBlockMatch).not.toBeNull()
    const repcBlock = repcBlockMatch![0]

    expect(repcBlock).toMatch(/key:\s*["']Referrer-Policy["'],\s*value:\s*["']no-referrer["']/)
    expect(repcBlock).toMatch(/key:\s*["']X-Robots-Tag["'],\s*value:\s*["']noindex, nofollow["']/)
  })
})
