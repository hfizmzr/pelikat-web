import { QrCode } from 'lucide-react'

/** The dark area the camera picture sits in, on every scanner. */
export const VIEWFINDER_CLASS = 'overflow-hidden rounded-3xl bg-[#0f2624] text-[#e6f5f2]'

/** Stand-in for the camera picture while the camera is off. */
export function ScanFrame() {
  return (
    <div aria-hidden="true" className="relative flex size-44 items-center justify-center">
      <svg viewBox="0 0 196 196" fill="none" stroke="#5adacf" strokeWidth="6" strokeLinecap="round" className="absolute inset-0 size-full">
        <path d="M4 52V28A24 24 0 0 1 28 4H52M144 4H168A24 24 0 0 1 192 28V52M192 144V168A24 24 0 0 1 168 192H144M52 192H28A24 24 0 0 1 4 168V144" />
      </svg>
      <QrCode className="size-14" strokeWidth={1.5} />
    </div>
  )
}
