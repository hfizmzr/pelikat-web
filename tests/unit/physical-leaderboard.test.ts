import { describe, expect, it } from 'vitest'
import {
  buildPhysicalLeaderboardTemplateCsv,
  formatFinishTime,
  normalizeGender,
  parseCsvText,
  parseFinishTimeToSeconds,
  parsePhysicalLeaderboardCsv,
} from '@/lib/physical-leaderboard'

describe('physical-leaderboard utility', () => {
  it('parses RFC 4180 CSV with BOM, quoted commas, and doubled quotes', () => {
    const csv = '\uFEFFRank,BIB,Name,Time\r\n1,A001,"Tan, Alice ""Ace""",00:42:15\n2,A002,Bob Lee,00:45:00'
    expect(parseCsvText(csv)).toEqual([
      ['Rank', 'BIB', 'Name', 'Time'],
      ['1', 'A001', 'Tan, Alice "Ace"', '00:42:15'],
      ['2', 'A002', 'Bob Lee', '00:45:00'],
    ])
  })

  it('auto-detects tab-delimited spreadsheet paste', () => {
    const tsv = 'Rank\tBIB\tName\tTime\n1\tB001\tAhmad Razak\t41:20'
    expect(parseCsvText(tsv)).toEqual([
      ['Rank', 'BIB', 'Name', 'Time'],
      ['1', 'B001', 'Ahmad Razak', '41:20'],
    ])
  })

  it('parses and formats finish times', () => {
    expect(parseFinishTimeToSeconds('01:02:03')).toBe(3723)
    expect(parseFinishTimeToSeconds('00:42:15.6')).toBe(2536)
    expect(parseFinishTimeToSeconds('42:15')).toBe(2535)
    expect(parseFinishTimeToSeconds('1800')).toBe(1800)
    expect(parseFinishTimeToSeconds('00:00:00')).toBeNull()
    expect(parseFinishTimeToSeconds('01:65:00')).toBeNull()
    expect(parseFinishTimeToSeconds('invalid')).toBeNull()

    expect(formatFinishTime(3723)).toBe('01:02:03')
    expect(formatFinishTime(null)).toBe('—')
  })

  it('normalizes gender aliases', () => {
    expect(normalizeGender('M')).toBe('M')
    expect(normalizeGender('male')).toBe('M')
    expect(normalizeGender('Lelaki')).toBe('M')
    expect(normalizeGender('f')).toBe('F')
    expect(normalizeGender('Female')).toBe('F')
    expect(normalizeGender('Perempuan')).toBe('F')
    expect(normalizeGender('other')).toBeNull()
  })

  it('auto-matches BIBs, backfills metadata, and auto-ranks by finish time when Rank is omitted', () => {
    const csv = [
      'BIB No,Runner Name,Chip Time',
      'A002,,00:50:00',
      'A001,,00:40:15',
      'G999,Guest Runner,00:45:00',
      'X123,Walk-in Finisher,01:00:00',
    ].join('\n')

    const result = parsePhysicalLeaderboardCsv(csv, {
      registrations: [
        {
          id: 'reg-1',
          bib_number: 'A001',
          runner_id: 'run-1',
          full_name: 'Ahmad Razak',
          gender: 'M',
          category_id: 'cat-10k',
          category_name: '10K Open',
        },
        {
          id: 'reg-2',
          bib_number: 'A002',
          runner_id: 'run-2',
          full_name: 'Siti Aminah',
          gender: 'F',
          category_id: 'cat-10k',
          category_name: '10K Open',
        },
        {
          id: 'reg-g',
          bib_number: 'G999',
          runner_id: null,
          full_name: 'Guest Runner',
          gender: null,
          category_id: 'cat-5k',
          category_name: '5K Fun Run',
          is_guest: true,
        },
      ],
      categories: [
        { id: 'cat-10k', name: '10K Open' },
        { id: 'cat-5k', name: '5K Fun Run' },
      ],
    })

    expect(result.errors).toEqual([])
    expect(result.autoRanked).toBe(true)
    expect(result.rows.map((r) => [r.rank, r.bib_number, r.runner_name, r.matchStatus, r.category_id])).toEqual([
      [1, 'A001', 'Ahmad Razak', 'registered', 'cat-10k'],
      [2, 'G999', 'Guest Runner', 'guest', 'cat-5k'],
      [3, 'A002', 'Siti Aminah', 'registered', 'cat-10k'],
      [4, 'X123', 'Walk-in Finisher', 'unmatched', null],
    ])
  })

  it('reports row-level validation errors for bad rank, time, gender, and missing name', () => {
    const csv = [
      'Rank,BIB,Name,Time,Gender,Distance KM',
      '0,A001,Bad Rank,00:40:00,M,10',
      '2,A002,Bad Time,99:99,F,10',
      '3,A003,,00:41:00,M,10',
      '4,A004,Bad Gender,00:42:00,X,10',
      '5,A005,Bad Dist,00:43:00,M,-5',
    ].join('\n')

    const result = parsePhysicalLeaderboardCsv(csv)
    expect(result.rows).toEqual([])
    expect(result.errors).toHaveLength(5)
    expect(result.errors.map((e) => e.rowNumber)).toEqual([2, 3, 4, 5, 6])
  })

  it('builds a CSV template pre-filled from event registrations when available', () => {
    const prefilled = buildPhysicalLeaderboardTemplateCsv([
      {
        id: 'reg-1',
        bib_number: 'A001',
        runner_id: 'run-1',
        full_name: 'Ahmad Razak',
        gender: 'M',
        category_id: 'cat-1',
        category_name: '10K Open',
      },
    ])
    expect(prefilled).toContain('"Rank","BIB Number","Runner Name","Finish Time","Category","Gender","Distance KM"')
    expect(prefilled).toContain('"","A001","Ahmad Razak","","10K Open","M",""')

    const example = buildPhysicalLeaderboardTemplateCsv([])
    expect(example).toContain('"1","A001","Ahmad Razak","00:42:15","10K Open","M","10"')
  })

  it('assigns non-colliding ranks when mixing explicit and unranked rows', () => {
    const csv = [
      'Rank,BIB,Name,Time',
      '1,A001,Explicit One,00:50:00',
      ',A002,Unranked Slow,00:55:00',
      '3,A003,Explicit Three,00:48:00',
      ',A004,Unranked Fast,00:40:00',
    ].join('\n')

    const result = parsePhysicalLeaderboardCsv(csv)
    expect(result.errors).toEqual([])
    expect(result.autoRanked).toBe(true)
    expect(result.rows.map((r) => [r.rank, r.runner_name])).toEqual([
      [1, 'Explicit One'],
      [2, 'Unranked Fast'],
      [3, 'Explicit Three'],
      [4, 'Unranked Slow'],
    ])
  })

  it('rejects out-of-range rank, finish time, and distance values', () => {
    const csv = [
      'Rank,Name,Time,Distance KM',
      '1000001,Huge Rank,00:40:00,10',
      '2,Huge Time,900000,10',
      '3,Huge Distance,00:40:00,10000',
    ].join('\n')

    const result = parsePhysicalLeaderboardCsv(csv)
    expect(result.rows).toEqual([])
    expect(result.errors).toHaveLength(3)
  })

  it('rejects unterminated quoted fields', () => {
    const csv = 'Name,Time\nAlice,00:40:00\n"Bob,00:50:00\nCarol,00:55:00'
    const result = parsePhysicalLeaderboardCsv(csv)
    expect(result.rows).toEqual([])
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].message).toMatch(/unterminated quoted field/i)
  })

  it('allows elapsed minutes >= 60 in MM:SS and rejects sub-unit values that round to 0', () => {
    expect(parseFinishTimeToSeconds('75:20')).toBe(4520)
    expect(parseFinishTimeToSeconds('0.1')).toBeNull()
    expect(parseFinishTimeToSeconds(0.4)).toBeNull()

    const csv = 'Name,Time,Distance KM\nTiny Time,0.1,10\nTiny Dist,00:40:00,0.001'
    const result = parsePhysicalLeaderboardCsv(csv)
    expect(result.rows).toEqual([])
    expect(result.errors).toHaveLength(2)
  })

  it('clears category_id for explicit unmatched category and respects startRank for append mode', () => {
    const csv = 'BIB,Category,Time\nA001,Invited Open,00:40:00\nA002,,00:50:00'
    const result = parsePhysicalLeaderboardCsv(csv, {
      startRank: 11,
      categories: [{ id: 'cat-10k', name: '10K Open' }],
      registrations: [
        {
          id: 'reg-1',
          bib_number: 'A001',
          runner_id: 'run-1',
          full_name: 'Ahmad Razak',
          gender: 'M',
          category_id: 'cat-10k',
          category_name: '10K Open',
        },
        {
          id: 'reg-2',
          bib_number: 'A002',
          runner_id: 'run-2',
          full_name: 'Siti Aminah',
          gender: 'F',
          category_id: 'cat-10k',
          category_name: '10K Open',
        },
      ],
    })

    expect(result.errors).toEqual([])
    expect(result.rows.map((r) => [r.rank, r.category_id, r.category_name])).toEqual([
      [11, null, 'Invited Open'],
      [12, 'cat-10k', '10K Open'],
    ])
  })

  it('flags auto-assigned ranks exceeding MAX_RANK', () => {
    const csv = 'Name,Time\nFirst,00:40:00\nOverflow,00:45:00'
    const result = parsePhysicalLeaderboardCsv(csv, { startRank: 1_000_000 })
    expect(result.rows.map((r) => [r.rank, r.runner_name])).toEqual([[1_000_000, 'First']])
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].message).toMatch(/exceeds maximum allowed rank/i)
  })
})
