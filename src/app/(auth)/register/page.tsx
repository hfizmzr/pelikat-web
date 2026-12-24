'use client'

import { CircleAlert, LoaderCircle } from 'lucide-react'
import { Notice } from '@/components/app/notice'
import { BrandLink } from '@/components/brand-mark'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { redirectAfterLogin } from '@/lib/auth/redirectAfterLogin'
import Link from 'next/link'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/password-input'

export default function RegisterPage() {
  const supabase = createClient()
  const router = useRouter()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setIsLoading(true)

    if (!email.trim()) {
      setError('Email is required')
      setIsLoading(false)
      return
    }

    if (!password) {
      setError('Password is required')
      setIsLoading(false)
      return
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters')
      setIsLoading(false)
      return
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match')
      setIsLoading(false)
      return
    }

    const { data, error: signUpError } = await supabase.auth.signUp({
      email: email.trim(),
      password,
    })

    if (signUpError) {
      setError(signUpError.message || 'Failed to create account')
      setIsLoading(false)
      return
    }

    if (!data?.user) {
      setError('Failed to create account. Please try again.')
      setIsLoading(false)
      return
    }

    // Auto-login after successful signup
    await redirectAfterLogin(data.user, router, supabase)
  }

  return (
    <>
      <div className="rounded-3xl bg-card p-6 text-card-foreground sm:p-8">
        <div className="w-full flex flex-col gap-6">
          {/* Logo */}
          <div className="text-center">
            <BrandLink className="mb-6" />
            <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-balance">Create your account</h1>
            <p className="mt-1 text-[15px] text-pretty text-muted-foreground">
              Join Pelikat as a runner or organizer
            </p>
          </div>

          {/* Error banner */}
          {error && (
            <Notice tone="error" icon={CircleAlert} role="alert">
              {error}
            </Notice>
          )}

          {/* Registration form */}
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="register-email">Email</Label>
              <Input
                id="register-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
                disabled={isLoading}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="register-password">Password</Label>
              <PasswordInput
                id="register-password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                required
                disabled={isLoading}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="register-confirm-password">Confirm password</Label>
              <PasswordInput
                id="register-confirm-password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your password"
                required
                disabled={isLoading}
              />
            </div>
            <Button type="submit" size="lg" disabled={isLoading}>
              {isLoading && <LoaderCircle aria-hidden="true" className="animate-spin" />}
              Create account
            </Button>
          </form>

          {/* Login link */}
          <p className="text-sm text-center text-muted-foreground">
            Already have an account?{' '}
            <Link href="/login" className="font-medium text-primary underline-offset-4 hover:underline">
              Log in
            </Link>
          </p>

          <p className="text-center text-[13px] text-pretty text-muted-foreground">
            {/* Plain text until real Terms / Privacy pages exist (no dead links). */}
            By creating an account, you agree to our Terms and{' '}
            <span className="whitespace-nowrap">Privacy policy</span>.
          </p>
        </div>
      </div>
    </>
  )
}
