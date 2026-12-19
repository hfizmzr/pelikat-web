// Covers: DB contract test coverage & rollback guards for migrations 096–101

import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const here = dirname(fileURLToPath(import.meta.url))
const testsDir = join(here, '..', '..', 'supabase', 'tests')
const migrationsDir = join(here, '..', '..', 'supabase', 'migrations')

interface ContractSpec {
  prefix: string
  migrationFile: string
  requiredTokens: string[]
}

const CONTRACTS: ContractSpec[] = [
  {
    prefix: '096_',
    migrationFile: '096_remove_subscription_add_org_tc_bank.sql',
    requiredTokens: [
      'terms_accepted_at',
      'terms_version',
      'bank_account_no_encrypted',
      'guard_organizer_privileged_columns',
      'repc_check_in_registration',
      'merch_collect_for_runner',
      'deactivate-expired-organizers',
      'Organizer account is not active',
      'sub_expires_at',
      'set local role',
    ],
  },
  {
    prefix: '097_',
    migrationFile: '097_commission_engine_and_payouts.sql',
    requiredTokens: [
      'default_registration_fee_pct',
      'default_merch_fee_pct',
      'default_photo_fee_pct',
      'guard_commission_rate_write',
      'guard_payment_snapshot_immutable',
      'confirm_payment',
      'generate_ready_payouts',
      'disburse_payout_batch',
      'payout_batches',
      'payout_items',
      'payout_batch_disbursed',
      'set local role',
    ],
  },
  {
    prefix: '098_',
    migrationFile: '098_unified_merch_marketplace.sql',
    requiredTokens: [
      'merch_marketplace_sellers',
      'merch_checkout',
      'merch_cancel_checkout',
      'merch_confirm_checkout',
      'merch_ship_order',
      'merch_update_order_status',
      'merch_release_expired_orders',
      'confirm_payment',
      'generate_ready_payouts',
      'set local role',
    ],
  },
  {
    prefix: '099_',
    migrationFile: '099_repc_scanner_links_representative_proof.sql',
    requiredTokens: [
      'repc_create_scanner_token',
      'repc_revoke_scanner_token',
      'repc_scanner_session',
      'repc_preview_check_in',
      'repc_scanner_check_in',
      'repc_check_in_with_merch',
      'proxy_qr_proof',
      'set local role',
    ],
  },
  {
    prefix: '100_',
    migrationFile: '100_watermarked_photos_bundles_ownership.sql',
    requiredTokens: [
      'enqueue_photo_batch',
      'photo_set_watermark',
      'runner_event_gallery',
      'photo_save_pricing',
      'photo_create_purchase',
      'photo_redeem_credits',
      'photo_hd_download_path',
      'confirm_payment',
      'generate_ready_payouts',
      'set local role',
    ],
  },
  {
    prefix: '101_',
    migrationFile: '101_organizer_application_requires_terms.sql',
    requiredTokens: [
      'terms_accepted_at',
      'terms_version',
      'is_active',
      'set local role anon',
      'set local role authenticated',
      'set local role service_role',
    ],
  },
]

describe('Reliability: DB Contract Test Coverage (migrations 096–101)', () => {
  const testFiles = readdirSync(testsDir).filter((f) => f.endsWith('.sql'))
  const migrationFiles = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'))

  for (const spec of CONTRACTS) {
    describe(`Migration ${spec.prefix.slice(0, 3)}`, () => {
      it(`source migration ${spec.migrationFile} exists`, () => {
        expect(migrationFiles).toContain(spec.migrationFile)
      })

      it(`has a matching transactional rollback SQL contract test (${spec.prefix}*.sql)`, () => {
        const matches = testFiles.filter((f) => f.startsWith(spec.prefix))
        expect(matches.length).toBeGreaterThanOrEqual(1)

        const sql = readFileSync(join(testsDir, matches[0]), 'utf-8')
        expect(sql).toMatch(/\bdo\s+\$(?:test)?\$/i)
        expect(sql).toMatch(/\braise\s+exception\b/i)
        expect(sql).toMatch(/rolled back/i)
      })

      it('exercises key RPCs, triggers, and RLS role impersonation', () => {
        const matches = testFiles.filter((f) => f.startsWith(spec.prefix))
        expect(matches.length).toBeGreaterThanOrEqual(1)

        const sql = readFileSync(join(testsDir, matches[0]), 'utf-8')
        for (const token of spec.requiredTokens) {
          expect(sql, `${matches[0]} should reference ${token}`).toContain(token)
        }
      })
    })
  }

  describe('Core UC/FR/NFR SQL contract test', () => {
    const coreFile = 'core_uc_fr_nfr_contracts.sql'
    const coreRequiredTokens = [
      'organizers',
      'register_for_event',
      'allocate_bib',
      'runner_profiles',
      'anonymize_runner_profile',
      'redact_sensitive',
      'log_run',
      'results_published',
      'leaderboard_virtual',
      'audit_log',
      'set local role',
    ]

    it('exists and rolls back via RAISE EXCEPTION', () => {
      expect(testFiles).toContain(coreFile)

      const sql = readFileSync(join(testsDir, coreFile), 'utf-8')
      expect(sql).toMatch(/\bdo\s+\$(?:test)?\$/i)
      expect(sql).toMatch(/\braise\s+exception\b/i)
      expect(sql).toMatch(/rolled back/i)
    })

    it('covers core UC/FR/NFR SQL invariants', () => {
      const sql = readFileSync(join(testsDir, coreFile), 'utf-8')
      for (const token of coreRequiredTokens) {
        expect(sql, `${coreFile} should reference ${token}`).toContain(token)
      }
      expect(sql).toContain('bank_account_no_encrypted')
    })

    it('migration 102 redacts bank_account_no_encrypted and gates leaderboard_virtual', () => {
      const mig102 = '102_security_redaction_and_leaderboard_gate.sql'
      expect(migrationFiles).toContain(mig102)
      const sql = readFileSync(join(migrationsDir, mig102), 'utf-8')
      expect(sql).toContain('audit.redact_sensitive')
      expect(sql).toContain('bank_account_no_encrypted')
      expect(sql).toContain('leaderboard_virtual')
      expect(sql).toContain('e.results_published = true')
      expect(sql).toContain('public.get_my_organizer_id()')
    })
  })
})
