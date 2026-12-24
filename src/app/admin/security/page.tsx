'use client'

import { StatusTag, statusLabel } from '@/components/ui/status-tag'
import { useState, useEffect, useCallback } from 'react'
import type { LucideIcon } from "lucide-react"
import { BadgeCheck, History, LoaderCircle, Lock, LogIn, RefreshCw, Shield } from "lucide-react"
import { AdminCard, WIDE } from '@/components/admin/admin-card'
import { PageHeader } from '@/components/app/page-header'
import { StatTile } from '@/components/app/stat-tile'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { toast } from 'sonner'

interface IAMRole {
  role: string
  scope: string
  count: number | string
  description: string
}

interface SecurityPolicy {
  name: string
  scope: string
  status: string
  icon: LucideIcon
  detail: string
}

// API serves legacy string icon names; map them to Lucide components here.
const API_ICON_MAP: Record<string, LucideIcon> = {
  lock: Lock,
  verified_user: BadgeCheck,
  policy: Shield,
  encrypted: Lock,
  history: History,
  login: LogIn,
}
function resolveApiIcon(icon: LucideIcon | string): LucideIcon {
  if (typeof icon === 'string') return API_ICON_MAP[icon] ?? Shield
  return icon
}

interface SecurityStats {
  totalIdentities: number
  organizersCount: number
  runnersCount: number
  pdpaConsentRate: string
  auditLogsCount: number
}

export default function AdminSecurityPage() {
  const [roles, setRoles] = useState<IAMRole[]>([])
  const [policies, setPolicies] = useState<SecurityPolicy[]>([])
  const [stats, setStats] = useState<SecurityStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const fetchSecurityData = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true)
    try {
      const res = await fetch('/api/admin/security')
      const json = await res.json()
      if (json.success) {
        setRoles(json.iamRoles)
        setPolicies(Array.isArray(json.policies) ? json.policies.map((p: SecurityPolicy) => ({ ...p, icon: resolveApiIcon(p.icon) })) : json.policies)
        setStats(json.stats)
        if (isManual) toast.success('Security audit refreshed')
      } else {
        toast.error(json.error || 'Failed to fetch security posture')
      }
    } catch {
      toast.error('Network error loading security posture')
    } finally {
      setLoading(false)
      if (isManual) setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    fetchSecurityData()
  }, [fetchSecurityData])

  const metricCards = [
    {
      label: 'Accounts',
      value: stats ? stats.totalIdentities.toLocaleString() : '—',
      sub: `${stats?.organizersCount ?? 0} organizers · ${stats?.runnersCount ?? 0} runners`,
    },
    {
      label: 'PDPA consent given',
      value: stats?.pdpaConsentRate || '—',
      sub: 'Runners who agreed to the privacy notice',
    },
    {
      label: 'Audit log entries',
      value: stats ? stats.auditLogsCount.toLocaleString() : '—',
      sub: 'All time',
    },
  ]

  const spinner = (label: string) => (
    <div role="status" className="flex flex-col items-center gap-2 py-12 text-sm text-muted-foreground">
      <LoaderCircle aria-hidden="true" className="size-6 animate-spin" />
      {label}
    </div>
  )

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Security"
        description="Who can access what, and PDPA consent records"
        actions={
          <Button variant="outline" onClick={() => fetchSecurityData(true)} disabled={refreshing}>
            <RefreshCw aria-hidden="true" className={refreshing ? 'animate-spin' : undefined} />
            Re-audit access controls
          </Button>
        }
      />

      <div className="grid gap-3 md:grid-cols-3">
        {metricCards.map((m) => (
          <StatTile key={m.label} label={m.label} value={m.value} hint={m.sub} />
        ))}
      </div>

      <AdminCard title="IAM role access matrix" note="Live identity counts">
        {loading ? (
          spinner('Auditing IAM principals...')
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-6">Role tier</TableHead>
                <TableHead className={WIDE}>Access boundary scope</TableHead>
                <TableHead className="text-right @max-3xl:pr-6">Active principals</TableHead>
                <TableHead className={`${WIDE} pr-6`}>Description</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {roles.map((r) => (
                <TableRow key={r.role}>
                  <TableCell className="pl-6 whitespace-normal">
                    <p className="font-medium">{statusLabel(r.role)}</p>
                    <p className="text-[13px] text-muted-foreground @3xl:hidden">{r.scope}</p>
                    <p className="text-[13px] text-muted-foreground @3xl:hidden">{r.description}</p>
                  </TableCell>
                  <TableCell className={`${WIDE} whitespace-normal text-muted-foreground`}>{r.scope}</TableCell>
                  <TableCell className="text-right align-top font-medium tabular-nums @max-3xl:pr-6 @3xl:align-middle">{r.count}</TableCell>
                  <TableCell className={`${WIDE} pr-6 whitespace-normal text-muted-foreground`}>{r.description}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </AdminCard>

      <AdminCard title="Security policies">
        {loading ? (
          spinner('Verifying compliance policies...')
        ) : (
          <ul className="divide-y px-6">
            {policies.map((p) => (
              <li key={p.name} className="flex flex-col justify-between gap-3 py-4 sm:flex-row sm:items-center">
                <div className="flex items-start gap-3.5">
                  <span
                    aria-hidden="true"
                    className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-secondary text-secondary-foreground"
                  >
                    <p.icon className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium">{p.name}</p>
                    <p className="text-sm wrap-anywhere text-muted-foreground">{p.detail}</p>
                    <p className="text-[13px] text-muted-foreground">Boundary: {p.scope}</p>
                  </div>
                </div>
                <StatusTag tone={p.status === 'enforced' ? 'success' : 'destructive'} className="self-start max-sm:ml-[58px] sm:self-center">
                  {statusLabel(p.status)}
                </StatusTag>
              </li>
            ))}
          </ul>
        )}
      </AdminCard>
    </div>
  )
}
