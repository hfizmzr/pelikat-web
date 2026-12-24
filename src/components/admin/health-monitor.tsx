'use client'

import { useState, useEffect, useRef } from 'react'
import { LoaderCircle, RefreshCw } from "lucide-react"
import { AdminCard } from '@/components/admin/admin-card'
import { Button } from '@/components/ui/button'
import { StatusTag } from '@/components/ui/status-tag'

interface HealthCheck {
  status: 'healthy' | 'degraded' | 'unhealthy'
  message: string
}

interface HealthResponse {
  status: 'healthy' | 'degraded' | 'unhealthy'
  timestamp: string
  checks: Record<string, HealthCheck>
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
    fetchHealth()
    return () => {
      requestIdRef.current += 1
    }
  }, [])

  return (
    <AdminCard
      title="System health"
      action={
        <Button variant="outline" onClick={fetchHealth}>
          <RefreshCw aria-hidden="true" />
          Refresh
        </Button>
      }
    >
      {loading ? (
        <LoaderCircle aria-label="Checking" className="mx-auto my-6 size-6 animate-spin text-muted-foreground" />
      ) : error ? (
        <p role="alert" className="px-6 py-4 text-center text-sm text-destructive">{error}</p>
      ) : health && Object.entries(health.checks).length > 0 ? (
        <>
          <ul className="divide-y px-6">
            <li className="flex items-center justify-between gap-4 py-3">
              <p className="text-sm font-medium">Overall status</p>
              <StatusTag status={health.status} />
            </li>
            {Object.entries(health.checks).map(([service, check]) => (
              <li key={service} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium first-letter:uppercase">{service}</p>
                  <p className="text-[13px] wrap-anywhere text-muted-foreground">{check.message}</p>
                </div>
                <StatusTag status={check.status} />
              </li>
            ))}
          </ul>
          <p className="px-6 pb-3 text-[13px] text-muted-foreground">
            Last checked: {new Date(health.timestamp).toLocaleString()}
          </p>
        </>
      ) : (
        <p className="px-6 py-4 text-center text-sm text-muted-foreground">Unable to fetch health status</p>
      )}
    </AdminCard>
  )
}
