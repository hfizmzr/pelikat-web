import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"
import styles from "./landing.module.css"

/** Page width and side margins, shared by every section. */
export function Container({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("mx-auto w-full max-w-[1240px] px-[clamp(18px,3.4vw,40px)]", className)} {...props} />
}

/** Section heading: the point in ink, the explanation after it in grey. */
export function SectionTitle({ className, more, children, ...props }: ComponentProps<"h2"> & { more?: string }) {
  return (
    <h2
      className={cn("text-[clamp(28px,3.1vw,42px)] leading-[1.14] font-semibold tracking-[-0.035em] text-pretty", className)}
      {...props}
    >
      {children}
      {more && <span className={styles.quiet}> {more}</span>}
    </h2>
  )
}

export const sectionSpace = "scroll-mt-16 py-[clamp(88px,10vw,148px)]"
/** The landing page's own button shape; colours and states stay the app's. */
export const buttonShape = "h-12 rounded-[12px] px-4 text-[15px] font-semibold sm:px-5"

export function Bar({ value, tone = "bg-primary", className }: { value: number; tone?: string; className?: string }) {
  return (
    <span className={cn("mt-1.5 block h-1.5 overflow-hidden rounded-full bg-accent", className)} aria-hidden="true">
      <span
        className={cn("block h-full rounded-full transition-[width] duration-700 motion-reduce:transition-none", tone)}
        style={{ width: `${Math.min(value, 1) * 100}%` }}
      />
    </span>
  )
}
