import { createClient } from '@/lib/supabase/server'
import { countAllRegistrationsForAdmin } from '@/lib/supabase/admin-counts'
import Link from 'next/link'
import { StorageUsage } from '@/components/admin/storage-usage'
import { HealthMonitor } from '@/components/admin/health-monitor'
import { AdminCard } from '@/components/admin/admin-card'
import { PageHeader } from '@/components/app/page-header'
import { StatTile } from '@/components/app/stat-tile'
import { Button } from '@/components/ui/button'
import { StatusTag } from '@/components/ui/status-tag'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { getInitials } from '@/lib/utils'
import { ArrowRight } from 'lucide-react'

export default async function AdminDashboard() {
  const supabase = await createClient()

  const [
    { count: organizersCount },
    { count: activeOrganizersCount },
    { count: eventsCount },
    registrationsCount,
    { data: recentAuditLogs },
    { data: recentOrganizers },
    { data: platformSettings },
  ] = await Promise.all([
    supabase.from('organizers').select('id', { count: 'exact', head: true }),
    supabase
      .from('organizers')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true),
    supabase.from('events').select('id', { count: 'exact', head: true }),
    // No admin RLS read on registrations (by design): counted via the
    // service role behind a server-side admin check, like the admin API.
    countAllRegistrationsForAdmin(supabase),
    supabase
      .from('audit_log')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(8),
    supabase
      .from('organizers')
      .select('id, name, slug, contact_email, is_active, rejected_at')
      .order('created_at', { ascending: false })
      .limit(5),
    supabase.from('platform_settings').select('*'),
  ])

  // Extract live platform settings
  const settingsMap: Record<string, boolean> = {}
  for (const row of platformSettings || []) {
    settingsMap[row.key] = Boolean(row.value)
  }
  const flagVirtualRun = settingsMap.feature_virtual_run ?? true
  const flagPhotoAi = settingsMap.feature_photo_ai ?? true
  const flagRepc = settingsMap.feature_repc_collection ?? true
  const flagMaintenance = settingsMap.maintenance_mode ?? false

  // ── KPI stat cards ───────────────────────────────────────────────────────
  const kpiCards = [
    {
      label: 'Active organizers',
      value: (activeOrganizersCount ?? 0).toLocaleString(),
      sub: `${(organizersCount ?? 0).toLocaleString()} registered in total`,
    },
    {
      label: 'Registrations',
      value: (registrationsCount ?? 0).toLocaleString(),
      sub: 'All time, across every event',
    },
    {
      label: 'Events',
      value: (eventsCount ?? 0).toLocaleString(),
      sub: 'All time',
    },
  ]

  const flags = [
    { name: 'AI race photo indexing', desc: 'Runner bib recognition engine', on: flagPhotoAi },
    { name: 'Virtual run GPS tracking', desc: 'Continuous distance & pace tracking', on: flagVirtualRun },
    { name: 'REPC race pack check-in', desc: 'QR & barcode contactless distribution', on: flagRepc },
  ]

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Overview" description={`Across ${activeOrganizersCount ?? 0} active organizers`} />

      <div className="grid gap-3 md:grid-cols-3">
        {kpiCards.map((card) => (
          <StatTile key={card.label} label={card.label} value={card.value} hint={card.sub} />
        ))}
      </div>

      <AdminCard
        title="Organizers"
        note={`Showing the newest ${recentOrganizers?.length ?? 0} of ${organizersCount ?? 0}`}
        action={
          <Button asChild variant="outline">
            <Link href="/admin/organizers">
              View all organizers
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        }
      >
        {!recentOrganizers || recentOrganizers.length === 0 ? (
          <p className="px-6 pt-4 pb-8 text-center text-muted-foreground">No organizers yet</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-6">Organization</TableHead>
                <TableHead className="hidden @3xl:table-cell">Contact</TableHead>
                <TableHead className="pr-6 text-right">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {recentOrganizers.map((org) => (
                <TableRow key={org.id}>
                  <TableCell className="pl-6 whitespace-normal">
                    <div className="flex items-center gap-3">
                      <span
                        aria-hidden="true"
                        className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-[13px] font-semibold text-secondary-foreground"
                      >
                        {getInitials(org.name)}
                      </span>
                      <div className="min-w-0">
                        <p className="font-medium wrap-anywhere">{org.name}</p>
                        <p className="text-[13px] wrap-anywhere text-muted-foreground">@{org.slug}</p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground @3xl:table-cell">{org.contact_email || '—'}</TableCell>
                  <TableCell className="pr-6 text-right">
                    <StatusTag status={org.is_active ? 'active' : org.rejected_at ? 'rejected' : 'inactive'} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </AdminCard>

      <div className="grid items-start gap-5 xl:grid-cols-12">
        <AdminCard
          title="Recent audit log"
          className="xl:col-span-7"
          action={
            <Button asChild variant="outline">
              <Link href="/admin/audit-logs">
                View ledger
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          }
        >
          {recentAuditLogs && recentAuditLogs.length > 0 ? (
            <ul className="divide-y px-6">
              {recentAuditLogs.map((log) => (
                <li key={log.id} className="flex items-baseline gap-4 py-3 text-sm">
                  <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">
                    {new Date(log.created_at).toLocaleTimeString('en-MY', {
                      timeZone: 'Asia/Kuala_Lumpur',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                  <span className="min-w-0 font-medium wrap-anywhere first-letter:uppercase">{log.action?.replace(/_/g, ' ')}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-6 pt-4 pb-8 text-center text-muted-foreground">No recent audit activity</p>
          )}
        </AdminCard>

        <div className="flex flex-col gap-5 xl:col-span-5">
          <AdminCard
            title="Feature flags"
            action={
              <Button asChild variant="outline">
                <Link href="/admin/settings">Configure</Link>
              </Button>
            }
          >
            <ul className="divide-y px-6">
              {flags.map((flag) => (
                <li key={flag.name} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{flag.name}</p>
                    <p className="text-[13px] text-muted-foreground">{flag.desc}</p>
                  </div>
                  <StatusTag tone={flag.on ? 'success' : 'neutral'}>{flag.on ? 'On' : 'Off'}</StatusTag>
                </li>
              ))}
              <li className="flex items-center justify-between gap-4 py-3">
                <p className="text-sm font-medium">Maintenance mode</p>
                <StatusTag tone={flagMaintenance ? 'destructive' : 'neutral'}>{flagMaintenance ? 'On' : 'Off'}</StatusTag>
              </li>
            </ul>
          </AdminCard>

          <StorageUsage />
          <HealthMonitor />
        </div>
      </div>
    </div>
  )
}
