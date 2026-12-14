export type Organizer = {
  id: string
  name: string
  slug: string
  contact_email: string | null
  is_active: boolean
  created_at: string
  approved_at: string | null
  rejected_at: string | null
  terms_accepted_at?: string | null
  terms_version?: string | null
  bank_name?: string | null
  bank_account_holder?: string | null
}
