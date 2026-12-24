import { useEffect, useEffectEvent, type RefObject } from "react"

/**
 * Runs `tick` every `ms` while the element is on screen. Never runs for people
 * who ask their device for less motion.
 */
export function useWhileVisible(ref: RefObject<Element | null>, ms: number, running: boolean, tick: () => void) {
  const onTick = useEffectEvent(tick)

  useEffect(() => {
    const el = ref.current
    if (!running || !el || !("IntersectionObserver" in window)) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

    let timer: ReturnType<typeof setInterval> | undefined
    const io = new IntersectionObserver(
      ([entry]) => {
        clearInterval(timer)
        if (entry.isIntersecting) timer = setInterval(() => onTick(), ms)
      },
      { threshold: 0.25 },
    )
    io.observe(el)
    return () => {
      clearInterval(timer)
      io.disconnect()
    }
  }, [ref, ms, running])
}
