'use client'

import { useState, useEffect, useRef } from 'react'
import { HeartPulse, Loader2, RefreshCw } from "lucide-react"

interface HealthCheck {
  status: 'healthy' | 'degraded' | 'unhealthy'
  message: string
}

interface HealthResponse {
  status: 'healthy' | 'degraded' | 'unhealthy'
  timestamp: string
  checks: Record<string, HealthCheck>
}

function StatusChip({ status }: { status: string }) {
  const map: Record<string, { label: string; color: string; dot: string }> = {
    healthy:   { label: 'Healthy',   color: 'text-success bg-success/10 border-success/20', dot: 'bg-success' },
    degraded:  { label: 'Degraded',  color: 'text-destructive bg-destructive/10 border-destructive/30 dark:border-destructive/20', dot: 'bg-destructive' },
    unhealthy: { label: 'Unhealthy', color: 'text-destructive bg-destructive/15 border-destructive/30 dark:border-destructive/20', dot: 'bg-destructive animate-pulse' },
  }
  const cfg = map[status] ?? { label: 'Unknown', color: 'text-muted-foreground bg-muted-foreground/10 border-muted-foreground/20', dot: 'bg-muted-foreground' }
  return (
    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 border ${cfg.color} font-inter`}>
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  )
}

export function HealthMonitor() {
  const [loading, setLoading] = useState(true)
  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const requestIdRef = useRef(0)

  const fetchHealth = async () => {
    const reqId = ++requestIdRef.current
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/health')
      if (reqId !== requestIdRef.current) return
      if (res.ok) {
        const data = await res.json()
        if (reqId !== requestIdRef.current) return
        setHealth(data)
        setError(null)
      } else {
        setHealth(null)
        setError(
          res.status === 401 || res.status === 403
            ? 'Admin authorization required to check system health.'
            : 'Unable to fetch health status.'
        )
      }
    } catch {
      if (reqId !== requestIdRef.current) return
      setHealth(null)
      setError('Unable to fetch health status.')
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    fetchHealth()
    return () => controller.abort()
  }, [])

  return (
    <div className="rounded-xl bg-card p-5 border border-border/30 flex flex-col gap-4 font-inter">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <HeartPulse className="text-primary size-[20px]" />
          <h3 className="font-medium text-foreground text-[15px] font-jakarta">System health</h3>
        </div>
        <button
          onClick={fetchHealth}
          className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-card hover:bg-accent text-muted-foreground text-[12px] transition-colors border border-border/30"
        >
          <RefreshCw className="size-[16px]" />
          Refresh
        </button>
      </div>

      {/* Overall status */}
      {health && (
        <div className="flex items-center justify-between py-2 border-b border-border/30">
          <span className="text-[12px] text-muted-foreground">Overall status</span>
          <StatusChip status={health.status} />
        </div>
      )}

      {/* Checks list */}
      {loading ? (
        <div className="flex items-center justify-center py-6">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      ) : error ? (
        <p role="alert" className="text-[13px] text-destructive py-4 text-center">{error}</p>
      ) : health && Object.entries(health.checks).length > 0 ? (
        <div className="flex flex-col gap-2">
          {Object.entries(health.checks).map(([service, check]) => (
            <div
              key={service}
              className="flex items-center justify-between rounded-lg bg-card border border-border/20 p-3"
            >
              <div>
                <p className="text-[13px] font-medium text-foreground capitalize font-inter">{service}</p>
                <p className="text-[11px] text-muted-foreground font-inter">{check.message}</p>
              </div>
              <StatusChip status={check.status} />
            </div>
          ))}
          <p className="text-[11px] text-muted-foreground font-mono pt-1">
            Last checked: {new Date(health.timestamp).toLocaleString()}
          </p>
        </div>
      ) : (
        <p className="text-[13px] text-muted-foreground py-4 text-center">Unable to fetch health status</p>
      )}
    </div>
  )
}
