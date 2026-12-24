'use client'

import { StatusTag, statusLabel } from '@/components/ui/status-tag'
import { useState, useEffect, useCallback } from 'react'
import { LoaderCircle, RefreshCw } from "lucide-react"
import { AdminCard, WIDE } from '@/components/admin/admin-card'
import { PageHeader } from '@/components/app/page-header'
import { StatTile } from '@/components/app/stat-tile'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { toast } from 'sonner'

interface ServiceNode {
  name: string
  region: string
  status: 'operational' | 'degraded' | 'unhealthy'
  latency: string
  uptime: string
  details: string
}

interface TelemetryMetrics {
  totalNodes: number
  avgLatency: number
  operationalCount: number
  degradedCount: number
  unhealthyCount: number
  uptime: string
  storageBucketsCount: number
}

export default function AdminNodesPage() {
  const [services, setServices] = useState<ServiceNode[]>([])
  const [metrics, setMetrics] = useState<TelemetryMetrics | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [lastUpdated, setLastUpdated] = useState<string>('')

  const fetchTelemetry = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true)
    try {
      const res = await fetch('/api/admin/telemetry')
      const json = await res.json()
      if (json.success) {
        setServices(json.services)
        setMetrics(json.metrics)
        setLastUpdated(new Date().toLocaleTimeString())
        if (isManual) toast.success('Telemetry probe complete')
      } else {
        toast.error(json.error || 'Failed to probe telemetry')
      }
    } catch {
      toast.error('Network error during telemetry probe')
    } finally {
      setLoading(false)
      if (isManual) setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    fetchTelemetry()
    const interval = setInterval(() => {
      fetchTelemetry()
    }, 30000)
    return () => clearInterval(interval)
  }, [fetchTelemetry])

  const alerts = metrics ? metrics.degradedCount + metrics.unhealthyCount : 0
  const metricCards = [
    { label: 'Services checked', value: metrics ? String(metrics.totalNodes) : '—', unit: '' },
    { label: 'Average latency', value: metrics ? String(metrics.avgLatency) : '—', unit: 'ms' },
    { label: 'Services with problems', value: metrics ? String(alerts) : '—', unit: '' },
  ]

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="System health"
        description={lastUpdated ? `Checked every 30 seconds · last at ${lastUpdated}` : 'Checked every 30 seconds'}
        actions={
          <Button variant="outline" onClick={() => fetchTelemetry(true)} disabled={refreshing}>
            <RefreshCw aria-hidden="true" className={refreshing ? 'animate-spin' : undefined} />
            {refreshing ? 'Checking' : 'Check now'}
          </Button>
        }
      />

      <div className="grid gap-3 md:grid-cols-3">
        {metricCards.map((m) => (
          <StatTile
            key={m.label}
            label={m.label}
            value={m.label === 'Services with problems' && alerts > 0 ? <span className="text-destructive">{m.value}</span> : m.value}
            unit={m.unit}
          />
        ))}
      </div>

      <AdminCard title="Services">
        {loading ? (
          <div role="status" className="flex flex-col items-center gap-2 py-12 text-sm text-muted-foreground">
            <LoaderCircle aria-hidden="true" className="size-6 animate-spin" />
            Checking services
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-6">Service</TableHead>
                <TableHead className={WIDE}>Region</TableHead>
                <TableHead className={WIDE}>Latency</TableHead>
                <TableHead className="@max-3xl:pr-6 @max-3xl:text-right">Status</TableHead>
                <TableHead className={`${WIDE} pr-6`}>Details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {services.map((svc, i) => (
                <TableRow key={i}>
                  <TableCell className="pl-6 whitespace-normal">
                    <p className="font-medium">{svc.name}</p>
                    <p className="text-[13px] wrap-anywhere text-muted-foreground @3xl:hidden">
                      {svc.region} · {svc.latency}
                    </p>
                    <p className="text-[13px] wrap-anywhere text-muted-foreground @3xl:hidden">{svc.details}</p>
                  </TableCell>
                  <TableCell className={`${WIDE} text-muted-foreground`}>{svc.region}</TableCell>
                  <TableCell className={`${WIDE} tabular-nums`}>{svc.latency}</TableCell>
                  <TableCell className="@max-3xl:pr-6 @max-3xl:text-right">
                    <StatusTag tone={svc.status === 'operational' ? 'success' : svc.status === 'degraded' ? 'warning' : 'destructive'}>
                      {statusLabel(svc.status)}
                    </StatusTag>
                  </TableCell>
                  <TableCell className={`${WIDE} pr-6 whitespace-normal text-muted-foreground`}>{svc.details}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </AdminCard>
    </div>
  )
}
