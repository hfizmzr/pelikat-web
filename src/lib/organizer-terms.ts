export const ORGANIZER_TERMS_VERSION = '2026-12-08-v1'

export const ORGANIZER_TERMS_CLAUSES = [
  {
    title: 'Centralized Payment Collection',
    body: 'Pelikat collects all event registration, merchandise, and applicable in-app photo payments centrally through Pelikat’s HitPay merchant account on your behalf.',
  },
  {
    title: 'Variable Platform Commission',
    body: 'No upfront subscription is charged. Instead, a variable platform commission percentage (configured per event, race category, merchandise item, or organizer-owned photo) is deducted from your listed price on each completed transaction.',
  },
  {
    title: 'Post-Close Bank Payouts',
    body: 'Net organizer payouts (listed price minus platform commission) are aggregated and disbursed ("blasted") by Pelikat Admin to your registered bank account after event registration closes or merchandise order deadlines pass.',
  },
  {
    title: 'Organizer-Handled Merch Delivery',
    body: 'Organizers are solely responsible for merchandise fulfillment, packaging, shipping, and delivery tracking for all merchandise orders.',
  },
] as const

export const MALAYSIAN_BANKS = [
  'Maybank',
  'CIMB Bank',
  'Public Bank',
  'RHB Bank',
  'Hong Leong Bank',
  'AmBank',
  'Bank Islam',
  'Bank Simpanan Nasional (BSN)',
  'OCBC Bank',
  'UOB Malaysia',
  'HSBC Bank Malaysia',
  'Standard Chartered',
  'Affin Bank',
  'Alliance Bank',
  'Bank Muamalat',
  'Agrobank',
  'GXBank',
  'Boost Bank',
  'AEON Bank',
  'Other',
] as const
