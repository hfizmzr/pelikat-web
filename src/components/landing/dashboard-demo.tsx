"use client"

import * as Tabs from "@radix-ui/react-tabs"
import { Hash, Landmark, LayoutDashboard, Pause, Play, QrCode, Shirt, Ticket, Users } from "lucide-react"
import { useRef, useState, type ReactNode } from "react"
import { StatusTag } from "@/components/ui/status-tag"
import { cn } from "@/lib/utils"
import { CATEGORIES, FIRST_DAY, GROSS, num, ORDERS, PER_DAY, RACE, rm, RUNNERS, SHIRTS_LEFT, STREAMS } from "./demo-data"
import { Bar } from "./parts"
import { useWhileVisible } from "./use-while-visible"
import styles from "./landing.module.css"

const PAGES = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "runners", label: "Runners", icon: Users },
  { id: "kits", label: "Kit collection", icon: QrCode },
  { id: "merch", label: "Merch", icon: Shirt },
  { id: "finance", label: "Finance", icon: Landmark },
]

const LOG = [
  { bib: "21K-0457", counter: "Counter 3", time: "11:42 am" },
  { bib: "5K-0342", counter: "Counter 2", time: "11:41 am" },
  { bib: "10K-0188", counter: "Counter 1", time: "11:41 am" },
  { bib: "21K-0610", counter: "Counter 3", time: "11:40 am" },
  { bib: "5K-0077", counter: "Counter 2", time: "11:38 am" },
]

const PAYMENTS = [
  { runner: "Nurul Aina", stream: "Entry", amount: 90, date: "25 Dec" },
  { runner: "Lim Wei Jie", stream: "Merch", amount: 35, date: "25 Dec" },
  { runner: "Priya Nair", stream: "Entry", amount: 45, date: "25 Dec" },
  { runner: "Kavitha Raj", stream: "Merch", amount: 55, date: "24 Dec" },
  { runner: "Arif Hakimi", stream: "Entry", amount: 90, date: "24 Dec" },
]

const SHOWN = 5
/** The most rows the Runners page has room for. */
const LIST_ROWS = 11
/** New entries that arrive while someone watches, one for each runner not on screen yet. */
const ARRIVALS = RUNNERS.slice(SHOWN)

function Panel({ title, className, children }: { title?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("overflow-hidden rounded-[16px] bg-card px-4 py-3.5 text-card-foreground @3xl:px-[18px] @3xl:py-4", className)}>
      {title && <p className="text-[15px] font-semibold">{title}</p>}
      {children}
    </div>
  )
}

const teal = "flex flex-col bg-hero text-hero-foreground"
const tealTag = "self-start rounded-full bg-hero-foreground px-3.5 py-2 text-[13px] font-semibold text-hero"
const bigNumber = "text-[32px] leading-tight font-semibold tracking-[-0.035em] tabular-nums"

type Column = { label: string; className?: string }
function DataTable({ columns, rows }: { columns: Column[]; rows: { key: string; fresh?: boolean; cells: ReactNode[] }[] }) {
  return (
    <table className="w-full table-fixed border-collapse text-[13px]">
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.label} scope="col" className={cn("truncate pt-2 pr-2 pb-1.5 text-left text-[12px] font-medium text-muted-foreground", c.className)}>
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className={cn(r.fresh && styles.fresh)}>
            {r.cells.map((cell, i) => (
              <td key={i} className={cn("h-[35px] truncate border-t border-border pr-2 tabular-nums first:font-medium", columns[i].className)}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Overview({ arrived }: { arrived: number }) {
  const extra = (name: string) => ARRIVALS.slice(0, arrived).filter((r) => r.category === name).length
  const categories = [...CATEGORIES].reverse().map((c) => ({ ...c, filled: c.filled + extra(c.name) }))
  const total = categories.reduce((sum, c) => sum + c.filled, 0)
  const days = PER_DAY.map((n, i) => (i === PER_DAY.length - 1 ? n + arrived : n))
  const peak = Math.max(...days)
  const recent = [...ARRIVALS.slice(0, arrived).reverse(), ...RUNNERS.slice(0, SHOWN)].slice(0, SHOWN)

  return (
    <>
      <div className="grid gap-3 @3xl:h-[230px] @3xl:grid-cols-[1.12fr_1fr_1fr]">
        <Panel className={cn(teal, "min-h-[164px]")}>
          <p className="text-lg leading-snug font-semibold tracking-[-0.02em]">{RACE.name}</p>
          <p>{RACE.day} · {RACE.place}</p>
          <p className="mt-auto mb-4 flex items-baseline gap-2 font-semibold">
            <span className="text-[76px] leading-[0.85] font-bold tracking-[-0.05em]">51</span> days to go
          </p>
          <span className={tealTag}>Open event</span>
        </Panel>
        <Panel title="Places filled">
          <p className="flex items-baseline gap-1.5">
            <span className={bigNumber} data-testid="places-filled">{num(total)}</span>
            <span className="text-muted-foreground">of {num(CATEGORIES.reduce((sum, c) => sum + c.places, 0))}</span>
          </p>
          <ul>
            {categories.map((c) => {
              const tight = c.filled / c.places >= 0.9
              return (
                <li key={c.name} className="mt-2.5">
                  <span className="flex justify-between tabular-nums">
                    {c.name}
                    <span className={tight ? "font-semibold text-warning" : "text-muted-foreground"}>
                      {tight ? `${c.places - c.filled} left` : `${c.filled} / ${c.places}`}
                    </span>
                  </span>
                  <Bar value={c.filled / c.places} tone={tight ? "bg-warning" : undefined} />
                </li>
              )
            })}
          </ul>
        </Panel>
        <Panel title="Needs your attention" className="@max-3xl:hidden">
          <ul>
            {[
              { icon: Ticket, title: "6 payments pending", text: "Still at checkout", tone: "bg-attention text-attention-foreground" },
              { icon: Hash, title: "12 runners without a bib", text: "Assign before 1 Feb", tone: "bg-secondary text-secondary-foreground" },
            ].map(({ icon: Icon, title, text, tone }) => (
              <li key={title} className="mt-3.5 flex items-center gap-2.5 leading-snug">
                <span className={cn("grid size-9 shrink-0 place-items-center rounded-[12px]", tone)}>
                  <Icon className="size-[18px]" aria-hidden="true" />
                </span>
                <span>
                  {title}
                  <span className="block text-[12.5px] text-muted-foreground">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <div className="mt-3 grid gap-3 @3xl:h-[266px] @3xl:grid-cols-[1fr_1.25fr]">
        <Panel title="Registrations per day" className="@max-3xl:hidden">
          <div
            role="img"
            aria-label="Sample chart: registrations per day over ten days, highest on the 23rd"
            className="mt-3.5 grid h-[176px] grid-cols-10 items-end gap-1.5 text-center text-[12px] tabular-nums"
          >
            {days.map((n, i) => {
              const today = i === days.length - 1
              return (
                <span key={i} className={cn(today && "font-semibold")}>
                  {n}
                  <span
                    className={cn("my-1 block rounded-[7px] transition-[height] duration-500 motion-reduce:transition-none", today ? "bg-primary" : "bg-chart-5")}
                    style={{ height: Math.round((n / peak) * 114) }}
                  />
                  {FIRST_DAY + i}
                </span>
              )
            })}
          </div>
        </Panel>
        <Panel title="Recent registrations">
          <DataTable
            columns={[
              { label: "Runner", className: "w-[42%]" },
              { label: "Category" },
              { label: "Bib", className: "@max-5xl:hidden" },
              { label: "Payment", className: "w-[76px] pr-0" },
            ]}
            rows={recent.map((r) => ({
              key: r.bib,
              fresh: ARRIVALS.includes(r),
              cells: [r.name, r.category, r.bib, <StatusTag key="s" status="paid" />],
            }))}
          />
        </Panel>
      </div>
    </>
  )
}

function Runners() {
  const [query, setQuery] = useState("")
  const q = query.trim().toLowerCase()
  const found = RUNNERS.filter((r) => `${r.name} ${r.bib}`.toLowerCase().includes(q)).slice(0, LIST_ROWS)
  return (
    <Panel className="h-[508px] @max-3xl:h-[calc(100%-44px)]">
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search name, bib or category"
        aria-label="Search the sample runners"
        className="mb-2 h-11 w-full rounded-full border border-input bg-transparent px-4 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 @3xl:text-sm"
      />
      {found.length ? (
        <DataTable
          columns={[
            { label: "Runner", className: "w-[38%]" },
            { label: "Bib" },
            { label: "Shirt", className: "@max-3xl:hidden" },
            { label: "Payment", className: "w-[76px] pr-0" },
          ]}
          rows={found.map((r) => ({ key: r.bib, cells: [r.name, r.bib, r.shirt, <StatusTag key="s" status="paid" />] }))}
        />
      ) : (
        <p className="py-6 text-center text-muted-foreground">No runner matches that search</p>
      )}
    </Panel>
  )
}

function Kits() {
  return (
    <>
      <div className="grid gap-3 @3xl:h-[124px] @3xl:grid-cols-3">
        {[
          { title: "Collected", value: "1,386", text: "of 2,174 runners" },
          { title: "Remaining", value: "788", text: "across 3 counters" },
          { title: "Missing shirt size", value: "3", text: "runners to message" },
        ].map((s, i) => (
          <Panel key={s.title} title={s.title} className={cn(i > 0 && "@max-3xl:hidden")}>
            <p className={bigNumber}>{s.value}</p>
            <p className="text-muted-foreground">{s.text}</p>
          </Panel>
        ))}
      </div>
      <div className="mt-3 grid gap-3 @3xl:h-[372px] @3xl:grid-cols-[1fr_1.25fr]">
        <Panel title="Shirts left by size">
          <ul>
            {SHIRTS_LEFT.map((s) => (
              <li key={s.size} className="mt-4">
                <span className="flex justify-between tabular-nums">
                  {s.size} <span className="text-muted-foreground">{s.left} of {s.of}</span>
                </span>
                <Bar value={s.left / s.of} />
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Collection log">
          <DataTable
            columns={[{ label: "Bib" }, { label: "Counter" }, { label: "Time" }]}
            rows={LOG.map((l) => ({ key: l.bib, cells: [l.bib, l.counter, l.time] }))}
          />
        </Panel>
      </div>
    </>
  )
}

function Merch() {
  return (
    <Panel title="Orders" className="h-[508px] @max-3xl:h-[calc(100%-44px)]">
      <DataTable
        columns={[
          { label: "Item", className: "w-[34%]" },
          { label: "Size" },
          { label: "Runner", className: "@max-3xl:hidden" },
          { label: "Total" },
          { label: "Status", className: "w-[88px] pr-0" },
        ]}
        rows={ORDERS.map((o, i) => ({
          key: String(i),
          cells: [o.item, o.size, o.runner, rm(o.total), <StatusTag key="s" status={o.status} />],
        }))}
      />
    </Panel>
  )
}

function Finance() {
  return (
    <>
      <div className="grid gap-3 @3xl:h-[230px] @3xl:grid-cols-[1fr_1.4fr]">
        <Panel className={cn(teal, "min-h-[164px]")}>
          <p className="text-lg leading-snug font-semibold tracking-[-0.02em]">Gross revenue</p>
          <p>{RACE.name}</p>
          <p className="mt-auto mb-4 text-[42px] leading-none font-bold tracking-[-0.05em]">{rm(GROSS)}</p>
          <span className={tealTag}>Payout batches</span>
        </Panel>
        <Panel title="Revenue by stream">
          <StreamBars className="mt-4" />
        </Panel>
      </div>
      <Panel title="Recent payments" className="mt-3 @3xl:h-[266px]">
        <DataTable
          columns={[{ label: "Runner", className: "w-[38%]" }, { label: "Stream" }, { label: "Amount" }, { label: "Date", className: "@max-3xl:hidden" }]}
          rows={PAYMENTS.map((p) => ({ key: p.runner, cells: [p.runner, p.stream, rm(p.amount), p.date] }))}
        />
      </Panel>
    </>
  )
}

export function StreamBars({ className }: { className?: string }) {
  return (
    <ul>
      {STREAMS.map((s) => (
        <li key={s.name} className={cn("mt-3", className)}>
          <span className="flex justify-between tabular-nums">
            {s.name} <span className="text-muted-foreground">{rm(s.amount)}</span>
          </span>
          <Bar value={s.amount / GROSS} />
        </li>
      ))}
    </ul>
  )
}

/** The organizer dashboard with sample data. New entries arrive while it is on screen. */
export function DashboardDemo({ className }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [arrived, setArrived] = useState(0)
  const [paused, setPaused] = useState(false)
  const done = arrived >= ARRIVALS.length
  useWhileVisible(ref, 2600, !paused && !done, () => setArrived((n) => Math.min(n + 1, ARRIVALS.length)))

  const screens: Record<string, ReactNode> = {
    overview: <Overview arrived={arrived} />,
    runners: <Runners />,
    kits: <Kits />,
    merch: <Merch />,
    finance: <Finance />,
  }

  return (
    <div
      ref={ref}
      role="group"
      aria-label="Sample organizer dashboard"
      className={cn(styles.app, "@container overflow-hidden rounded-[16px] text-sm leading-[1.4]", className)}
    >
      <Tabs.Root defaultValue="overview" orientation="vertical" className="h-[784px] @3xl:grid @3xl:h-[600px] @3xl:grid-cols-[196px_1fr]">
        <div className="@3xl:px-2.5 @3xl:py-4">
          <p className="px-3 pb-3.5 text-[15px] font-semibold @max-3xl:hidden">
            Pelikat
            <span className="block text-[12.5px] font-normal text-muted-foreground">Kelab Larian Putrajaya</span>
          </p>
          <Tabs.List
            aria-label="Dashboard pages"
            className="flex gap-0.5 [scrollbar-width:none] @max-3xl:overflow-x-auto @max-3xl:p-2.5 @3xl:flex-col"
          >
            {PAGES.map(({ id, label, icon: Icon }) => (
              <Tabs.Trigger
                key={id}
                value={id}
                className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2.5 rounded-full px-3.5 font-medium whitespace-nowrap text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset data-[state=active]:bg-secondary data-[state=active]:font-semibold data-[state=active]:text-secondary-foreground @3xl:px-3"
              >
                <Icon className="size-[18px] @max-3xl:hidden" strokeWidth={1.75} aria-hidden="true" />
                {label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
        </div>
        {PAGES.map(({ id, label }) => (
          <Tabs.Content
            key={id}
            value={id}
            className="overflow-hidden px-3 pb-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset @max-3xl:h-[calc(100%-64px)] @3xl:py-[18px] @3xl:pr-[18px] @3xl:pl-1.5"
          >
            <div className="mx-1 mb-3 flex h-8 items-center justify-between">
              <p className="text-[22px] font-semibold tracking-[-0.02em]">{label}</p>
              {/* Moving content needs a way to stop it */}
              {id === "overview" && !done && (
                <button
                  type="button"
                  onClick={() => setPaused((p) => !p)}
                  className="relative inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium text-muted-foreground outline-none after:absolute after:-inset-1.5 hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:hidden"
                >
                  {paused ? <Play className="size-3.5" aria-hidden="true" /> : <Pause className="size-3.5" aria-hidden="true" />}
                  {paused ? "Play demo" : "Pause demo"}
                </button>
              )}
            </div>
            {screens[id]}
          </Tabs.Content>
        ))}
      </Tabs.Root>
    </div>
  )
}
