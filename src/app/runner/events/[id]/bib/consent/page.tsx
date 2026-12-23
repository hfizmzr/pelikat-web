'use client'

import { Check, CheckCheck, CircleAlert, Clock, Copy, LoaderCircle, Share2, X } from "lucide-react"
import { use, useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { TopBar } from '@/components/app/top-bar'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { StatusTag } from '@/components/ui/status-tag'
import { generateConsentCode } from '@/components/events/actions'

type ConsentCode = {
  id?: string
  code: string
  is_used: boolean
  expires_at: string
  created_at?: string | null
}

function getConsentStatus(consentCode: ConsentCode | null) {
  if (!consentCode) return 'none'
  if (consentCode.is_used) return 'used'
  if (new Date(consentCode.expires_at) <= new Date()) return 'expired'
  return 'active'
}

export default function BibConsentPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = use(params)
  const supabase = useMemo(() => createClient(), [])
  const [registration, setRegistration] = useState<{
    id: string
    bib_number: string
    events: { name: string; event_date: string; location?: string }
    race_categories: { name: string; price: number }
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [consentCode, setConsentCode] = useState<ConsentCode | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    ;(async () => {
      const { data: { user } } = await supabase.auth.getUser()
      const { data: profile } = await supabase
        .from('runner_profiles')
        .select('id, full_name')
        .eq('user_id', user?.id)
        .single()

      const { data: reg } = await supabase
        .from('registrations')
        .select('*, events(*), race_categories(*)')
        .eq('event_id', id)
        .eq('runner_id', profile?.id)
        .single()

      setRegistration(reg)

      if (reg?.id) {
        const { data: latestCode } = await supabase
          .from('repc_consent_codes')
          .select('id, code, is_used, expires_at, created_at')
          .eq('registration_id', reg.id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()

        setConsentCode(latestCode ?? null)
      }

      setLoading(false)
    })()
  }, [id, supabase])

  const handleGenerate = async () => {
    setError(null)
    setGenerating(true)

    try {
      if (!registration) throw new Error('Registration not found')
      const data = await generateConsentCode(registration.id)

      setConsentCode({
        code: data.code,
        expires_at: data.expires_at,
        is_used: false,
      })
      setCopied(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate consent code')
    } finally {
      setGenerating(false)
    }
  }

  const handleCopy = async () => {
    if (consentCode?.code) {
      await navigator.clipboard.writeText(consentCode.code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    }
  }

  const handleShare = async () => {
    if (!consentCode?.code || !registration) return

    const text = `Proxy collection code ${consentCode.code} for BIB ${registration.bib_number} at ${registration.events?.name}. Expires ${new Date(consentCode.expires_at).toLocaleString()}.`

    if (navigator.share) {
      await navigator.share({
        title: 'Pelikat proxy collection code',
        text,
      })
    } else {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    }
  }

  const topBar = <TopBar href={`/runner/events/${id}/bib`} title="Proxy collection" backLabel="Back to your bib" />

  if (loading) {
    return (
      <div className="flex w-full flex-col">
        {topBar}
        <div role="status" className="flex justify-center py-24">
          <LoaderCircle aria-hidden="true" className="size-8 animate-spin text-muted-foreground" />
          <span className="sr-only">Loading</span>
        </div>
      </div>
    )
  }

  const consentStatus = getConsentStatus(consentCode)
  const canUseCurrentCode = consentStatus === 'active'

  const generateButton = (label: string) => (
    <Button size="lg" onClick={handleGenerate} disabled={generating} className="w-full">
      {generating ? (
        <>
          <LoaderCircle aria-hidden="true" className="animate-spin" />
          Generating...
        </>
      ) : (
        label
      )}
    </Button>
  )

  return (
    <div className="flex w-full flex-col">
      {topBar}

      <div className="flex w-full flex-col gap-4 px-5 pt-1 pb-6">
        <p className="text-[15px] text-pretty text-muted-foreground">
          Share this code with the person collecting your race pack on your behalf. Valid for 24 hours.
        </p>

        {error && (
          <p role="alert" className="flex items-center gap-2.5 rounded-xl bg-destructive/10 p-4 text-sm text-destructive">
            <CircleAlert aria-hidden="true" className="size-5 shrink-0" />
            {error}
          </p>
        )}

        <Card className="gap-5 p-5">
          {consentCode ? (
            <>
              <div className="flex flex-col items-center rounded-2xl bg-muted px-4 py-6 text-center">
                {consentStatus === 'active' ? (
                  <StatusTag tone="success">Active</StatusTag>
                ) : consentStatus === 'used' ? (
                  <StatusTag tone="primary" icon={CheckCheck}>Used</StatusTag>
                ) : (
                  <StatusTag tone="destructive" icon={X}>Expired</StatusTag>
                )}
                <p className="mt-4 text-sm text-muted-foreground">Your consent code</p>
                <p className={`mt-1 font-mono text-[44px] leading-none font-bold tracking-wider select-text ${canUseCurrentCode ? 'text-foreground' : 'text-muted-foreground'}`}>
                  {consentCode.code}
                </p>
                {consentCode.expires_at && (
                  <p className="mt-3 flex items-center gap-1.5 text-sm text-muted-foreground">
                    <Clock aria-hidden="true" className="size-4" />
                    Expires: {new Date(consentCode.expires_at).toLocaleString('en-MY', {
                      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
                    })}
                  </p>
                )}
              </div>

              <p className="text-[15px] text-pretty text-muted-foreground">
                {canUseCurrentCode
                  ? 'Give this active code to your proxy collector. They must show their own QR pass at the collection point.'
                  : 'This code is no longer valid. Please generate a new code if someone still needs to collect your pack.'}
              </p>

              <div className="flex flex-col gap-2">
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="secondary" size="lg" onClick={handleCopy} disabled={!canUseCurrentCode}>
                    {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                  <Button variant="secondary" size="lg" onClick={handleShare} disabled={!canUseCurrentCode}>
                    <Share2 aria-hidden="true" />
                    Share
                  </Button>
                </div>
                {generateButton('Generate new code')}
              </div>
            </>
          ) : (
            <>
              <dl className="flex flex-col gap-2.5 text-[15px]">
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-muted-foreground">Event</dt>
                  <dd className="min-w-0 text-right font-semibold wrap-break-word">{registration?.events?.name}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-muted-foreground">BIB</dt>
                  <dd className="font-mono font-semibold">{registration?.bib_number}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-muted-foreground">Category</dt>
                  <dd className="text-right font-semibold">{registration?.race_categories?.name}</dd>
                </div>
              </dl>
              {generateButton('Generate code')}
            </>
          )}
        </Card>
      </div>
    </div>
  )
}
