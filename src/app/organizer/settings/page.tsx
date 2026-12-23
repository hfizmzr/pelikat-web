'use client'

import { Bell, Building2, Landmark, LoaderCircle, Save, ShieldCheck, Webhook } from "lucide-react"
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { updateOrganizerBankDetails } from '@/lib/actions/organizer'
import { MALAYSIAN_BANKS } from '@/lib/organizer-terms'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { PageHeader } from '@/components/app/page-header'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { toast } from 'sonner'

export default function OrganizerSettingsPage() {
  const [notifEmail, setNotifEmail] = useState(true)
  const [notifSms, setNotifSms] = useState(false)
  const [webhookEnabled, setWebhookEnabled] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savingBank, setSavingBank] = useState(false)

  const [profile, setProfile] = useState({ name: '', slug: '', contact_email: '' })
  const [bankChoice, setBankChoice] = useState('')
  const [customBankName, setCustomBankName] = useState('')
  const [bankAccountHolder, setBankAccountHolder] = useState('')
  const [bankAccountNumber, setBankAccountNumber] = useState('')
  const [hasEncryptedAccount, setHasEncryptedAccount] = useState(false)
  const [profileLoading, setProfileLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    async function loadProfile() {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      const organizerId = user?.app_metadata?.organizer_id
      if (!organizerId) {
        setProfileLoading(false)
        return
      }
      const { data } = await supabase
        .from('organizers')
        .select('name, slug, contact_email, bank_name, bank_account_holder, bank_account_no_encrypted')
        .eq('id', organizerId)
        .maybeSingle()
      if (!cancelled && data) {
        setProfile({ name: data.name ?? '', slug: data.slug ?? '', contact_email: data.contact_email ?? '' })
        const savedBank = data.bank_name ?? ''
        if (savedBank && (MALAYSIAN_BANKS as readonly string[]).includes(savedBank) && savedBank !== 'Other') {
          setBankChoice(savedBank)
        } else if (savedBank) {
          setBankChoice('Other')
          setCustomBankName(savedBank)
        }
        setBankAccountHolder(data.bank_account_holder ?? '')
        setHasEncryptedAccount(Boolean(data.bank_account_no_encrypted))
      }
      if (!cancelled) setProfileLoading(false)
    }
    void loadProfile()
    return () => { cancelled = true }
  }, [])

  const handleSave = async () => {
    setSaving(true)
    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      const organizerId = user?.app_metadata?.organizer_id
      if (!organizerId) {
        toast.error('Not signed in as an organizer.')
        return
      }
      const update: Record<string, string> = {}
      if (profile.name.trim()) update.name = profile.name.trim()
      if (profile.slug.trim()) update.slug = profile.slug.trim()
      if (profile.contact_email.trim()) update.contact_email = profile.contact_email.trim()
      if (Object.keys(update).length === 0) {
        toast.error('Nothing to save — fill in at least one field.')
        return
      }
      const { error } = await supabase
        .from('organizers')
        .update(update)
        .eq('id', organizerId)
      if (error) {
        toast.error(error.message.includes('duplicate key')
          ? 'That slug or contact email is already taken.'
          : (error.message || 'Failed to save.'))
        return
      }
      toast.success('Organization profile saved.')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveBank = async () => {
    const bankName = bankChoice === 'Other' ? customBankName : bankChoice
    if (!bankName.trim() || !bankAccountHolder.trim()) {
      toast.error('Bank name and account holder name are required.')
      return
    }
    if (!hasEncryptedAccount && !bankAccountNumber.trim()) {
      toast.error('Please enter your bank account number.')
      return
    }
    setSavingBank(true)
    try {
      const res = await updateOrganizerBankDetails({
        bankName,
        bankAccountHolder,
        bankAccountNumber: bankAccountNumber.trim() || undefined,
      })
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      if (res.hasEncryptedAccount) {
        setHasEncryptedAccount(true)
        setBankAccountNumber('')
      }
      toast.success('Payout bank details saved.')
    } finally {
      setSavingBank(false)
    }
  }

  const sections = [
    {
      id: 'profile',
      label: 'Organization profile',
      description: 'Basic information about your organization',
      icon: Building2,
      content: (
        <div className="flex flex-col gap-4">
          {[
            { id: 'org-name', label: 'Organization name', type: 'text', placeholder: 'Pelikat Batik events', key: 'name' as const },
            { id: 'org-slug', label: 'URL slug', type: 'text', placeholder: 'pelikat-batik-events', key: 'slug' as const },
            { id: 'contact-email', label: 'Contact email', type: 'email', placeholder: 'contact@yourorg.com', key: 'contact_email' as const },
          ].map(f => (
            <div key={f.id} className="flex flex-col gap-2">
              <Label htmlFor={f.id}>{f.label}</Label>
              <Input
                id={f.id}
                type={f.type}
                placeholder={f.placeholder}
                value={profile[f.key]}
                onChange={(e) => setProfile(prev => ({ ...prev, [f.key]: e.target.value }))}
                disabled={profileLoading}
              />
            </div>
          ))}
          <Button
            onClick={handleSave}
            disabled={saving}
            className="self-start"
          >
            {saving ? (
              <>
                <LoaderCircle className="animate-spin" />
                Saving...
              </>
            ) : (
              <>
                <Save />
                Save changes
              </>
            )}
          </Button>
        </div>
      ),
    },
    {
      id: 'payout-bank',
      label: 'Payout bank details',
      description: 'Bank account used for post-close organizer settlements',
      icon: Landmark,
      content: (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="settings-bank-name">Bank name</Label>
            <Select value={bankChoice} onValueChange={setBankChoice} disabled={profileLoading}>
              <SelectTrigger id="settings-bank-name" className="w-full">
                <SelectValue placeholder="Select bank" />
              </SelectTrigger>
              <SelectContent>
                {MALAYSIAN_BANKS.map((bank) => (
                  <SelectItem key={bank} value={bank}>
                    {bank}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {bankChoice === 'Other' && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="settings-custom-bank">Specify bank name</Label>
              <Input
                id="settings-custom-bank"
                type="text"
                placeholder="Enter bank name"
                value={customBankName}
                onChange={(e) => setCustomBankName(e.target.value)}
                disabled={profileLoading}
              />
            </div>
          )}

          <div className="flex flex-col gap-2">
            <Label htmlFor="settings-bank-holder">Account holder name</Label>
            <Input
              id="settings-bank-holder"
              type="text"
              placeholder="Beneficiary name"
              value={bankAccountHolder}
              onChange={(e) => setBankAccountHolder(e.target.value)}
              disabled={profileLoading}
            />
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <Label htmlFor="settings-bank-account">
                Bank account number
              </Label>
              {hasEncryptedAccount && (
                <span className="inline-flex items-center gap-1 text-[13px] font-medium text-success">
                  <ShieldCheck className="size-3.5" />
                  Saved (AES-256-GCM encrypted)
                </span>
              )}
            </div>
            <Input
              id="settings-bank-account"
              type="text"
              inputMode="numeric"
              placeholder={hasEncryptedAccount ? 'Enter new account number to replace' : 'e.g., 514012345678'}
              value={bankAccountNumber}
              onChange={(e) => setBankAccountNumber(e.target.value)}
              disabled={profileLoading}
            />
          </div>

          <Button
            onClick={handleSaveBank}
            disabled={savingBank || profileLoading}
            className="self-start"
          >
            {savingBank ? (
              <>
                <LoaderCircle className="animate-spin" />
                Saving...
              </>
            ) : (
              <>
                <Save />
                Save bank details
              </>
            )}
          </Button>
        </div>
      ),
    },
    {
      id: 'notifications',
      label: 'Notifications',
      description: 'How we reach you about registrations and race day',
      icon: Bell,
      content: (
        <div className="flex flex-col gap-4">
          {[
            { label: 'Email notifications', desc: 'Receive email for new registrations and payments', state: notifEmail, setState: setNotifEmail },
            { label: 'SMS alerts', desc: 'Receive SMS for urgent updates and check-in milestones', state: notifSms, setState: setNotifSms },
          ].map(item => (
            <SwitchRow key={item.label} label={item.label} description={item.desc} checked={item.state} onChange={item.setState} />
          ))}
        </div>
      ),
    },
    {
      id: 'webhooks',
      label: 'Webhooks',
      description: 'HTTP callbacks when registrations, payments and check-ins happen',
      icon: Webhook,
      content: (
        <div className="flex flex-col gap-4">
          <SwitchRow
            label="Enable webhooks"
            description="Receive HTTP callbacks for registration events"
            checked={webhookEnabled}
            onChange={setWebhookEnabled}
          />
          {webhookEnabled && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="webhook-url">Webhook URL</Label>
              <Input id="webhook-url" type="url" placeholder="https://yourapp.com/webhooks/pelikat" />
              <div className="text-[13px] wrap-break-word text-muted-foreground">
                Events sent: <span className="font-mono text-foreground">registration.created</span>, <span className="font-mono text-foreground">payment.confirmed</span>, <span className="font-mono text-foreground">checkin.completed</span>
              </div>
            </div>
          )}
        </div>
      ),
    },
  ]

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <PageHeader title="Settings" />
      <div className="grid items-start gap-4 xl:grid-cols-2">
        {sections.map(section => (
          <Card key={section.id} className="gap-5">
            <div className="flex items-center gap-3.5 px-6">
              <span
                aria-hidden="true"
                className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-secondary text-secondary-foreground"
              >
                <section.icon className="size-5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-lg leading-snug font-semibold">{section.label}</h2>
                <p className="text-sm text-muted-foreground">{section.description}</p>
              </div>
            </div>
            <CardContent>{section.content}</CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}

function SwitchRow({ label, description, checked, onChange }: { label: string; description: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-2xl bg-muted p-4">
      <div className="min-w-0">
        <p className="font-medium">{label}</p>
        <p className="text-[13px] text-muted-foreground">{description}</p>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
    </div>
  )
}
