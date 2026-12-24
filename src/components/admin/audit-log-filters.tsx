'use client'

import { Calendar as CalendarIcon, Search, X } from "lucide-react"
import { Button } from '@/components/ui/button'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Calendar } from '@/components/ui/calendar'

interface AuditLogFiltersProps {
  onFilterChange: (filters: AuditLogFilters) => void
}

export interface AuditLogFilters {
  search: string
  actionType: string
  startDate: Date | undefined
  endDate: Date | undefined
}

const ACTION_TYPES = [
  { value: 'all', label: 'All actions' },
  { value: 'create', label: 'Create' },
  { value: 'update', label: 'Update' },
  { value: 'delete', label: 'Delete' },
  { value: 'login', label: 'Login' },
  { value: 'approve', label: 'Approve' },
  { value: 'reject', label: 'Reject' },
]

export function AuditLogFilters({ onFilterChange }: AuditLogFiltersProps) {
  const [search, setSearch] = useState('')
  const [actionType, setActionType] = useState('all')
  const [startDate, setStartDate] = useState<Date | undefined>()
  const [endDate, setEndDate] = useState<Date | undefined>()

  const emit = (overrides: Partial<AuditLogFilters>) => {
    onFilterChange({
      search,
      actionType,
      startDate,
      endDate,
      ...overrides,
    })
  }

  const handleReset = () => {
    setSearch('')
    setActionType('all')
    setStartDate(undefined)
    setEndDate(undefined)
    onFilterChange({ search: '', actionType: 'all', startDate: undefined, endDate: undefined })
  }

  const hasFilters = search || actionType !== 'all' || startDate || endDate

  const dates = [
    { label: 'From', value: startDate, set: (d: Date | undefined) => { setStartDate(d); emit({ startDate: d }) } },
    { label: 'To', value: endDate, set: (d: Date | undefined) => { setEndDate(d); emit({ endDate: d }) } },
  ]

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-56 flex-1">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-4 size-[18px] -translate-y-1/2 text-muted-foreground" />
        <Input
          aria-label="Search the audit log"
          placeholder="Search by action, actor, or target…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value)
            emit({ search: e.target.value })
          }}
          className="pl-11"
        />
      </div>

      <Select
        value={actionType}
        onValueChange={(val) => {
          setActionType(val)
          emit({ actionType: val })
        }}
      >
        <SelectTrigger aria-label="Action type" className="w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {ACTION_TYPES.map((t) => (
            <SelectItem key={t.value} value={t.value}>
              {t.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {dates.map(({ label, value, set }) => (
        <Popover key={label}>
          <PopoverTrigger asChild>
            <Button variant={value ? 'secondary' : 'outline'}>
              <CalendarIcon aria-hidden="true" />
              {label}
              {value && ` ${value.toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })}`}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0">
            <Calendar mode="single" selected={value} onSelect={set} />
          </PopoverContent>
        </Popover>
      ))}

      {hasFilters && (
        <Button variant="ghost" onClick={handleReset}>
          <X aria-hidden="true" />
          Clear
        </Button>
      )}
    </div>
  )
}
