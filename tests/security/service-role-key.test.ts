// Covers: FR-05 (service-role key absent from client bundle)

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'

describe('Security: Service Role Key Exposure', () => {
  const srcDir = join(process.cwd(), 'src')

  function getAllTsFiles(dir: string): string[] {
    const files: string[] = []
    const entries = readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) {
        files.push(...getAllTsFiles(fullPath))
      } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
        files.push(fullPath)
      }
    }
    return files
  }

  it('browser client (client.ts) never imports service-role key', () => {
    const clientPath = join(srcDir, 'lib', 'supabase', 'client.ts')
    const content = readFileSync(clientPath, 'utf-8')
    
    expect(content).not.toContain('SUPABASE_SERVICE_ROLE_KEY')
    expect(content).not.toContain('service-role')
    expect(content).not.toContain('supabaseAdmin')
    expect(content).toContain('NEXT_PUBLIC_SUPABASE_ANON_KEY')
  })

  it('server client (server.ts) never imports service-role key', () => {
    const serverPath = join(srcDir, 'lib', 'supabase', 'server.ts')
    const content = readFileSync(serverPath, 'utf-8')
    
    expect(content).not.toContain('SUPABASE_SERVICE_ROLE_KEY')
    expect(content).not.toContain('service-role')
    expect(content).toContain('NEXT_PUBLIC_SUPABASE_ANON_KEY')
  })

  it('service-role module is isolated and only used in API routes', () => {
    const serviceRolePath = join(srcDir, 'lib', 'supabase', 'service-role.ts')
    const content = readFileSync(serviceRolePath, 'utf-8')
    
    expect(content).toContain('SUPABASE_SERVICE_ROLE_KEY')
    expect(content).toContain('server-side admin API routes')
    
    // Check that no other file imports from service-role.ts
    const allFiles = getAllTsFiles(srcDir)
    const importingFiles = allFiles.filter((file) => {
      if (file === serviceRolePath) return false
      const fileContent = readFileSync(file, 'utf-8')
      return (
        fileContent.includes("from '@/lib/supabase/service-role'") ||
        fileContent.includes('from "@/lib/supabase/service-role"') ||
        fileContent.includes("import { supabaseAdmin }") ||
        fileContent.includes("from './service-role'")
      )
    })
    
    // Only server-side files should import it: API routes, server actions, and
    // (P3 Task 4) the server-only lib/supabase helper module — runner pages
    // reach the service-role client ONLY through src/lib/supabase/safe-name
    // (post-visibility organizer-name fetch), never directly.
    const serverDirs = [join('src', 'app', 'api'), join('src', 'lib', 'actions'), join('src', 'lib', 'supabase')]
    // Track 4: the REPC actor helper runs scanner-link calls with the service
    // role (no session exists); it is pinned to the server by 'server-only'.
    const serverOnlyFiles = [join('src', 'lib', 'repc-server.ts')]
    for (const file of serverOnlyFiles) {
      expect(readFileSync(join(process.cwd(), file), 'utf-8')).toMatch(/^import 'server-only'/m)
    }
    const nonApiImports = importingFiles.filter(
      (f) => !serverDirs.some((dir) => f.includes(dir)) && !serverOnlyFiles.some((file) => f.endsWith(file))
    )
    
    expect(nonApiImports).toHaveLength(0)
  })

  it('no NEXT_PUBLIC_ env var contains service role key', () => {
    const envExamplePath = join(process.cwd(), '.env.example')
    const envExample = readFileSync(envExamplePath, 'utf-8')
    
    // NEXT_PUBLIC_ vars should never include service role key
    const publicVars = envExample
      .split('\n')
      .filter((line) => line.startsWith('NEXT_PUBLIC_'))
    
    for (const variable of publicVars) {
      expect(variable.toLowerCase()).not.toContain('service_role')
      expect(variable.toLowerCase()).not.toContain('service-role')
    }
  })

  it('django.ts internal API key uses env var with no hardcoded fallback', () => {
    const djangoPath = join(srcDir, 'lib', 'django.ts')
    const content = readFileSync(djangoPath, 'utf-8')

    // No insecure fallback — the module must fail fast when env vars are missing.
    expect(content).not.toContain('dummy-internal-api-key-12345')
    expect(content).toContain("throw new Error('INTERNAL_API_KEY / DJANGO_URL not configured')")
    expect(content).toContain("process.env[name]")
  })
})
