"use client"

import { useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"

/** Sticky list of the features. The line beside it fills up as each one is read. */
export function FeatureIndex({ items }: { items: { id: string; label: string }[] }) {
  const list = useRef<HTMLUListElement>(null)
  const [current, setCurrent] = useState(0)

  useEffect(() => {
    let frame = 0
    const update = () => {
      frame = 0
      let last = 0
      items.forEach(({ id }, i) => {
        const box = document.getElementById(id)?.getBoundingClientRect()
        if (!box?.height) return
        const read = Math.min(1, Math.max(0, (window.innerHeight * 0.45 - box.top) / box.height))
        if (read > 0) last = i
        const line = list.current?.children[i]?.querySelector<HTMLElement>("[data-line]")
        if (line) line.style.scale = `1 ${read}`
      })
      setCurrent(last)
    }
    const schedule = () => {
      frame ||= requestAnimationFrame(update)
    }
    schedule()
    window.addEventListener("scroll", schedule, { passive: true })
    window.addEventListener("resize", schedule)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("scroll", schedule)
      window.removeEventListener("resize", schedule)
    }
  }, [items])

  return (
    <nav aria-label="Features" className="sticky top-[110px] self-start max-lg:hidden">
      <ul ref={list}>
        {items.map(({ id, label }, i) => (
          <li key={id} className="relative">
            <span className="absolute inset-y-0 left-0 w-0.5 bg-border" />
            <span data-line className="absolute inset-y-0 left-0 w-0.5 origin-top scale-y-0 bg-primary" />
            <a
              href={`#${id}`}
              aria-current={i === current ? "true" : undefined}
              className={cn(
                "flex min-h-11 items-center rounded-r-lg pl-[18px] outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
                i === current ? "font-semibold" : "font-medium text-muted-foreground",
              )}
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
