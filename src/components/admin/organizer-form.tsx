'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { Organizer } from './types'

const supabase = createClient()

interface OrganizerFormDialogProps {
  organizer?: Organizer | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: (organizer: Organizer) => void
}

function generateSlug(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
}

function getOrganizerFormError(error: { code?: string; message: string; details?: string | null }) {
  const text = `${error.message} ${error.details ?? ''}`.toLowerCase()
  if (error.code === '23505' || text.includes('duplicate key')) {
    if (text.includes('slug')) {
      return { field: 'slug' as const, message: 'This slug is already taken' }
    }
    if (text.includes('contact_email') || text.includes('email')) {
      return { field: 'email' as const, message: 'This contact email is already registered' }
    }
    return { field: 'form' as const, message: 'An organizer with this slug or email already exists' }
  }
  return { field: 'form' as const, message: error.message }
}

export function OrganizerFormDialog({ organizer, open, onOpenChange, onSuccess }: OrganizerFormDialogProps) {
  const [submitting, setSubmitting] = useState(false)
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [slugError, setSlugError] = useState('')
  const [emailError, setEmailError] = useState('')
  const [formError, setFormError] = useState('')

  const isEdit = !!organizer

  const resetForm = () => {
    setName(organizer?.name || '')
    setSlug(organizer?.slug || '')
    setContactEmail(organizer?.contact_email || '')
    setSlugError('')
    setEmailError('')
    setFormError('')
  }

   
  useEffect(() => {
    if (open) {
      resetForm()
    }
    // Purposely re-runs only on dialog open; resetForm is stable at call time
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setSlugError('')
    setEmailError('')
    setFormError('')
    // Normalize once on submit — regenerating on every keystroke fights
    // manual slug entry (dashes get eaten mid-typing).
    const finalSlug = generateSlug(slug)

    if (isEdit) {
      const updates: Partial<Organizer> = { name, slug: finalSlug }
      if (contactEmail) {
        updates.contact_email = contactEmail
      }

      const { data, error } = await supabase
        .from('organizers')
        .update(updates)
        .eq('id', organizer.id)
        .select()
        .single()

      if (error) {
        const mapped = getOrganizerFormError(error)
        if (mapped.field === 'slug') setSlugError(mapped.message)
        else if (mapped.field === 'email') setEmailError(mapped.message)
        else setFormError(mapped.message)
      } else if (data) {
        onSuccess(data)
        onOpenChange(false)
      }
    } else {
      const { error } = await supabase
        .from('organizers')
        .insert({
          name,
          slug: finalSlug,
          contact_email: contactEmail || null,
          is_active: true,
          approved_at: new Date().toISOString(),
        })
        .select()
        .single()

      if (error) {
        const mapped = getOrganizerFormError(error)
        if (mapped.field === 'slug') setSlugError(mapped.message)
        else if (mapped.field === 'email') setEmailError(mapped.message)
        else setFormError(mapped.message)
      } else {
        const { data: created } = await supabase
          .from('organizers')
          .select('*')
          .eq('slug', finalSlug)
          .single()
        if (created) {
          // Fire-and-forget welcome email (UC01 step 5). The edge
          // function is a no-op stub when RESEND_API_KEY is absent.
          if (contactEmail) {
            void supabase.functions
              .invoke('send-transactional-email', {
                body: {
                  type: 'organizer_welcome',
                  organizerName: created.name,
                  organizerEmail: contactEmail,
                  loginUrl: `${window.location.origin}/login`,
                },
              })
              .then((res) => {
                if (res.error || !res.data?.success) {
                  console.error('send-transactional-email failed:', res.error || res.data)
                }
              })
              .catch((err) => {
                console.error('send-transactional-email error:', err)
              })
          }
          onSuccess(created)
          onOpenChange(false)
        }
      }
    }
    setSubmitting(false)
  }

  return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {isEdit ? 'Edit organizer' : 'Add new organizer'}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'Update organizer details. The organizer will still be able to access their dashboard if active.'
              : 'Create a new organizer account. They can then sign in to manage their events.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4 mt-1">
          <div className="flex flex-col gap-2">
            <Label htmlFor={isEdit ? 'edit-name' : 'name'}>Organizer name</Label>
            <Input
              id={isEdit ? 'edit-name' : 'name'}
              placeholder="e.g., Kuala Lumpur City Run"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={(e) => !isEdit && !slug && setSlug(generateSlug(e.target.value))}
              required
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={isEdit ? 'edit-slug' : 'slug'}>URL slug</Label>
            <Input
              id={isEdit ? 'edit-slug' : 'slug'}
              placeholder="kuala-lumpur-city-run"
              value={slug}
              onChange={(e) => {
                setSlug(e.target.value)
                if (slugError) setSlugError('')
              }}
              aria-invalid={Boolean(slugError)}
              required
            />
            {slugError && (
              <p role="alert" className="text-sm text-destructive">{slugError}</p>
            )}
            <p className="text-[13px] text-muted-foreground">Used as: pelikat.com/o/{slug}</p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={isEdit ? 'edit-contactEmail' : 'contactEmail'}>Contact email</Label>
            <Input
              id={isEdit ? 'edit-contactEmail' : 'contactEmail'}
              type="email"
              placeholder="organizer@example.com"
              value={contactEmail}
              onChange={(e) => {
                setContactEmail(e.target.value)
                if (emailError) setEmailError('')
              }}
              aria-invalid={Boolean(emailError)}
            />
            {emailError && (
              <p role="alert" className="text-sm text-destructive">{emailError}</p>
            )}
            <p className="text-[13px] text-muted-foreground">Used for login and notifications</p>
          </div>
          {formError && (
            <p role="alert" className="text-sm text-destructive">{formError}</p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting && <LoaderCircle aria-hidden="true" className="animate-spin" />}
              {isEdit ? 'Save changes' : 'Create organizer'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      </Dialog>
  )
}