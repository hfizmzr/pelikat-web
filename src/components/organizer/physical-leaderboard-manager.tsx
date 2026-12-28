'use client'

import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  AlertCircle,
  CheckCircle2,
  Crown,
  Download,
  FileSpreadsheet,
  Loader2,
  Medal,
  Plus,
  Trash2,
  Trophy,
  Upload,
} from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/app/page-header'
import { StatTile } from '@/components/app/stat-tile'
import { ExportCsvButton } from '@/components/organizer/export-csv-button'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { CsvFormatInfo } from '@/components/ui/csv-format-info'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { StatusTag } from '@/components/ui/status-tag'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  buildPhysicalLeaderboardTemplateCsv,
  formatFinishTime,
  MAX_CSV_FILE_BYTES,
  normalizeGender,
  parseFinishTimeToSeconds,
  parsePhysicalLeaderboardCsv,
  type ImportMode,
  type PhysicalCategoryOption,
  type PhysicalRegistrationLookup,
  type PhysicalResultInput,
} from '@/lib/physical-leaderboard'
import {
  clearPhysicalLeaderboard,
  deletePhysicalLeaderboardEntry,
  importPhysicalLeaderboardResults,
} from '@/lib/actions/physical-leaderboard'

export interface PhysicalLeaderboardRow {
  id: string
  rank: number
  bib_number: string | null
  runner_name: string
  gender: 'M' | 'F' | null
  category_id: string | null
  category_name: string | null
  finish_time_sec: number | null
  distance_km: number | null
  registration_id: string | null
  runner_id: string | null
}

interface ManualDraftRow {
  key: string
  rank: string
  bib_number: string
  runner_name: string
  finish_time: string
  category_id: string
  gender: string
  registration_id: string | null
  runner_id: string | null
  touchedRank?: boolean
  touchedName?: boolean
  touchedCategory?: boolean
  touchedGender?: boolean
}

function getRankIcon(rank: number) {
  switch (rank) {
    case 1:
      return <Crown role="img" aria-label="1st" className="size-5 text-warning" />
    case 2:
      return <Medal role="img" aria-label="2nd" className="size-5 text-muted-foreground" />
    case 3:
      return <Medal role="img" aria-label="3rd" className="size-5 text-warning" />
    default:
      return <span className="font-medium tabular-nums text-muted-foreground">#{rank}</span>
  }
}

function createEmptyManualRow(nextRank: number): ManualDraftRow {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    rank: String(nextRank),
    bib_number: '',
    runner_name: '',
    finish_time: '',
    category_id: '',
    gender: '',
    registration_id: null,
    runner_id: null,
  }
}

export function PhysicalLeaderboardManager({
  eventId,
  eventName,
  resultsPublished,
  results,
  resultsVersion,
  categories,
  registrations,
}: {
  eventId: string
  eventName: string
  resultsPublished: boolean
  results: PhysicalLeaderboardRow[]
  resultsVersion: string
  categories: PhysicalCategoryOption[]
  registrations: PhysicalRegistrationLookup[]
}) {
  const router = useRouter()
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<'csv' | 'manual'>('csv')
  const [importMode, setImportMode] = useState<ImportMode>('replace')
  const [csvText, setCsvText] = useState('')
  const [manualRows, setManualRows] = useState<ManualDraftRow[]>([createEmptyManualRow(1)])
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [clearing, setClearing] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<PhysicalLeaderboardRow | null>(null)
  // Rows waiting for the organizer to confirm that saved results get replaced.
  const [pendingReplace, setPendingReplace] = useState<PhysicalResultInput[] | null>(null)

  const regByBib = useMemo(() => {
    const map = new Map<string, PhysicalRegistrationLookup>()
    for (const reg of registrations) {
      const bib = reg.bib_number?.trim().toLowerCase()
      if (bib) map.set(bib, reg)
    }
    return map
  }, [registrations])

  const catById = useMemo(() => {
    const map = new Map<string, PhysicalCategoryOption>()
    for (const cat of categories) map.set(cat.id, cat)
    return map
  }, [categories])

  const maxSavedRank = useMemo(
    () => results.reduce((max, r) => (r.rank > max ? r.rank : max), 0),
    [results]
  )
  const autoRankStart = importMode === 'append' ? maxSavedRank + 1 : 1

  const parsedCsv = useMemo(() => {
    if (!csvText.trim()) return null
    return parsePhysicalLeaderboardCsv(csvText, {
      registrations,
      categories,
      startRank: autoRankStart,
    })
  }, [csvText, registrations, categories, autoRankStart])

  const fastestTimeSec = useMemo(() => {
    let fastest: number | null = null
    for (const r of results) {
      if (r.finish_time_sec != null && r.finish_time_sec > 0) {
        if (fastest == null || r.finish_time_sec < fastest) {
          fastest = r.finish_time_sec
        }
      }
    }
    return fastest
  }, [results])

  const exportRows = useMemo(
    () =>
      results.map((r) => [
        r.rank,
        r.bib_number ?? '',
        r.runner_name,
        formatFinishTime(r.finish_time_sec) === '—' ? '' : formatFinishTime(r.finish_time_sec),
        r.category_name ?? '',
        r.gender ?? '',
        r.distance_km ?? '',
      ]),
    [results]
  )

  const safeFileSlug = eventName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'event'

  const handleDownloadTemplate = () => {
    const csv = buildPhysicalLeaderboardTemplateCsv(registrations)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `leaderboard-template-${safeFileSlug}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > MAX_CSV_FILE_BYTES) {
      setSubmitError('CSV file is too large (maximum 5 MB).')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    const text = await file.text()
    setCsvText(text)
    setSubmitError(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const updateManualRow = (key: string, patch: Partial<ManualDraftRow>) => {
    setManualRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)))
    setSubmitError(null)
  }

  const handleImportModeChange = (nextMode: ImportMode) => {
    setImportMode(nextMode)
    const nextStart = nextMode === 'append' ? maxSavedRank + 1 : 1
    setManualRows((prev) => {
      const usedRanks = new Set<number>()
      for (const row of prev) {
        if (row.touchedRank) {
          const parsed = Number(row.rank)
          if (Number.isInteger(parsed) && parsed > 0) usedRanks.add(parsed)
        }
      }
      let nextRank = nextStart
      return prev.map((row) => {
        if (row.touchedRank) return row
        while (usedRanks.has(nextRank)) nextRank += 1
        const assigned = nextRank
        usedRanks.add(assigned)
        nextRank += 1
        return { ...row, rank: String(assigned) }
      })
    })
  }

  // New saved results move the next free rank, so number untouched rows again.
  const [rankedVersion, setRankedVersion] = useState(resultsVersion)
  if (rankedVersion !== resultsVersion) {
    setRankedVersion(resultsVersion)
    handleImportModeChange(importMode)
  }

  // Saved results are only replaced when the organizer picks it, so every
  // opening starts on Append once there is something to lose.
  const openImportDialog = () => {
    handleImportModeChange(results.length > 0 ? 'append' : 'replace')
    setSubmitError(null)
    setDialogOpen(true)
  }

  const handleManualBibChange = (key: string, bibValue: string) => {
    const matched = regByBib.get(bibValue.trim().toLowerCase())
    setManualRows((prev) =>
      prev.map((row) => {
        if (row.key !== key) return row
        if (matched) {
          return {
            ...row,
            bib_number: bibValue,
            runner_name: row.touchedName ? row.runner_name : (matched.full_name?.trim() || row.runner_name),
            category_id: row.touchedCategory ? row.category_id : (matched.category_id || row.category_id),
            gender: row.touchedGender ? row.gender : (normalizeGender(matched.gender) ?? row.gender),
            registration_id: matched.id,
            runner_id: matched.runner_id,
          }
        }
        return {
          ...row,
          bib_number: bibValue,
          registration_id: null,
          runner_id: null,
        }
      })
    )
    setSubmitError(null)
  }

  const handleAddManualRow = () => {
    setManualRows((prev) => {
      const floor = importMode === 'append' ? maxSavedRank : 0
      const nextRank = Math.max(floor, ...prev.map((r) => Number(r.rank) || 0)) + 1
      return [...prev, createEmptyManualRow(nextRank)]
    })
  }

  const handleRemoveManualRow = (key: string) => {
    setManualRows((prev) => (prev.length > 1 ? prev.filter((row) => row.key !== key) : prev))
  }

  const handleSave = async () => {
    setSubmitError(null)
    let payload: PhysicalResultInput[] = []

    if (activeTab === 'csv') {
      if (!parsedCsv || parsedCsv.rows.length === 0) {
        setSubmitError('Upload a CSV file or paste result rows first.')
        return
      }
      if (parsedCsv.errors.length > 0) {
        setSubmitError('Fix the CSV errors listed below before saving.')
        return
      }
      payload = parsedCsv.rows.map((r) => ({
        rank: r.rank,
        bib_number: r.bib_number,
        runner_name: r.runner_name,
        gender: r.gender,
        finish_time_sec: r.finish_time_sec,
        distance_km: r.distance_km,
        registration_id: r.registration_id,
        runner_id: r.runner_id,
        category_id: r.category_id,
        category_name: r.category_name,
      }))
    } else {
      for (let i = 0; i < manualRows.length; i += 1) {
        const row = manualRows[i]
        const rank = Number(row.rank)
        const name = row.runner_name.trim()
        if (!Number.isInteger(rank) || rank <= 0) {
          setSubmitError(`Row ${i + 1}: rank must be a positive whole number.`)
          return
        }
        if (!name) {
          setSubmitError(`Row ${i + 1}: runner name is required.`)
          return
        }
        let finishTimeSec: number | null = null
        if (row.finish_time.trim()) {
          finishTimeSec = parseFinishTimeToSeconds(row.finish_time)
          if (finishTimeSec == null) {
            setSubmitError(`Row ${i + 1}: invalid finish time "${row.finish_time}". Use HH:MM:SS or MM:SS.`)
            return
          }
        }
        const selectedCat = row.category_id ? catById.get(row.category_id) : undefined
        payload.push({
          rank,
          bib_number: row.bib_number.trim() || null,
          runner_name: name,
          gender: normalizeGender(row.gender),
          finish_time_sec: finishTimeSec,
          distance_km: null,
          registration_id: row.registration_id,
          runner_id: row.runner_id,
          category_id: selectedCat?.id ?? null,
          category_name: selectedCat?.name ?? null,
        })
      }
    }

    if (importMode === 'append') {
      const savedBibs = new Set(results.map((r) => r.bib_number?.trim().toLowerCase()).filter(Boolean))
      const duplicates = payload.flatMap((r) => {
        const bib = r.bib_number?.trim()
        return bib && savedBibs.has(bib.toLowerCase()) ? [bib] : []
      })
      if (duplicates.length > 0) {
        const shown = duplicates.slice(0, 5).join(', ')
        const more = duplicates.length > 5 ? ` and ${duplicates.length - 5} more` : ''
        setSubmitError(
          `Already on the leaderboard: ${shown}${more}. Leave these out, or choose "Replace existing leaderboard" to save a full new list.`
        )
        return
      }
    } else if (results.length > 0) {
      setPendingReplace(payload)
      return
    }

    await saveRows(payload)
  }

  const saveRows = async (rows: PhysicalResultInput[]) => {
    setSaving(true)
    const res = await importPhysicalLeaderboardResults(eventId, {
      mode: importMode,
      rows,
      seenVersion: resultsVersion,
    })
    setSaving(false)

    if (!res.ok) {
      setSubmitError(res.error)
      if (res.stale) router.refresh()
      return
    }

    toast.success(`Saved ${res.count} leaderboard ${res.count === 1 ? 'result' : 'results'}`)
    setDialogOpen(false)
    setCsvText('')
    setManualRows([createEmptyManualRow(importMode === 'append' ? maxSavedRank + res.count + 1 : 1)])
    router.refresh()
  }

  const handleDeleteEntry = async (resultId: string) => {
    setDeletingId(resultId)
    const res = await deletePhysicalLeaderboardEntry(eventId, resultId)
    setDeletingId(null)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success('Removed leaderboard entry')
    router.refresh()
  }

  const handleClearAll = async () => {
    setClearing(true)
    const res = await clearPhysicalLeaderboard(eventId)
    setClearing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success('Leaderboard cleared')
    router.refresh()
  }

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <PageHeader
        back={{ href: `/organizer/events/${eventId}`, label: `Back to ${eventName}` }}
        title="Leaderboard"
        description={`Physical run leaderboard for ${eventName}`}
        actions={
          <>
            <Button onClick={openImportDialog}>
              <Upload />
              Import / Input Results
            </Button>
            {results.length > 0 && (
              <>
                <ExportCsvButton
                  filename={`leaderboard-${safeFileSlug}.csv`}
                  headers={['Rank', 'BIB Number', 'Runner Name', 'Finish Time', 'Category', 'Gender', 'Distance KM']}
                  rows={exportRows}
                >
                  Export CSV
                </ExportCsvButton>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button variant="outline" className="text-destructive hover:text-destructive" disabled={clearing}>
                      {clearing ? <Loader2 className="animate-spin" /> : <Trash2 />}
                      Clear all
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Clear all leaderboard results?</AlertDialogTitle>
                      <AlertDialogDescription>
                        This removes all {results.length} saved rankings for {eventName}. You can re-import a CSV file anytime.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction onClick={handleClearAll} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                        Clear leaderboard
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatTile label="Total finishers" value={results.length} className="max-sm:col-span-2" />
        <StatTile label="Fastest time" value={formatFinishTime(fastestTimeSec)} />
        <StatTile
          label="Results visibility"
          value={resultsPublished ? 'Published' : 'Hidden'}
          hint={resultsPublished ? 'Visible to runners' : 'Publish in Event Settings'}
        />
      </div>

      <Card className="gap-3 pb-2">
        <CardHeader>
          <CardTitle className="text-lg leading-snug">Official rankings</CardTitle>
          <CardDescription>
            Imported from timing CSV or entered manually by the organizer
          </CardDescription>
        </CardHeader>
        {results.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-16 pl-6">Rank</TableHead>
                <TableHead className="w-28">BIB</TableHead>
                <TableHead>Runner</TableHead>
                <TableHead className="hidden md:table-cell">Category</TableHead>
                <TableHead className="hidden sm:table-cell">Gender</TableHead>
                <TableHead className="text-right">Finish time</TableHead>
                <TableHead className="w-16 pr-6 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {results.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="pl-6">{getRankIcon(entry.rank)}</TableCell>
                  <TableCell className="font-mono text-sm tabular-nums text-muted-foreground">
                    {entry.bib_number || '—'}
                  </TableCell>
                  <TableCell className="font-medium whitespace-normal wrap-break-word">
                    <div className="flex flex-wrap items-center gap-2">
                      <span>{entry.runner_name}</span>
                      {entry.runner_id ? (
                        <StatusTag tone="success">Matched</StatusTag>
                      ) : entry.registration_id ? (
                        <StatusTag tone="neutral">Guest</StatusTag>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">
                    {entry.category_name || '—'}
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground sm:table-cell">
                    {entry.gender === 'M' ? 'Male' : entry.gender === 'F' ? 'Female' : '—'}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    {formatFinishTime(entry.finish_time_sec)}
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setPendingDelete(entry)}
                      disabled={deletingId === entry.id}
                      aria-label={`Remove ${entry.runner_name}`}
                    >
                      {deletingId === entry.id ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Trash2 className="size-4 text-muted-foreground" />
                      )}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <div className="px-6 py-10 text-center">
            <span className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-secondary text-secondary-foreground">
              <Trophy aria-hidden="true" className="size-6" />
            </span>
            <p className="font-semibold">No leaderboard results yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Upload a CSV timing file or enter finishers manually to populate the physical run leaderboard.
            </p>
            <Button className="mt-4" onClick={openImportDialog}>
              <Upload />
              Import / Input Results
            </Button>
          </div>
        )}
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="flex max-h-[90vh] flex-col gap-0 p-0 sm:max-w-3xl">
          <DialogHeader className="px-6 pt-6 pb-4">
            <DialogTitle className="text-xl font-semibold">Import / Input Leaderboard Results</DialogTitle>
            <DialogDescription>
              Upload a CSV/TSV file from your timing chip system, paste rows from a spreadsheet, or type finishers manually.
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-4">
            <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'csv' | 'manual')} className="gap-4">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="csv">
                  <FileSpreadsheet className="size-4" />
                  Upload / Paste CSV
                </TabsTrigger>
                <TabsTrigger value="manual">
                  <Plus className="size-4" />
                  Manual Entry
                </TabsTrigger>
              </TabsList>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-muted/60 px-4 py-3">
                <div className="space-y-0.5">
                  <Label htmlFor="import-mode" className="text-sm font-medium">
                    Save mode
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    {importMode === 'replace'
                      ? results.length > 0
                        ? `Deletes the ${results.length} saved ${results.length === 1 ? 'result' : 'results'} and keeps only these rows.`
                        : 'Replaces any existing rankings for this event.'
                      : 'Adds these rows alongside existing rankings.'}
                  </p>
                </div>
                <Select value={importMode} onValueChange={(v) => handleImportModeChange(v as ImportMode)}>
                  <SelectTrigger id="import-mode" className="w-[220px] bg-background">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="replace">Replace existing leaderboard</SelectItem>
                    <SelectItem value="append">Append to existing</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <TabsContent value="csv" className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
                    onChange={handleFileChange}
                    className="hidden"
                    id="leaderboard-csv-file"
                  />
                  <Button type="button" variant="secondary" onClick={() => fileInputRef.current?.click()}>
                    <Upload />
                    Choose CSV / TSV file
                  </Button>
                  <Button type="button" variant="outline" onClick={handleDownloadTemplate}>
                    <Download />
                    Download CSV template
                  </Button>
                  <CsvFormatInfo
                    title="Leaderboard CSV / TSV format"
                    acceptedFormats="Accepted: .csv, .tsv, .txt (or paste from Excel / Google Sheets)"
                    triggerLabel="Leaderboard CSV format information"
                    columns={[
                      {
                        name: 'Runner Name',
                        required: true,
                        description: 'Required unless BIB Number matches a registration.',
                        aliases: ['name', 'full_name', 'runner'],
                      },
                      {
                        name: 'BIB Number',
                        description: 'Auto-links registered runners and backfills missing details.',
                        aliases: ['bib', 'bib_no', 'race_bib'],
                      },
                      {
                        name: 'Rank',
                        description: 'If omitted, rows are auto-ranked by Finish Time.',
                        aliases: ['pos', 'position', 'place'],
                      },
                      {
                        name: 'Finish Time',
                        description: 'HH:MM:SS, MM:SS, or positive seconds.',
                        aliases: ['time', 'chip_time', 'net_time', 'gun_time'],
                      },
                      {
                        name: 'Category',
                        description: 'Matches event race category name when provided.',
                        aliases: ['category_name', 'race_category', 'division'],
                      },
                      {
                        name: 'Gender',
                        description: 'M / F, Male / Female, or Lelaki / Perempuan.',
                        aliases: ['sex'],
                      },
                      {
                        name: 'Distance KM',
                        description: 'Positive distance in kilometres.',
                        aliases: ['distance', 'km'],
                      },
                    ]}
                    notes={[
                      'First row must be column headers.',
                      'Maximum 5,000 rows per import.',
                    ]}
                    example={
                      'Rank,BIB Number,Runner Name,Finish Time,Category,Gender,Distance KM\n' +
                      '1,A001,Ahmad Razak,00:42:15,10K Open,M,10\n' +
                      '2,A002,Siti Nurhaliza,00:45:30,10K Open,F,10'
                    }
                  />
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="leaderboard-csv-paste">Or paste CSV / spreadsheet rows directly</Label>
                  <Textarea
                    id="leaderboard-csv-paste"
                    rows={6}
                    value={csvText}
                    onChange={(e) => {
                      setCsvText(e.target.value)
                      setSubmitError(null)
                    }}
                    placeholder={'Rank,BIB Number,Runner Name,Finish Time,Category,Gender\n1,A001,Ahmad Razak,00:42:15,10K Open,M\n2,A002,Siti Nurhaliza,00:45:30,10K Open,F'}
                    className="font-mono text-xs"
                  />
                  <p className="text-xs text-muted-foreground">
                    If you omit Rank, rows are automatically ranked by Finish Time. Matching BIB numbers auto-link registered runners.
                  </p>
                </div>

                {parsedCsv && parsedCsv.errors.length > 0 && (
                  <div role="alert" className="rounded-2xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                    <div className="flex items-center gap-2 font-medium">
                      <AlertCircle className="size-4 shrink-0" />
                      {parsedCsv.errors.length} validation {parsedCsv.errors.length === 1 ? 'issue' : 'issues'} found
                    </div>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
                      {parsedCsv.errors.slice(0, 10).map((err, idx) => (
                        <li key={`${err.rowNumber}-${idx}`}>
                          Row {err.rowNumber}: {err.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {parsedCsv && parsedCsv.rows.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="flex items-center gap-1.5 font-medium text-foreground">
                        <CheckCircle2 className="size-4 text-success" />
                        Preview: {parsedCsv.rows.length} {parsedCsv.rows.length === 1 ? 'row' : 'rows'} ready
                        {parsedCsv.autoRanked && ' (auto-ranked by finish time)'}
                      </span>
                      {parsedCsv.rows.length > 50 && (
                        <span className="text-xs text-muted-foreground">Showing first 50 rows</span>
                      )}
                    </div>
                    <div className="max-h-60 overflow-auto rounded-2xl border">
                      <Table>
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead className="w-16">Rank</TableHead>
                            <TableHead className="w-24">BIB</TableHead>
                            <TableHead>Runner</TableHead>
                            <TableHead>Category</TableHead>
                            <TableHead>Gender</TableHead>
                            <TableHead className="text-right">Time</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {parsedCsv.rows.slice(0, 50).map((row) => (
                            <TableRow key={`${row.rowNumber}-${row.rank}-${row.runner_name}`}>
                              <TableCell className="tabular-nums">#{row.rank}</TableCell>
                              <TableCell className="font-mono text-xs">{row.bib_number || '—'}</TableCell>
                              <TableCell>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span>{row.runner_name}</span>
                                  {row.matchStatus === 'registered' && <StatusTag tone="success">Matched</StatusTag>}
                                  {row.matchStatus === 'guest' && <StatusTag tone="neutral">Guest</StatusTag>}
                                </div>
                              </TableCell>
                              <TableCell className="text-xs text-muted-foreground">{row.category_name || '—'}</TableCell>
                              <TableCell className="text-xs text-muted-foreground">{row.gender || '—'}</TableCell>
                              <TableCell className="text-right font-medium tabular-nums">
                                {formatFinishTime(row.finish_time_sec)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="manual" className="flex flex-col gap-3">
                <div className="flex flex-col gap-3">
                  {manualRows.map((row, idx) => (
                    <div key={row.key} className="grid gap-2 rounded-2xl border p-3 sm:grid-cols-12 sm:items-end">
                      <div className="sm:col-span-2">
                        <Label htmlFor={`rank-${row.key}`} className="text-xs">Rank</Label>
                        <Input
                          id={`rank-${row.key}`}
                          type="number"
                          min={1}
                          value={row.rank}
                          onChange={(e) => updateManualRow(row.key, { rank: e.target.value, touchedRank: true })}
                          placeholder="1"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <Label htmlFor={`bib-${row.key}`} className="text-xs">BIB</Label>
                        <Input
                          id={`bib-${row.key}`}
                          value={row.bib_number}
                          onChange={(e) => handleManualBibChange(row.key, e.target.value)}
                          placeholder="A001"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <Label htmlFor={`name-${row.key}`} className="text-xs">Runner name</Label>
                        <Input
                          id={`name-${row.key}`}
                          value={row.runner_name}
                          onChange={(e) => updateManualRow(row.key, { runner_name: e.target.value, touchedName: true })}
                          placeholder="Full name"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <Label htmlFor={`time-${row.key}`} className="text-xs">Finish time</Label>
                        <Input
                          id={`time-${row.key}`}
                          value={row.finish_time}
                          onChange={(e) => updateManualRow(row.key, { finish_time: e.target.value })}
                          placeholder="00:42:15"
                        />
                      </div>
                      <div className="sm:col-span-1 flex justify-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => handleRemoveManualRow(row.key)}
                          disabled={manualRows.length === 1}
                          aria-label={`Remove row ${idx + 1}`}
                        >
                          <Trash2 className="size-4 text-muted-foreground" />
                        </Button>
                      </div>
                      <div className="sm:col-span-5">
                        <Label className="text-xs">Category</Label>
                        <Select
                          value={row.category_id || 'none'}
                          onValueChange={(v) =>
                            updateManualRow(row.key, {
                              category_id: v === 'none' ? '' : v,
                              touchedCategory: true,
                            })
                          }
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="Optional category" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">No category</SelectItem>
                            {categories.map((cat) => (
                              <SelectItem key={cat.id} value={cat.id}>{cat.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="sm:col-span-4">
                        <Label className="text-xs">Gender</Label>
                        <Select
                          value={row.gender || 'none'}
                          onValueChange={(v) =>
                            updateManualRow(row.key, {
                              gender: v === 'none' ? '' : v,
                              touchedGender: true,
                            })
                          }
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="Optional" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Unspecified</SelectItem>
                            <SelectItem value="M">Male</SelectItem>
                            <SelectItem value="F">Female</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      {row.registration_id && (
                        <div className="sm:col-span-3 flex items-center sm:justify-end">
                          <StatusTag tone="success">Matched BIB</StatusTag>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                <Button type="button" variant="outline" className="w-fit" onClick={handleAddManualRow}>
                  <Plus />
                  Add runner
                </Button>
              </TabsContent>
            </Tabs>

            {submitError && (
              <p role="alert" className="mt-4 rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {submitError}
              </p>
            )}
          </div>

          <DialogFooter className="border-t px-6 py-4">
            <Button type="button" variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" onClick={handleSave} disabled={saving}>
              {saving && <Loader2 className="animate-spin" />}
              Save leaderboard results
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {pendingDelete?.runner_name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes their saved result from the leaderboard. The other ranks stay the same.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingDelete) void handleDeleteEntry(pendingDelete.id)
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Remove result
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={pendingReplace !== null}
        onOpenChange={(open) => {
          if (!open) setPendingReplace(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace all saved results?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes the {results.length} saved {results.length === 1 ? 'result' : 'results'} for {eventName} and
              saves only the {pendingReplace?.length ?? 0} {pendingReplace?.length === 1 ? 'row' : 'rows'} you entered.
              To keep the saved results, cancel and choose Append to existing.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingReplace) void saveRows(pendingReplace)
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Replace results
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
