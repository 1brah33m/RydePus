import { cn } from '../../utils/cn'

interface LogoProps {
  className?: string
  iconOnly?: boolean
  /** Stack the "Ryde"/"pus" wordmark onto two lines instead of one. */
  stacked?: boolean
  /** @deprecated Fernly is light-only; tone is ignored. */
  tone?: 'dark' | 'light'
}

/**
 * Standalone stylized 'R' mark with a superscript 'p' — the Rydepus brand mark.
 * Rendered as text so it inherits the surrounding font and color system.
 */
export function RMark({
  className,
}: {
  className?: string
  /** @deprecated ignored. */
  tone?: 'dark' | 'light'
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'relative inline-flex select-none font-semibold leading-none tracking-tighter',
        'text-ink',
        className,
      )}
    >
      <span>R</span>
      <span
        className={cn(
          'absolute -top-[0.02em] right-[0.06em] text-[0.42em] font-semibold leading-none',
          'text-g-700',
        )}
      >
        p
      </span>
    </span>
  )
}

/** Rydepus stacked wordmark + icon. Branding is centralized here so it is easy to change. */
export function Logo({ className, iconOnly = false, stacked = false }: LogoProps) {
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-g-100">
        <RMark className="text-lg" />
      </span>
      {!iconOnly &&
        (stacked ? (
          <span className={cn('flex flex-col text-xl font-semibold leading-[1.05] tracking-tight', 'text-ink')}>
            <span>Ryde</span>
            <span className="text-g-700">pus</span>
          </span>
        ) : (
          <span className={cn('text-xl font-semibold tracking-tight', 'text-ink')}>
            Ryde
            <span className="text-g-700">pus</span>
          </span>
        ))}
    </div>
  )
}
