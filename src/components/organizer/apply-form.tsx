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
      <div className="min-h-[calc(100dvh-3.5rem)] flex items-center justify-center">
        <Card className="max-w-md mx-auto border-border">
          <CardContent className="pt-6 text-center space-y-4">
            <div className="flex justify-center">
              <CheckCircle className="size-16 text-success" />
            </div>
            <CardTitle className="text-2xl">Application submitted</CardTitle>
            <CardDescription className="text-base">
              Thank you for your interest! Our team will review your application
              and get back to you shortly. You&apos;ll be notified once your
              organizer account is activated.
            </CardDescription>
            <Button
              variant="outline"
              onClick={() => router.push("/")}
              className="mt-4"
            >
              Back to home
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="min-h-[calc(100dvh-3.5rem)] py-12 sm:py-16">
      <div className="mx-auto max-w-lg px-4 sm:px-6">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-medium tracking-tight text-foreground">
            Apply to become an organizer
          </h1>
          <p className="mt-2 text-muted-foreground">
            RM 0 upfront · Commission deducted per transaction
          </p>
        </div>

        <Card className="border-border">
          <CardContent className="pt-6">
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="name">Organizer name</Label>
                <Input
                  id="name"
                  placeholder="e.g., Kuala Lumpur City Run"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="email">Contact email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="organizer@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
                <p className="text-xs text-muted-foreground">
                  Used for login and notifications
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="event-name">Event name</Label>
                <Input
                  id="event-name"
                  placeholder="e.g., Pelikat Batik Run 2026"
                  value={eventName}
                  onChange={(e) => setEventName(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="event-description">Event description</Label>
                <Textarea
                  id="event-description"
                  placeholder="Tell us about your event..."
                  value={eventDescription}
                  onChange={(e) => setEventDescription(e.target.value)}
                  rows={3}
                />
              </div>

              <div className="border-t border-border pt-4 space-y-4">
                <div>
                  <h2 className="text-sm font-medium text-foreground">Payout bank details</h2>
                  <p className="text-xs text-muted-foreground">
                    Used for post-close net settlements. Account number is AES-256-GCM encrypted at rest.
                  </p>
                </div>

                <div className="space-y-2">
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
                  <div className="space-y-2">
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

                <div className="space-y-2">
                  <Label htmlFor="bank-account-holder">Account holder name</Label>
                  <Input
                    id="bank-account-holder"
                    placeholder="Registered organization / beneficiary name"
                    value={bankAccountHolder}
                    onChange={(e) => setBankAccountHolder(e.target.value)}
                    required
                  />
                </div>

                <div className="space-y-2">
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

              <div className="border-t border-border pt-4 space-y-2">
                <div className="flex items-start gap-2.5">
                  <input
                    id="organizer-terms"
                    type="checkbox"
                    checked={termsAccepted}
                    onChange={(e) => setTermsAccepted(e.target.checked)}
                    className="mt-1 h-4 w-4 rounded border-border accent-primary"
                  />
                  <label htmlFor="organizer-terms" className="text-xs leading-relaxed text-muted-foreground">
                    I agree to the{" "}
                    <button
                      type="button"
                      onClick={() => setTermsOpen(true)}
                      className="text-primary underline underline-offset-2 hover:opacity-80 font-medium"
                    >
                      Organizer Terms &amp; Conditions
                    </button>{" "}
                    covering centralized payments, deducted % commission, post-close payouts, and organizer-handled merch delivery.
                  </label>
                </div>
              </div>

              {error && (
                <p className="text-sm text-destructive">{error}</p>
              )}

              <Button
                type="submit"
                disabled={submitting || !termsAccepted}
                className="w-full bg-primary text-primary-foreground hover:bg-primary/90"
              >
                {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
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
          <div className="space-y-4 text-sm">
            {ORGANIZER_TERMS_CLAUSES.map((clause, idx) => (
              <div key={clause.title} className="space-y-1">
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
