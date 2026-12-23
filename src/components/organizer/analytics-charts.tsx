'use client'

import { BarChart3, Users, Wallet, type LucideIcon } from "lucide-react"
import { useState, useEffect, type ReactNode } from 'react'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, PieChart, Pie, Cell,
} from 'recharts'
import { AXIS_TICK, ChartTooltip, HOVER_CURSOR, legendText } from '@/components/organizer/chart-parts'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'

interface EventStat {
  name: string
  total: number
  paid: number
  checkedIn: number
  revenue: number
}

interface Demographics {
  gender: { label: string; value: number }[]
  ageGroups: { label: string; value: number }[]
  shirtSizes: { label: string; value: number }[]
}

export interface AnalyticsData {
  eventStats: EventStat[]
  demographics: Demographics
  totalRevenue: number
}

// One accent leads; the rest are neutral steps of the ramp (globals.css --chart-*).
const CHART_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)']
const TAB_LABEL = { overview: 'Overview', revenue: 'Revenue', demographics: 'Demographics' } as const

// True below the `md` breakpoint (768px) — matches the organizer layout's
// sidebar collapse point. Starts false so SSR/hydration render the desktop
// layout, then flips after mount (client-only, no hydration mismatch).
function useIsMobile() {
  const [isMobile, setIsMobile] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const update = () => setIsMobile(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])
  return isMobile
}

// Long event names never fit horizontally on narrow screens — recharts'
// default auto-interval drops the middle ticks, leaving only the first and
// last labels (and orphaning the bars in between). On mobile we render every
// tick rotated, with a truncated label so the rotation doesn't eat the chart.
function useEventNameXAxisProps() {
  const isMobile = useIsMobile()
  const shorten = (max: number) => (value: string) => (value && value.length > max ? `${value.slice(0, max - 1)}…` : value)
  if (!isMobile) return { tickFormatter: shorten(20) }
  return {
    interval: 0 as const,
    angle: -45,
    textAnchor: 'end' as const,
    height: 72,
    tickMargin: 8,
    tickFormatter: shorten(12),
  }
}

export default function OrganizerAnalyticsCharts({ data }: { data: AnalyticsData }) {
  const [activeTab, setActiveTab] = useState<'overview' | 'revenue' | 'demographics'>('overview')
  const eventNameXAxisProps = useEventNameXAxisProps()
  const { eventStats, demographics, totalRevenue } = data

  const hasEvents = eventStats.length > 0
  const hasRegistrations = eventStats.some((e) => e.total > 0)

  const sum = (pick: (event: EventStat) => number) => eventStats.reduce((total, event) => total + pick(event), 0)
  const totalPaid = sum((e) => e.paid)
  const average = (revenue: number, paid: number) => (paid > 0 ? (revenue / paid).toFixed(2) : '0.00')

  return (
    <div className="flex w-full flex-col gap-5">
      <div className="flex h-12 w-fit max-w-full items-center rounded-full bg-card p-1">
        {(['overview', 'revenue', 'demographics'] as const).map(tab => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            aria-pressed={activeTab === tab}
            className="h-10 cursor-pointer rounded-full px-4 text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset aria-pressed:bg-secondary aria-pressed:text-secondary-foreground max-sm:px-3 forced-colors:aria-pressed:outline-2"
          >
            {TAB_LABEL[tab]}
          </button>
        ))}
      </div>

      {activeTab === 'overview' && (
        <>
          <ChartCard title="Event performance" description="Registration trends across your events">
            {hasRegistrations ? (
              <ResponsiveContainer width="100%" height={320}>
                <BarChart data={eventStats} barCategoryGap="20%">
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="name" tick={AXIS_TICK} tickLine={false} axisLine={false} {...eventNameXAxisProps} />
                  <YAxis width={36} tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} />
                  <Tooltip content={<ChartTooltip />} cursor={HOVER_CURSOR} />
                  <Legend wrapperStyle={{ paddingTop: 10 }} formatter={legendText} />
                  <Bar dataKey="total" name="Registered" radius={[4, 4, 0, 0]} fill="var(--chart-5)" />
                  <Bar dataKey="paid" name="Paid" radius={[4, 4, 0, 0]} fill="var(--chart-3)" />
                  <Bar dataKey="checkedIn" name="Checked in" radius={[4, 4, 0, 0]} fill="var(--chart-1)" />
                </BarChart>
              </ResponsiveContainer>
            ) : <NoData icon={BarChart3} message="No registrations yet" />}
          </ChartCard>

          <TableCard title="Event details" description="Registration and revenue per event">
            {hasEvents ? (
              // Columns that do not fit fold into the event cell instead of scrolling sideways.
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-6">Event</TableHead>
                    <TableHead className="hidden text-right @2xl:table-cell">Total</TableHead>
                    <TableHead className="hidden text-right @2xl:table-cell">Paid</TableHead>
                    <TableHead className="hidden text-right @2xl:table-cell">Checked in</TableHead>
                    <TableHead className="pr-6 text-right">Revenue (RM)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {eventStats.map((event) => (
                    <TableRow key={event.name}>
                      <TableCell className="pl-6 whitespace-normal">
                        <p className="font-medium">{event.name}</p>
                        <p className="text-[13px] text-muted-foreground @2xl:hidden">
                          {event.total} total · {event.paid} paid · {event.checkedIn} checked in
                        </p>
                      </TableCell>
                      <TableCell className="hidden text-right tabular-nums @2xl:table-cell">{event.total}</TableCell>
                      <TableCell className="hidden text-right tabular-nums @2xl:table-cell">{event.paid}</TableCell>
                      <TableCell className="hidden text-right tabular-nums @2xl:table-cell">{event.checkedIn}</TableCell>
                      <TableCell className="pr-6 text-right tabular-nums">{event.revenue.toFixed(2)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter className="bg-transparent font-semibold">
                  <TableRow className="hover:bg-transparent">
                    <TableCell className="pl-6 whitespace-normal">
                      Total
                      <p className="text-[13px] font-normal text-muted-foreground @2xl:hidden">
                        {sum((e) => e.total)} total · {totalPaid} paid · {sum((e) => e.checkedIn)} checked in
                      </p>
                    </TableCell>
                    <TableCell className="hidden text-right tabular-nums @2xl:table-cell">{sum((e) => e.total)}</TableCell>
                    <TableCell className="hidden text-right tabular-nums @2xl:table-cell">{totalPaid}</TableCell>
                    <TableCell className="hidden text-right tabular-nums @2xl:table-cell">{sum((e) => e.checkedIn)}</TableCell>
                    <TableCell className="pr-6 text-right tabular-nums">{totalRevenue.toFixed(2)}</TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            ) : <NoData icon={BarChart3} message="No events yet" />}
          </TableCard>
        </>
      )}

      {activeTab === 'revenue' && (
        <>
          <ChartCard title="Revenue breakdown" description="Income from paid registrations">
            {totalRevenue > 0 ? (
              <ResponsiveContainer width="100%" height={320}>
                <BarChart data={eventStats} barCategoryGap="30%">
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="name" tick={AXIS_TICK} tickLine={false} axisLine={false} {...eventNameXAxisProps} />
                  <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={(v) => `RM${v}`} />
                  <Tooltip content={<ChartTooltip />} cursor={HOVER_CURSOR} />
                  <Bar dataKey="revenue" name="Revenue" radius={[4, 4, 0, 0]} fill="var(--chart-1)" />
                </BarChart>
              </ResponsiveContainer>
            ) : <NoData icon={Wallet} message="No revenue yet" />}
          </ChartCard>

          <TableCard title="Revenue details" description="Revenue per event">
            {hasEvents ? (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-6">Event</TableHead>
                    <TableHead className="hidden text-right @2xl:table-cell">Paid registrations</TableHead>
                    <TableHead className="text-right max-@2xl:pr-6">Revenue (RM)</TableHead>
                    <TableHead className="hidden pr-6 text-right @2xl:table-cell">Avg / registration</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {eventStats.map((event) => (
                    <TableRow key={event.name}>
                      <TableCell className="pl-6 whitespace-normal">
                        <p className="font-medium">{event.name}</p>
                        <p className="text-[13px] text-muted-foreground @2xl:hidden">
                          {event.paid} paid · {average(event.revenue, event.paid)} each on average
                        </p>
                      </TableCell>
                      <TableCell className="hidden text-right tabular-nums @2xl:table-cell">{event.paid}</TableCell>
                      <TableCell className="text-right tabular-nums max-@2xl:pr-6">{event.revenue.toFixed(2)}</TableCell>
                      <TableCell className="hidden pr-6 text-right tabular-nums text-muted-foreground @2xl:table-cell">
                        {average(event.revenue, event.paid)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter className="bg-transparent font-semibold">
                  <TableRow className="hover:bg-transparent">
                    <TableCell className="pl-6 whitespace-normal">
                      Total
                      <p className="text-[13px] font-normal text-muted-foreground @2xl:hidden">
                        {totalPaid} paid · {average(totalRevenue, totalPaid)} each on average
                      </p>
                    </TableCell>
                    <TableCell className="hidden text-right tabular-nums @2xl:table-cell">{totalPaid}</TableCell>
                    <TableCell className="text-right tabular-nums max-@2xl:pr-6">{totalRevenue.toFixed(2)}</TableCell>
                    <TableCell className="hidden pr-6 text-right tabular-nums text-muted-foreground @2xl:table-cell">
                      {average(totalRevenue, totalPaid)}
                    </TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            ) : <NoData icon={BarChart3} message="No events yet" />}
          </TableCard>
        </>
      )}

      {activeTab === 'demographics' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <ChartCard title="Gender distribution" description="Runner gender breakdown">
            {demographics.gender.some((g) => g.value > 0) ? (
              <ResponsiveContainer width="100%" height={280}>
                <PieChart>
                  <Pie data={demographics.gender} dataKey="value" nameKey="label" cx="50%" cy="50%" outerRadius={90} innerRadius={60} paddingAngle={4} stroke="none">
                    {demographics.gender.map((entry, index) => <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />)}
                  </Pie>
                  <Tooltip content={<ChartTooltip />} />
                  <Legend formatter={legendText} />
                </PieChart>
              </ResponsiveContainer>
            ) : <NoData icon={Users} message="No gender data available" />}
          </ChartCard>

          <ChartCard title="Age groups" description="Runner age distribution">
            {demographics.ageGroups.some((a) => a.value > 0)
              ? <RunnerCountChart data={demographics.ageGroups} />
              : <NoData icon={Users} message="No age data available" />}
          </ChartCard>

          <ChartCard title="T-shirt sizes" description="Size distribution for event merchandise" className="lg:col-span-2">
            {demographics.shirtSizes.some((s) => s.value > 0)
              ? <RunnerCountChart data={demographics.shirtSizes} />
              : <NoData icon={Users} message="No t-shirt size data available" />}
          </ChartCard>
        </div>
      )}
    </div>
  )
}

function ChartCard({ title, description, className, children }: { title: string; description: string; className?: string; children: ReactNode }) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="text-lg leading-snug">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="max-sm:px-3">{children}</CardContent>
    </Card>
  )
}

function TableCard({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <Card className="@container gap-3 pb-2">
      <CardHeader>
        <CardTitle className="text-lg leading-snug">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      {children}
    </Card>
  )
}

function RunnerCountChart({ data }: { data: { label: string; value: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={280}>
      <BarChart data={data} barCategoryGap="20%">
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
        <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <YAxis width={36} tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} />
        <Tooltip content={<ChartTooltip />} cursor={HOVER_CURSOR} />
        <Bar dataKey="value" name="Runners" radius={[4, 4, 0, 0]} fill="var(--chart-1)" />
      </BarChart>
    </ResponsiveContainer>
  )
}

function NoData({ icon: Icon, message }: { icon: LucideIcon; message: string }) {
  return (
    <div className="flex h-48 flex-col items-center justify-center gap-2 text-muted-foreground">
      <Icon aria-hidden="true" className="size-8" />
      <p className="font-medium">{message}</p>
    </div>
  )
}
