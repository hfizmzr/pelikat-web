'use client'

import type { User } from '@supabase/supabase-js'
import { useRouter } from 'next/navigation'
import { getUserRole } from '@/lib/auth/requireRole'

export async function redirectAfterLogin(
  user: User,
  router: ReturnType<typeof useRouter>,
  _supabase?: unknown
) {
  void _supabase
  const role = getUserRole(user)

  if (role === 'admin') {
    router.push('/admin')
  } else if (role === 'organizer') {
    router.push('/organizer')
  } else if (role === 'expired') {
    router.push('/organizer/account-inactive')
  } else {
    router.push('/runner')
  }
}
