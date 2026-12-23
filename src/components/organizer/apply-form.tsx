"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { submitOrganizerApplication } from "@/lib/actions/organizer"
import {
  MALAYSIAN_BANKS,
  ORGANIZER_TERMS_CLAUSES,
  ORGANIZER_TERMS_VERSION,
} from "@/lib/organizer-terms"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Loader2, CheckCircle, FileText } from "lucide-react"

export default function ApplyForm() {
  const router = useRouter()

  const [submitted, setSubmitted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [eventName, setEventName] = useState("")
  const [eventDescription, setEventDescription] = useState("")
  const [bankChoice, setBankChoice] = useState<string>("")
  const [customBankName, setCustomBankName] = useState("")
  const [bankAccountHolder, setBankAccountHolder] = useState("")
  const [bankAccountNumber, setBankAccountNumber] = useState("")
  const [termsAccepted, setTermsAccepted] = useState(false)
  const [termsOpen, setTermsOpen] = useState(false)
  const [error, setError] = useState("")

  const resolvedBankName = bankChoice === "Other" ? customBankName : bankChoice

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")

    if (!resolvedBankName.trim()) {
      setError("Please select or enter your payout bank name.")
      return
    }
    if (!termsAccepted) {
      setError("You must read and accept the Organizer Terms & Conditions before submitting.")
      return
    }

    setSubmitting(true)
    const result = await submitOrganizerApplication({
      name,
      email,
      eventName,
      eventDescription,
      termsAccepted,
      bankName: resolvedBankName,
      bankAccountHolder,
      bankAccountNumber,
      siteUrl: window.location.origin,
    })

    if (!result.ok) {
      setError(result.error)
      setSubmitting(false)
      return
    }

    setSubmitted(true)
    setSubmitting(false)
  }

  if (submitted) {
    return (
      <div className="flex min-h-[calc(100dvh-3.5rem)] items-center justify-center p-4">
        <Card className="w-full max-w-md">
          <CardContent className="flex flex-col items-center gap-4 text-center">
            <span className="flex size-16 items-center justify-center rounded-3xl bg-success/12 text-success">
              <CheckCircle aria-hidden="true" className="size-8" />
            </span>
            <CardTitle className="text-2xl">Application submitted</CardTitle>
            <CardDescription className="text-base">
              Thank you for your interest! Our team will review your application
              and get back to you shortly. You&apos;ll be notified once your
              organizer account is activated.
            </CardDescription>
            <Button
              variant="outline"
              onClick={() => router.push("/")}
              className="mt-2"
            >
              Back to home
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="min-h-[calc(100dvh-3.5rem)] py-8 sm:py-12">
      <div className="mx-auto max-w-lg px-4 sm:px-6">
        <div className="mb-6 text-center">
          <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-balance">
            Apply to become an organizer
          </h1>
          <p className="mt-2 text-muted-foreground">
            RM 0 upfront · Commission deducted per transaction
          </p>
        </div>

        <Card>
          <CardContent className="max-sm:px-5">
            <form onSubmit={handleSubmit} className="flex flex-col gap-5">
              <div className="flex flex-col gap-2">
                <Label htmlFor="name">Organizer name</Label>
                <Input
                  id="name"
                  placeholder="e.g., Kuala Lumpur City Run"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="email">Contact email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="organizer@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
                <p className="text-[13px] text-muted-foreground">
                  Used for login and notifications
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="event-name">Event name</Label>
                <Input
                  id="event-name"
                  placeholder="e.g., Pelikat Batik Run 2026"
                  value={eventName}
                  onChange={(e) => setEventName(e.target.value)}
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="event-description">Event description</Label>
                <Textarea
                  id="event-description"
                  placeholder="Tell us about your event..."
                  value={eventDescription}
                  onChange={(e) => setEventDescription(e.target.value)}
                  rows={3}
                />
              </div>

              <div className="flex flex-col gap-5 rounded-2xl bg-muted p-4 sm:p-5">
                <div>
                  <h2 className="text-base font-semibold">Payout bank details</h2>
                  <p className="text-[13px] text-muted-foreground">
                    Used for post-close net settlements. Account number is AES-256-GCM encrypted at rest.
                  </p>
                </div>

                <div className="flex flex-col gap-2">
                  <Label htmlFor="bank-name">Bank name</Label>
                  <Select value={bankChoice} onValueChange={setBankChoice}>
                    <SelectTrigger id="bank-name" className="w-full">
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

                {bankChoice === "Other" && (
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="custom-bank-name">Specify bank name</Label>
                    <Input
                      id="custom-bank-name"
                      placeholder="Enter bank name"
                      value={customBankName}
                      onChange={(e) => setCustomBankName(e.target.value)}
                      required
                    />
                  </div>
                )}

                <div className="flex flex-col gap-2">
                  <Label htmlFor="bank-account-holder">Account holder name</Label>
                  <Input
                    id="bank-account-holder"
                    placeholder="Registered organization / beneficiary name"
                    value={bankAccountHolder}
                    onChange={(e) => setBankAccountHolder(e.target.value)}
                    required
                  />
                </div>

                <div className="flex flex-col gap-2">
                  <Label htmlFor="bank-account-number">Bank account number</Label>
                  <Input
                    id="bank-account-number"
                    inputMode="numeric"
                    placeholder="e.g., 514012345678"
                    value={bankAccountNumber}
                    onChange={(e) => setBankAccountNumber(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-start gap-3">
                  <input
                    id="organizer-terms"
                    type="checkbox"
                    checked={termsAccepted}
                    onChange={(e) => setTermsAccepted(e.target.checked)}
                    className="mt-0.5 size-5 shrink-0 accent-primary"
                  />
                  <label htmlFor="organizer-terms" className="text-sm leading-relaxed text-muted-foreground">
                    I agree to the{" "}
                    <button
                      type="button"
                      onClick={() => setTermsOpen(true)}
                      className="cursor-pointer rounded-sm font-medium text-primary underline underline-offset-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      Organizer Terms &amp; Conditions
                    </button>{" "}
                    covering centralized payments, deducted % commission, post-close payouts, and organizer-handled merch delivery.
                  </label>
                </div>
              </div>

              {error && (
                <p role="alert" className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>
              )}

              <Button
                type="submit"
                disabled={submitting || !termsAccepted}
                size="lg"
                className="w-full"
              >
                {submitting && <Loader2 className="animate-spin" />}
                Submit application
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Dialog open={termsOpen} onOpenChange={setTermsOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="size-5 text-primary" />
              Organizer Terms &amp; Conditions
            </DialogTitle>
            <DialogDescription>
              Version {ORGANIZER_TERMS_VERSION} — Please review before submitting your application.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4 text-sm">
            {ORGANIZER_TERMS_CLAUSES.map((clause, idx) => (
              <div key={clause.title} className="flex flex-col gap-1">
                <p className="font-medium text-foreground">
                  {idx + 1}. {clause.title}
                </p>
                <p className="text-muted-foreground leading-relaxed">{clause.body}</p>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setTermsOpen(false)}
            >
              Close
            </Button>
            <Button
              type="button"
              onClick={() => {
                setTermsAccepted(true)
                setTermsOpen(false)
              }}
            >
              Accept Terms
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
