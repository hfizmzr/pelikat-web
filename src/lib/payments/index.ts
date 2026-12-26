// ── Payment provider gate (HitPay only) ─────────────────────────
// All paid checkouts create their payment request server-side via the
// Django /payments/* funnel and confirm exclusively via signed HitPay
// webhooks (plus status-poll / reconcile fallback).
//
// Legacy mock payments have been removed. Passing 'mock' or any other
// unsupported value throws loudly instead of silently faking a charge.

export type PaymentProvider = 'hitpay'

function parsePaymentProvider(
  raw: string | undefined,
  envVar: string
): PaymentProvider {
  const provider = raw?.trim() || 'hitpay'

  if (provider !== 'hitpay') {
    throw new Error(
      `Payment provider "${provider}" (via ${envVar}) is not supported. ` +
        `Pelikat uses "hitpay" only.`
    )
  }
  return provider
}

/** Client gate — reads only the build-time literal NEXT_PUBLIC_PAYMENT_PROVIDER. */
export function getPaymentProvider(): PaymentProvider {
  return parsePaymentProvider(
    process.env.NEXT_PUBLIC_PAYMENT_PROVIDER,
    'NEXT_PUBLIC_PAYMENT_PROVIDER'
  )
}

/**
 * Server gate for 'use server' actions and route handlers — reads the
 * server-runtime PAYMENT_PROVIDER env var explicitly.
 */
export function getServerPaymentProvider(): PaymentProvider {
  return parsePaymentProvider(process.env.PAYMENT_PROVIDER, 'PAYMENT_PROVIDER')
}
