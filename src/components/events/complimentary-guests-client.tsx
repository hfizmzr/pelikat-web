'use client'

import { roleLabel } from '@/components/ui/status-tag'
import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { CsvFormatInfo } from '@/components/ui/csv-format-info'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { MAX_CSV_FILE_BYTES, parseCsvWithMeta } from '@/lib/physical-leaderboard'
import { createClient } from '@/lib/supabase/client'

type Category = { id: string; name: string }

type GuestRow = { name: string; email: string; phone: string; category: string; role: string }

type RpcResult = {
  added: { bib_number: string | null; name: string }[]
  skipped: { name: string; email: string; reason: string }[]
}

const ROLES = ['pacer', 'vip', 'runner'] as const

export function ComplimentaryGuestsClient({
  eventId,
  categories,
}: {
  eventId: string
  categories: Category[]
}) {
  const supabase = useMemo(() => createClient(), [])
  const router = useRouter()

  const [categoryId, setCategoryId] = useState<string>(categories[0]?.id ?? '')
  const [role, setRole] = useState<string>('pacer')
  const [singleName, setSingleName] = useState('')
  const [singleEmail, setSingleEmail] = useState('')
  const [singlePhone, setSinglePhone] = useState('')
  const [importedRows, setImportedRows] = useState<GuestRow[] | null>(null)
  const [fileParseError, setFileParseError] = useState<string | null>(null)
  const [results, setResults] = useState<RpcResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const selectedCategory = categories.find(c => c.id === categoryId)

  // Single-guest form submits directly — deliberately not via importRows,
  // whose success path clears the staged CSV import state (importedRows +
  // file input), which would clobber an unsubmitted bulk import.
  async function submitSingle(guest: { name: string; email: string; phone: string }) {
    setBusy(true)
    setError(null)
    const { data, error: rpcError } = await supabase.rpc(
      'organizer_add_complimentary_registrations',
      {
        p_event_id: eventId,
        p_category_id: categoryId,
        p_role: role,
        p_guests: [guest],
      },
    )
    setBusy(false)
    if (rpcError) {
      setError(rpcError.message)
      return
    }
    setResults(data as RpcResult)
    // Clear the single form's fields on success (no-op when empty).
    setSingleName('')
    setSingleEmail('')
    setSinglePhone('')
    router.refresh()
  }

  function handleSingleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!singleName.trim()) {
      setError('Name is required')
      return
    }
    submitSingle({ name: singleName.trim(), email: singleEmail.trim(), phone: singlePhone.trim() })
  }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    setFileParseError(null)
    setImportedRows(null)
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > MAX_CSV_FILE_BYTES) {
      setFileParseError('CSV file is too large (maximum 5 MB).')
      if (fileRef.current) fileRef.current.value = ''
      return
    }
    file.text().then((text) => {
      const { rows, unterminatedQuote } = parseCsvWithMeta(text)
      if (unterminatedQuote) {
        setFileParseError('CSV contains an unterminated quoted field (missing closing ").')
        return
      }
      if (rows.length < 2) {
        setFileParseError('CSV must have a header row and at least one guest')
        return
      }
      const header = rows[0].map(h => h.trim().toLowerCase())
      const idx = (k: string) => header.indexOf(k)
      const iName = idx('name')
      const iEmail = idx('email')
      const iPhone = idx('phone')
      const iCategory = idx('category')
      const iRole = idx('role')
      if (iName === -1) {
        setFileParseError('CSV header must include a "name" column')
        return
      }
      const guests: GuestRow[] = rows.slice(1).map(r => ({
        name: (r[iName] ?? '').trim(),
        email: iEmail >= 0 ? (r[iEmail] ?? '').trim() : '',
        phone: iPhone >= 0 ? (r[iPhone] ?? '').trim() : '',
        category: iCategory >= 0 ? (r[iCategory] ?? '').trim() : '',
        role: iRole >= 0 ? (r[iRole] ?? '').trim().toLowerCase() : '',
      })).filter(g => g.name || g.email)
      if (!guests.length) {
        setFileParseError('No guest rows found in CSV')
        return
      }
      setImportedRows(guests)
    })
  }

  /** Honor per-row category/role columns by batching into separate RPC calls. */
  async function importRows(rowsArg?: GuestRow[]) {
    const rows = rowsArg ?? importedRows
    if (!rows || !rows.length) return
    setBusy(true)
    setError(null)
    // Batch rows by (category, role) — per-row CSV "category"/"role" columns
    // are honored by issuing one RPC per batch, defaulting to the form's
    // selected category/role when the column is empty or unrecognized.
    const grouped = new Map<string, GuestRow[]>()
    const allSkippedRows: { name: string; email: string; reason: string }[] = []
    // Rows whose batch RPC failed — kept for retry (resubmitting only
    // the failed batches avoids the already-added "Already in this
    // event" false positives from successful batches).
    const failedBatchGuests: GuestRow[] = []
    for (const g of rows) {
      const catName = g.category.toLowerCase()
      const match = catName
        ? categories.find(c => c.name.toLowerCase() === catName)
        : selectedCategory
      if (catName && !match) {
        allSkippedRows.push({ name: g.name, email: g.email, reason: 'Unknown category' })
        continue
      }
      const r = ROLES.includes(g.role as typeof ROLES[number]) ? g.role : role
      const key = `${match?.id ?? categoryId}::${r}`
      grouped.set(key, [...(grouped.get(key) ?? []), g])
    }
    const allResults: RpcResult = { added: [], skipped: [] }
    let lastError = ''
    for (const [key, guestsInGroup] of grouped) {
      const [catGroup, r] = key.split('::')
      const { data, error: rpcError } = await supabase.rpc(
        'organizer_add_complimentary_registrations',
        {
          p_event_id: eventId,
          p_category_id: catGroup,
          p_role: r,
          p_guests: guestsInGroup.map(({ name, email, phone }) => ({ name, email, phone })),
        }
      )
      if (rpcError) {
        lastError = rpcError.message
        failedBatchGuests.push(...guestsInGroup)
        continue
      }
      const res = data as RpcResult
      allResults.added.push(...(res.added ?? []))
      allResults.skipped.push(...(res.skipped ?? []))
    }
    for (const g of allSkippedRows) {
      allResults.skipped.push({ name: g.name, email: g.email, reason: `Unknown category` })
    }
    setBusy(false)
    // Partial successes must surface: set results regardless of batch errors.
    setResults(allResults)
    if (lastError) {
      setError(lastError)
      // Keep only the rows whose batches failed, so retrying doesn't
      // resubmit already-added successful rows.
      setImportedRows(failedBatchGuests)
      router.refresh()
      return
    }
    setImportedRows(null)
    if (fileRef.current) fileRef.current.value = ''
    router.refresh()
  }

  return (
    <Card className="gap-5">
      <CardHeader>
        <CardTitle className="text-lg leading-snug">Add complimentary guests</CardTitle>
        <CardDescription className="max-w-prose">
          Register pacers, VIPs or invited guests who bypass payment.
          Payment status is set to <strong>waived</strong> and a BIB is allocated immediately.
          Guests claim their e-bib automatically when they sign up with the same email.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="guest-role">Role</Label>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger id="guest-role" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLES.map(r => (
                  <SelectItem key={r} value={r}>{roleLabel(r)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="guest-category">Category</Label>
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger id="guest-category" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {categories.map(c => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <form onSubmit={handleSingleSubmit} className="grid gap-4 lg:grid-cols-[1fr_1fr_1fr_auto] lg:items-end">
          <div className="grid gap-2">
            <Label htmlFor="guest-name">Name</Label>
            <Input id="guest-name" value={singleName} onChange={e => setSingleName(e.target.value)} placeholder="Full name" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="guest-email">Email</Label>
            <Input id="guest-email" type="email" value={singleEmail} onChange={e => setSingleEmail(e.target.value)} placeholder="name@example.com" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="guest-phone">Phone</Label>
            <Input id="guest-phone" value={singlePhone} onChange={e => setSinglePhone(e.target.value)} placeholder="Phone (optional)" />
          </div>
          <Button type="submit" className="max-lg:w-fit" disabled={busy || !categoryId || !selectedCategory}>
            Add guest
          </Button>
        </form>

        <div className="grid gap-2">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="guest-bulk">Bulk import (CSV)</Label>
            <CsvFormatInfo
              title="Guest CSV format"
              acceptedFormats="Accepted: .csv (UTF-8, comma-separated; quoted fields supported)"
              triggerLabel="Guest CSV format information"
              columns={[
                {
                  name: 'name',
                  required: true,
                  description: 'Guest full name.',
                },
                {
                  name: 'email',
                  description: 'Lets the guest auto-claim their e-bib when signing up.',
                },
                {
                  name: 'phone',
                  description: 'Contact phone number.',
                },
                {
                  name: 'category',
                  description: 'Exact event race category name (defaults to selected category above).',
                },
                {
                  name: 'role',
                  description: 'pacer, vip, or runner (defaults to selected role above).',
                },
              ]}
              notes={[
                'First row must be column headers (name is required).',
                'Rows with an unrecognized category name are skipped.',
              ]}
              example={
                'name,email,phone,category,role\n' +
                'Ahmad Razak,ahmad@example.com,0123456789,10K Open,pacer\n' +
                'Siti Aminah,siti@example.com,,5K Fun Run,vip'
              }
            />
          </div>
          <Input
            id="guest-bulk"
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            onChange={handleFile}
          />
        </div>

        {fileParseError && (
          <p role="alert" className="text-sm text-destructive">{fileParseError}</p>
        )}

        {importedRows && (
          <div className="@container rounded-2xl bg-muted py-2">
            <div className="flex items-center justify-between gap-3 px-4 pb-2">
              <span className="font-medium">{importedRows.length} guests ready to import</span>
              <Button onClick={() => importRows()} disabled={busy}>
                {busy ? 'Importing…' : 'Import'}
              </Button>
            </div>
            <div className="max-h-60 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-4">Name</TableHead>
                    <TableHead className="hidden @xl:table-cell">Email</TableHead>
                    <TableHead className="hidden @xl:table-cell">Category</TableHead>
                    <TableHead className="pr-4">Role</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {importedRows.map((g, i) => (
                    <TableRow key={i} className="hover:bg-transparent">
                      <TableCell className="pl-4 whitespace-normal">
                        <p className="font-medium wrap-anywhere">{g.name || <span className="text-muted-foreground">—</span>}</p>
                        <p className="text-[13px] wrap-anywhere text-muted-foreground @xl:hidden">
                          {g.email || '—'} · {g.category || selectedCategory?.name}
                        </p>
                      </TableCell>
                      <TableCell className="hidden wrap-anywhere whitespace-normal text-muted-foreground @xl:table-cell">{g.email || '—'}</TableCell>
                      <TableCell className="hidden whitespace-normal text-muted-foreground @xl:table-cell">{g.category || selectedCategory?.name}</TableCell>
                      <TableCell className="pr-4 text-muted-foreground capitalize">{g.role || role}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">{error}</p>
        )}

        {results && (
          <div role="status" className="rounded-2xl bg-muted p-4 text-sm">
            {results.added?.length > 0 && (
              <ul className="flex flex-col gap-1">
                {results.added.map((r, i) => (
                  <li key={i} className="text-foreground">
                    <span className="font-medium">{r.name}</span>
                    {r.bib_number ? ` — BIB ${r.bib_number}` : ' — BIB TBA'}
                  </li>
                ))}
              </ul>
            )}
            {results.skipped?.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1 text-muted-foreground">
                {results.skipped.map((r, i) => (
                  <li key={i}>
                    <span className="font-medium">{r.name || r.email}</span> — {r.reason}
                  </li>
                ))}
              </ul>
            )}
            {results.added?.length > 0 && (
              <p className="mt-2 text-muted-foreground">Guests added as complimentary (waived) participants.</p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
