"use client"

import Image from "next/image"
import { useRef, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { StatusTag } from "@/components/ui/status-tag"
import { cn } from "@/lib/utils"
import { CATEGORIES, priceOf, RACE, RUNNERS, rm, type CategoryName } from "./demo-data"
import { Bar } from "./parts"
import { useWhileVisible } from "./use-while-visible"
import styles from "./landing.module.css"

export function Sheet({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn(styles.sheet, "rounded-[16px] bg-card px-[22px] py-5 text-sm leading-[1.4] text-card-foreground", className)}>{children}</div>
}

function Phone({ children }: { children: ReactNode }) {
  return (
    <div className={cn(styles.phone, "mx-auto w-[268px] max-w-full rounded-[36px] p-[7px] text-sm leading-[1.4]")}>
      <div className="flex min-h-[452px] flex-col overflow-hidden rounded-[29px] bg-card text-card-foreground">{children}</div>
    </div>
  )
}

export function EntryDemo() {
  const [picked, setPicked] = useState<CategoryName>("21K")
  const category = CATEGORIES.find((c) => c.name === picked)!
  const left = category.places - category.filled

  return (
    <>
      <Phone>
        <Image src="/images/landing/runners-of-the-vivawest-marathon-2022-during.jpg" alt="" width={1280} height={720} sizes="268px" className="h-[120px] w-full object-cover" />
        <div className="flex flex-1 flex-col p-4">
          <p className="text-xl leading-tight font-semibold tracking-[-0.025em]">{RACE.name}</p>
          <p className="text-[13px] text-muted-foreground">{RACE.day}, {RACE.place}</p>
          <fieldset className="mt-2.5 mb-3.5">
            <legend className="sr-only">Category</legend>
            {CATEGORIES.map((c) => (
              <label
                key={c.name}
                className="mt-1.5 flex min-h-11 cursor-pointer items-center justify-between rounded-[12px] px-3 font-medium inset-ring inset-ring-border has-checked:bg-secondary has-checked:text-secondary-foreground has-checked:inset-ring-2 has-checked:inset-ring-primary has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
              >
                <input
                  type="radio"
                  name="demo-category"
                  value={c.name}
                  checked={c.name === picked}
                  onChange={() => setPicked(c.name)}
                  className="sr-only"
                />
                {c.name}
                <span>{rm(c.price)}</span>
              </label>
            ))}
          </fieldset>
          <span className="mt-auto flex h-[46px] items-center justify-center rounded-full bg-primary font-semibold text-primary-foreground">
            Register, {rm(category.price)}
          </span>
        </div>
      </Phone>
      <Sheet>
        <p className="text-base font-semibold tracking-[-0.015em]">{category.name} places</p>
        <p className="flex items-baseline gap-1.5">
          <span className="text-[32px] leading-tight font-semibold tracking-[-0.035em] tabular-nums">{category.filled}</span>
          <span className="text-muted-foreground">of {category.places} filled</span>
        </p>
        <Bar value={category.filled / category.places} className="mt-3 h-2.5" />
        <p className="mt-3.5 text-muted-foreground">
          {left} places left. Entries close on their own when the category is full.
        </p>
      </Sheet>
    </>
  )
}

// Two payments confirm, then a new entry comes in and confirms too. Five steps
// in under five seconds, then it rests.
const PAY_STEPS = 4
const QUEUE = RUNNERS.slice(3, 9)
const LATE = RUNNERS[9]

export function PaymentDemo({ code }: { code: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [step, setStep] = useState(0)
  useWhileVisible(ref, 1100, step < PAY_STEPS, () => setStep((s) => Math.min(s + 1, PAY_STEPS)))

  const rows = QUEUE.map((r, i) => ({ ...r, paid: i > 1 || (i === 1 ? step >= 1 : step >= 2) }))
  const shown = step >= 3 ? [{ ...LATE, paid: step >= 4 }, ...rows.slice(0, 5)] : rows

  return (
    <>
      <Sheet className="text-center">
        <p className="text-base font-semibold tracking-[-0.015em]">Pay for your entry</p>
        <p className="text-[13px] text-muted-foreground">{RACE.name}, 21K</p>
        <div className="mx-auto mt-3.5 mb-2.5 w-[min(192px,66%)] rounded-lg bg-white p-2 text-black">{code}</div>
        <p className="text-[30px] leading-tight font-semibold tracking-[-0.035em]">RM90.00</p>
        <p className="text-muted-foreground">DuitNow QR, FPX or card</p>
      </Sheet>
      <div ref={ref}>
        <Sheet>
          <p className="text-base font-semibold tracking-[-0.015em]">Payments</p>
          <table className="mt-1.5 w-full table-fixed border-collapse text-[13px]">
            <thead className="text-left text-[12px] text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Runner</th>
                <th scope="col" className="w-[60px] py-1.5 font-medium">Amount</th>
                <th scope="col" className="w-[84px] py-1.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.bib} className={cn(r === shown[0] && step >= 3 && styles.fresh)}>
                  <td className="h-[38px] truncate border-t border-border pr-2 font-medium">{r.name}</td>
                  <td className="border-t border-border tabular-nums">{rm(priceOf(r.category))}</td>
                  <td className="border-t border-border"><StatusTag status={r.paid ? "paid" : "pending"} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Sheet>
      </div>
    </>
  )
}

const KIT = RUNNERS[0]
const SCANS = [
  { booth: "Booth 1", title: KIT.bib, text: `${KIT.name}, shirt ${KIT.shirt}`, action: "Hand over kit", tone: "" },
  { booth: "Booth 1", title: "Kit handed over", text: `${KIT.bib} is now marked at every booth.`, action: "Scan it again at Booth 2", tone: styles.scanOk },
  { booth: "Booth 2", title: "Already collected", text: `${KIT.bib} got a kit at Booth 1. Don't hand over another.`, action: "Start again", tone: styles.scanStop },
]

export function KitDemo({ code }: { code: ReactNode }) {
  const [step, setStep] = useState(0)
  const scan = SCANS[step]
  const refused = step === 2
  const log = [...(step > 0 ? [{ ...KIT, booth: "Booth 1" }] : []), ...RUNNERS.slice(1, 4).map((r, i) => ({ ...r, booth: `Booth ${3 - (i % 2)}` }))]

  return (
    <>
      <Phone>
        <div className={cn("flex flex-1 flex-col p-4 transition-colors duration-200", scan.tone)}>
          <p className="text-[13px]">{scan.booth}</p>
          <div className="my-3 grid aspect-[1.12] place-items-center rounded-[18px] bg-[#0f1a19]">
            <div className="w-[46%] rounded-[10px] bg-white p-2 text-black">{code}</div>
          </div>
          <div aria-live="polite" className="pb-3.5">
            <p className="text-[23px] leading-[1.1] font-semibold tracking-[-0.03em]">{scan.title}</p>
            <p className="mt-1">{scan.text}</p>
          </div>
          <Button
            type="button"
            onClick={() => setStep((s) => (s + 1) % SCANS.length)}
            className="mt-auto h-12 w-full rounded-[12px] bg-[#101a18] px-3 font-semibold text-white hover:bg-[#26312f] dark:inset-ring dark:inset-ring-white/20"
          >
            {scan.action}
          </Button>
        </div>
      </Phone>
      <Sheet>
        <p className="text-base font-semibold tracking-[-0.015em]">Collection log</p>
        <ul className="mt-1.5">
          {log.map((r) => {
            const again = refused && r.bib === KIT.bib
            return (
              <li key={r.bib} className="border-t border-border py-1">
                <div
                  className={cn(
                    "-mx-3 flex justify-between gap-3 rounded-[12px] px-3 py-1.5",
                    r.bib === KIT.bib && (again ? styles.scanStop : styles.fresh),
                  )}
                >
                  <span className="font-medium">
                    {r.bib}
                    <span className={cn("block text-[13px] font-normal", !again && "text-muted-foreground")}>
                      {r.name}, shirt {r.shirt}
                    </span>
                    {again && <span className="block text-[13px]">Scanned again at Booth 2, no kit given</span>}
                  </span>
                  <span className="shrink-0">{r.booth}</span>
                </div>
              </li>
            )
          })}
        </ul>
      </Sheet>
    </>
  )
}

const BIBS = [
  { label: "Bib 79, matched", box: { left: "48.5%", top: "35.6%", width: "6.2%", height: "8.8%" } },
  { label: "159?, needs review", box: { left: "72.6%", top: "30.2%", width: "6%", height: "8.4%" } },
]

export function PhotoDemo() {
  const [picked, setPicked] = useState(0)
  return (
    <div className={styles.photo}>
      <div className={styles.photoCanvas}>
        <Image
          src="/images/landing/omagh-half-marathon-runners-2-geograph-org.jpg"
          width={1280}
          height={960}
          alt="Half marathon runners on a road, two of them with race bibs that can be read"
          sizes="(min-width: 1024px) 880px, 176vw"
          className="size-full"
        />
        {BIBS.map((b, i) => (
          <button
            key={b.label}
            type="button"
            aria-pressed={i === picked}
            onClick={() => setPicked(i)}
            style={b.box}
            className={styles.bibBox}
          >
            <span>{b.label}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
