import { rowsToCsv } from '@/lib/utils'

export type ImportMode = 'replace' | 'append'

export interface PhysicalRegistrationLookup {
  id: string
  bib_number: string | null
  runner_id: string | null
  full_name: string | null
  gender: string | null
  category_id: string | null
  category_name: string | null
  is_guest?: boolean
}

export interface PhysicalCategoryOption {
  id: string
  name: string
}

export interface PhysicalResultInput {
  rank: number
  bib_number: string | null
  runner_name: string
  gender: 'M' | 'F' | null
  finish_time_sec: number | null
  distance_km: number | null
  registration_id: string | null
  runner_id: string | null
  category_id: string | null
  category_name: string | null
}

export interface ParsedPhysicalResultRow extends PhysicalResultInput {
  rowNumber: number
  matchStatus: 'registered' | 'guest' | 'unmatched'
}

export interface CsvRowError {
  rowNumber: number
  message: string
}

export interface ParsePhysicalCsvResult {
  rows: ParsedPhysicalResultRow[]
  errors: CsvRowError[]
  autoRanked: boolean
  detectedColumns: string[]
}

export const MAX_PHYSICAL_IMPORT_ROWS = 5000
export const MAX_CSV_FILE_BYTES = 5 * 1024 * 1024
export const MAX_RANK = 1_000_000
export const MAX_FINISH_TIME_SEC = 864_000
export const MAX_DISTANCE_KM = 9999.99

type CanonicalColumn =
  | 'rank'
  | 'bib_number'
  | 'runner_name'
  | 'finish_time'
  | 'category'
  | 'gender'
  | 'distance_km'

const HEADER_ALIASES: Record<string, CanonicalColumn> = {
  rank: 'rank',
  pos: 'rank',
  position: 'rank',
  place: 'rank',
  no: 'rank',
  overall_rank: 'rank',
  overall: 'rank',

  bib: 'bib_number',
  bib_number: 'bib_number',
  bib_no: 'bib_number',
  race_bib: 'bib_number',
  number: 'bib_number',

  name: 'runner_name',
  runner_name: 'runner_name',
  full_name: 'runner_name',
  runner: 'runner_name',
  participant: 'runner_name',
  athlete: 'runner_name',

  finish_time: 'finish_time',
  time: 'finish_time',
  chip_time: 'finish_time',
  net_time: 'finish_time',
  gun_time: 'finish_time',
  duration: 'finish_time',
  elapsed_time: 'finish_time',
  finish_time_sec: 'finish_time',

  category: 'category',
  category_name: 'category',
  race_category: 'category',
  division: 'category',
  event_category: 'category',

  gender: 'gender',
  sex: 'gender',

  distance: 'distance_km',
  distance_km: 'distance_km',
  km: 'distance_km',
}

function normalizeHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

/**
 * RFC 4180-compatible CSV/TSV parser (no external dependencies).
 * Strips UTF-8 BOM, supports quoted fields with doubled `""`,
 * auto-detects tab-delimited pastes when the header row has tabs and no commas,
 * and flags unterminated quoted fields.
 */
export function parseCsvWithMeta(text: string): { rows: string[][]; unterminatedQuote: boolean } {
  const cleaned = text.replace(/^\uFEFF/, '')
  const firstLine = cleaned.split(/\r?\n/, 1)[0] ?? ''
  const delimiter = firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ','

  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]
    const next = cleaned[i + 1]

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"'
        i += 1
      } else if (ch === '"') {
        inQuotes = false
      } else {
        field += ch
      }
      continue
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(field.trim())
      field = ''
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim())
      if (row.some((cell) => cell.length > 0)) rows.push(row)
      row = []
      field = ''
      i += 1
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim())
      if (row.some((cell) => cell.length > 0)) rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }

  row.push(field.trim())
  if (row.some((cell) => cell.length > 0)) rows.push(row)
  return { rows, unterminatedQuote: inQuotes }
}

export function parseCsvText(text: string): string[][] {
  return parseCsvWithMeta(text).rows
}

/**
 * Parses `HH:MM:SS`, `HH:MM:SS.sss`, `MM:SS` (elapsed minutes may exceed 59),
 * or positive seconds. Returns null for empty, invalid, or values rounding to <= 0.
 */
export function parseFinishTimeToSeconds(raw: string | number | null | undefined): number | null {
  if (raw == null) return null
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null
    const rounded = Math.round(raw)
    return rounded > 0 ? rounded : null
  }

  const trimmed = raw.trim()
  if (!trimmed) return null

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed)
    if (!Number.isFinite(num) || num <= 0) return null
    const rounded = Math.round(num)
    return rounded > 0 ? rounded : null
  }

  const parts = trimmed.split(':')
  if (parts.length === 2) {
    const [mStr, sStr] = parts
    if (!/^\d+$/.test(mStr) || !/^\d+(\.\d+)?$/.test(sStr)) return null
    const minutes = Number(mStr)
    const seconds = Number(sStr)
    if (seconds >= 60) return null
    const total = Math.round(minutes * 60 + seconds)
    return total > 0 ? total : null
  }

  if (parts.length === 3) {
    const [hStr, mStr, sStr] = parts
    if (!/^\d+$/.test(hStr) || !/^\d+$/.test(mStr) || !/^\d+(\.\d+)?$/.test(sStr)) return null
    const hours = Number(hStr)
    const minutes = Number(mStr)
    const seconds = Number(sStr)
    if (minutes >= 60 || seconds >= 60) return null
    const total = Math.round(hours * 3600 + minutes * 60 + seconds)
    return total > 0 ? total : null
  }

  return null
}

/** Formats positive integer seconds as `HH:MM:SS`; returns `—` when absent. */
export function formatFinishTime(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '—'
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':')
}

export function normalizeGender(raw: string | null | undefined): 'M' | 'F' | null {
  if (!raw) return null
  const value = raw.trim().toLowerCase()
  if (!value) return null
  if (value === 'm' || value === 'male' || value === 'men' || value === 'lelaki') return 'M'
  if (value === 'f' || value === 'female' || value === 'women' || value === 'perempuan') return 'F'
  return null
}

export function parsePhysicalLeaderboardCsv(
  text: string,
  options: {
    registrations?: PhysicalRegistrationLookup[]
    categories?: PhysicalCategoryOption[]
    startRank?: number
  } = {}
): ParsePhysicalCsvResult {
  const { rows: matrix, unterminatedQuote } = parseCsvWithMeta(text)
  if (unterminatedQuote) {
    return {
      rows: [],
      errors: [
        {
          rowNumber: Math.max(1, matrix.length),
          message: 'Unterminated quoted field (missing closing "). Check quotes and try again.',
        },
      ],
      autoRanked: false,
      detectedColumns: [],
    }
  }
  if (matrix.length < 2) {
    return {
      rows: [],
      errors: [{ rowNumber: 1, message: 'Provide a header row and at least one result row.' }],
      autoRanked: false,
      detectedColumns: [],
    }
  }

  const headerRow = matrix[0]
  const columnIndex = new Map<CanonicalColumn, number>()
  const detectedColumns: string[] = []

  headerRow.forEach((header, idx) => {
    const normalized = normalizeHeader(header)
    const canonical = HEADER_ALIASES[normalized]
    if (canonical && !columnIndex.has(canonical)) {
      columnIndex.set(canonical, idx)
      detectedColumns.push(canonical)
    }
  })

  if (!columnIndex.has('runner_name') && !columnIndex.has('bib_number')) {
    return {
      rows: [],
      errors: [
        {
          rowNumber: 1,
          message: 'CSV must include at least a "Runner Name" or "BIB Number" column.',
        },
      ],
      autoRanked: false,
      detectedColumns,
    }
  }

  const dataRows = matrix.slice(1)
  if (dataRows.length > MAX_PHYSICAL_IMPORT_ROWS) {
    return {
      rows: [],
      errors: [
        {
          rowNumber: 1,
          message: `Too many rows (${dataRows.length}). Maximum allowed per import is ${MAX_PHYSICAL_IMPORT_ROWS}.`,
        },
      ],
      autoRanked: false,
      detectedColumns,
    }
  }

  const regByBib = new Map<string, PhysicalRegistrationLookup>()
  for (const reg of options.registrations ?? []) {
    const bib = reg.bib_number?.trim().toLowerCase()
    if (bib) regByBib.set(bib, reg)
  }

  const catByName = new Map<string, PhysicalCategoryOption>()
  for (const cat of options.categories ?? []) {
    catByName.set(cat.name.trim().toLowerCase(), cat)
  }

  const getCell = (cells: string[], col: CanonicalColumn) => {
    const idx = columnIndex.get(col)
    return idx == null ? '' : (cells[idx] ?? '').trim()
  }

  const errors: CsvRowError[] = []
  const draftRows: (ParsedPhysicalResultRow & { _explicitRank: boolean; _originalIdx: number })[] = []

  dataRows.forEach((cells, i) => {
    const rowNumber = i + 2
    const rawRank = getCell(cells, 'rank')
    const rawBib = getCell(cells, 'bib_number')
    const rawName = getCell(cells, 'runner_name')
    const rawTime = getCell(cells, 'finish_time')
    const rawCategory = getCell(cells, 'category')
    const rawGender = getCell(cells, 'gender')
    const rawDistance = getCell(cells, 'distance_km')

    const matchedReg = rawBib ? regByBib.get(rawBib.toLowerCase()) : undefined
    const runnerName = rawName || matchedReg?.full_name?.trim() || ''

    let explicitRank: number | null = null
    let hasRankError = false
    if (rawRank) {
      if (/^\d+$/.test(rawRank) && Number(rawRank) > 0 && Number(rawRank) <= MAX_RANK) {
        explicitRank = Number(rawRank)
      } else {
        errors.push({
          rowNumber,
          message: `Invalid rank "${rawRank}". Must be a whole number between 1 and ${MAX_RANK.toLocaleString()}.`,
        })
        hasRankError = true
      }
    }

    let finishTimeSec: number | null = null
    let hasTimeError = false
    if (rawTime) {
      finishTimeSec = parseFinishTimeToSeconds(rawTime)
      if (finishTimeSec == null || finishTimeSec > MAX_FINISH_TIME_SEC) {
        errors.push({
          rowNumber,
          message: `Invalid finish time "${rawTime}". Use HH:MM:SS, MM:SS, or seconds (max 240 hours).`,
        })
        hasTimeError = true
      }
    }

    let distanceKm: number | null = null
    let hasDistanceError = false
    if (rawDistance) {
      const parsedDist = Number(rawDistance)
      const roundedDist = Number.isFinite(parsedDist) ? Math.round(parsedDist * 100) / 100 : NaN
      if (!Number.isFinite(roundedDist) || roundedDist <= 0 || roundedDist > MAX_DISTANCE_KM) {
        errors.push({
          rowNumber,
          message: `Invalid distance "${rawDistance}". Must be between 0.01 and ${MAX_DISTANCE_KM} km.`,
        })
        hasDistanceError = true
      } else {
        distanceKm = roundedDist
      }
    }

    const gender = normalizeGender(rawGender) ?? normalizeGender(matchedReg?.gender)

    if (rawGender && !normalizeGender(rawGender)) {
      errors.push({
        rowNumber,
        message: `Unrecognized gender "${rawGender}". Use M/F or Male/Female.`,
      })
      return
    }

    if (!runnerName) {
      errors.push({
        rowNumber,
        message: rawBib
          ? `Runner name is missing and BIB "${rawBib}" did not match any registration.`
          : 'Runner name is required.',
      })
      return
    }

    if (hasRankError || hasTimeError || hasDistanceError) {
      return
    }

    const matchedCat = rawCategory ? catByName.get(rawCategory.toLowerCase()) : undefined
    const categoryId = rawCategory
      ? (matchedCat?.id ?? null)
      : (matchedReg?.category_id ?? null)
    const categoryName = rawCategory
      ? (matchedCat?.name ?? rawCategory)
      : (matchedReg?.category_name ?? null)

    const matchStatus: ParsedPhysicalResultRow['matchStatus'] = matchedReg
      ? matchedReg.is_guest || !matchedReg.runner_id
        ? 'guest'
        : 'registered'
      : 'unmatched'

    draftRows.push({
      rowNumber,
      rank: explicitRank ?? 0,
      bib_number: rawBib || matchedReg?.bib_number || null,
      runner_name: runnerName,
      gender,
      finish_time_sec: finishTimeSec,
      distance_km: distanceKm,
      registration_id: matchedReg?.id ?? null,
      runner_id: matchedReg?.runner_id ?? null,
      category_id: categoryId,
      category_name: categoryName,
      matchStatus,
      _explicitRank: explicitRank != null,
      _originalIdx: i,
    })
  })

  const explicitRows = draftRows
    .filter((r) => r._explicitRank)
    .sort((a, b) => a.rank - b.rank || a._originalIdx - b._originalIdx)
  const unrankedRows = draftRows
    .filter((r) => !r._explicitRank)
    .sort((a, b) => {
      const aTime = a.finish_time_sec ?? Number.POSITIVE_INFINITY
      const bTime = b.finish_time_sec ?? Number.POSITIVE_INFINITY
      if (aTime !== bTime) return aTime - bTime
      return a._originalIdx - b._originalIdx
    })

  const needsAutoRank = unrankedRows.length > 0
  const rankedUnrankedRows: typeof unrankedRows = []
  if (needsAutoRank) {
    const usedRanks = new Set(explicitRows.map((r) => r.rank))
    let nextRank = Math.max(1, Math.floor(options.startRank ?? 1))
    for (const row of unrankedRows) {
      while (usedRanks.has(nextRank)) nextRank += 1
      if (nextRank > MAX_RANK) {
        errors.push({
          rowNumber: row.rowNumber,
          message: `Auto-assigned rank exceeds maximum allowed rank (${MAX_RANK.toLocaleString()}).`,
        })
        continue
      }
      row.rank = nextRank
      usedRanks.add(nextRank)
      rankedUnrankedRows.push(row)
      nextRank += 1
    }
  }

  const orderedRows = [...explicitRows, ...rankedUnrankedRows].sort(
    (a, b) => a.rank - b.rank || a._originalIdx - b._originalIdx
  )

  const rows: ParsedPhysicalResultRow[] = orderedRows.map((entry) => ({
    rowNumber: entry.rowNumber,
    rank: entry.rank,
    bib_number: entry.bib_number,
    runner_name: entry.runner_name,
    gender: entry.gender,
    finish_time_sec: entry.finish_time_sec,
    distance_km: entry.distance_km,
    registration_id: entry.registration_id,
    runner_id: entry.runner_id,
    category_id: entry.category_id,
    category_name: entry.category_name,
    matchStatus: entry.matchStatus,
  }))

  return {
    rows,
    errors,
    autoRanked: needsAutoRank,
    detectedColumns,
  }
}

export function buildPhysicalLeaderboardTemplateCsv(
  registrations: PhysicalRegistrationLookup[] = []
): string {
  const headers = ['Rank', 'BIB Number', 'Runner Name', 'Finish Time', 'Category', 'Gender', 'Distance KM']
  const withBibs = registrations.filter((r) => r.bib_number || r.full_name)

  if (withBibs.length > 0) {
    return (
      rowsToCsv(
        headers,
        withBibs.map((r) => [
          '',
          r.bib_number ?? '',
          r.full_name ?? '',
          '',
          r.category_name ?? '',
          r.gender ?? '',
          '',
        ])
      ) + '\n'
    )
  }

  return (
    rowsToCsv(headers, [
      [1, 'A001', 'Ahmad Razak', '00:42:15', '10K Open', 'M', 10],
      [2, 'A002', 'Siti Nurhaliza', '00:45:30', '10K Open', 'F', 10],
    ]) + '\n'
  )
}
