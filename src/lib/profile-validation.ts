/**
 * Shared validation for runner profile saves and IC/document submissions.
 * Mirrors migration 072 (runner_profiles_active_full_name_check) on the
 * client- and server-action side; the DB CHECK remains the final authority.
 */

const MIN_FULL_NAME_LENGTH = 2
const MIN_EMERGENCY_CONTACT_NAME_LENGTH = 2
const MIN_EMERGENCY_CONTACT_PHONE_DIGITS = 7

export function isValidFullName(name: string | null | undefined): boolean {
  return (name ?? "").trim().length >= MIN_FULL_NAME_LENGTH
}

export function isValidEmergencyContactName(name: string | null | undefined): boolean {
  return (name ?? "").trim().length >= MIN_EMERGENCY_CONTACT_NAME_LENGTH
}

export function isValidEmergencyContactPhone(phone: string | null | undefined): boolean {
  return (phone ?? "").trim().replace(/\D/g, "").length >= MIN_EMERGENCY_CONTACT_PHONE_DIGITS
}

export const PROFILE_INCOMPLETE_MESSAGE =
  "Complete your profile first: enter your full name, date of birth and gender, and tick the PDPA consent box."

export type ProfileSaveErrors = {
  full_name?: string
  pdpa?: string
  emergency_contact_name?: string
  emergency_contact_phone?: string
}

/** Inline errors for the Save action. Only attaches keys when an error exists. */
export function profileSaveErrors(
  fullName: string,
  pdpaAgreed: boolean | null | undefined,
  emergencyContact?: {
    emergency_contact_name?: string | null
    emergency_contact_phone?: string | null
  }
): ProfileSaveErrors {
  const errors: ProfileSaveErrors = {}
  if (!isValidFullName(fullName)) {
    errors.full_name = `Enter your full name (at least ${MIN_FULL_NAME_LENGTH} characters).`
  }
  if (!isPdpaAgreed(pdpaAgreed)) {
    errors.pdpa = "You must agree to the PDPA consent before saving your profile."
  }
  if (emergencyContact !== undefined) {
    if (!isValidEmergencyContactName(emergencyContact.emergency_contact_name)) {
      errors.emergency_contact_name = `Enter an emergency contact name (at least ${MIN_EMERGENCY_CONTACT_NAME_LENGTH} characters).`
    }
    if (!isValidEmergencyContactPhone(emergencyContact.emergency_contact_phone)) {
      errors.emergency_contact_phone = "Enter a valid emergency contact phone number."
    }
  }
  return errors
}

function isPdpaAgreed(v: boolean | null | undefined): boolean {
  return v === true
}

/**
 * Reason the IC/document path is blocked for a profile, or null when the
 * profile is complete enough to accept an IC/upload.
 */
export function profileIcBlockReason(profile: {
  full_name?: string | null
  dob?: string | null
  gender?: string | null
  pdpa_agreed?: boolean | null
}): string | null {
  if (!isValidFullName(profile.full_name)) return PROFILE_INCOMPLETE_MESSAGE
  if (!profile.dob) return PROFILE_INCOMPLETE_MESSAGE
  if (!profile.gender) return PROFILE_INCOMPLETE_MESSAGE
  if (!isPdpaAgreed(profile.pdpa_agreed)) return PROFILE_INCOMPLETE_MESSAGE
  return null
}

/**
 * Fields the runner-route gate (src/proxy.ts) still needs, as human labels.
 * Empty array = profile complete, runner routes unlocked. Keep in sync with
 * the proxy: it is the authority, this only explains it to the runner.
 */
export function profileGateMissing(profile: {
  full_name?: string | null
  dob?: string | null
  gender?: string | null
  phone?: string | null
  emergency_contact_name?: string | null
  emergency_contact_phone?: string | null
  pdpa_agreed?: boolean | null
  ic_encrypted?: string | null
  ic_document_path?: string | null
} | null): string[] {
  const missing: string[] = []
  if (!profile?.full_name) missing.push("full name")
  if (!profile?.dob) missing.push("date of birth")
  if (!profile?.gender) missing.push("gender")
  if (!profile?.phone) missing.push("phone number")
  if (!isValidEmergencyContactName(profile?.emergency_contact_name)) missing.push("emergency contact name")
  if (!isValidEmergencyContactPhone(profile?.emergency_contact_phone)) missing.push("emergency contact phone")
  if (!isPdpaAgreed(profile?.pdpa_agreed)) missing.push("PDPA consent")
  if (!profile?.ic_encrypted && !profile?.ic_document_path) {
    missing.push("IC/passport (upload or enter manually)")
  }
  return missing
}
