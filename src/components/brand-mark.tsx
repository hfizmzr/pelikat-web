import Link from 'next/link'
import { cn } from '@/lib/utils'

/** The Pelikat mark: a flat "P" tile in the brand teal, next to the wordmark. */
export function BrandMark({
  className,
  wordmark = true,
  size = 'default',
}: {
  className?: string
  wordmark?: boolean
  size?: 'default' | 'lg'
}) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <span
        aria-hidden="true"
        className={cn(
          'flex items-center justify-center bg-primary font-medium text-primary-foreground',
          size === 'lg' ? 'size-10 rounded-[14px] text-[20px]' : 'size-7 rounded-lg text-[14px]',
        )}
      >
        P
      </span>
      {wordmark && <span className="text-[16px] font-medium text-foreground">Pelikat</span>}
    </span>
  )
}

/**
 * The mark as a link. Public pages point it at `/`; signed-in areas point it
 * at the role's dashboard (`/organizer`, `/admin`).
 */
export function BrandLink({
  href = '/',
  label = 'Pelikat home',
  className,
  wordmark,
  size,
}: {
  href?: string
  label?: string
  className?: string
  wordmark?: boolean
  size?: 'default' | 'lg'
}) {
  return (
    <Link
      href={href}
      aria-label={label}
      className={cn(
        'inline-flex rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        className,
      )}
    >
      <BrandMark wordmark={wordmark} size={size} />
    </Link>
  )
}
