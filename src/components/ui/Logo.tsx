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
  onDark = false,
}: {
  className?: string
  /** @deprecated ignored. */
  tone?: 'dark' | 'light'
  onDark?: boolean
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'relative inline-flex select-none font-bold leading-none tracking-tighter',
        onDark ? 'text-[#0d3a23]' : 'text-ink',
        className,
      )}
    >
      <span>R</span>
      <span
        className={cn(
          'absolute -top-[0.02em] right-[0.06em] text-[0.42em] font-bold leading-none',
          onDark ? 'text-[#1d7347]' : 'text-g-700',
        )}
      >
        p
      </span>
    </span>
  )
}

/** Rydepus stacked wordmark + icon. Branding is centralized here so it is easy to change. */
export function Logo({
  className,
  iconOnly = false,
  stacked = false,
  onDark = false,
}: LogoProps & { onDark?: boolean }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <span
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-full',
          onDark
            ? 'bg-[#f1f8f3] shadow-[0_8px_24px_-8px_rgba(0,0,0,0.5)] ring-1 ring-white/25'
            : 'bg-g-100',
        )}
      >
        <RMark className="text-xl" onDark={onDark} />
      </span>
      {!iconOnly &&
        (stacked ? (
          <span
            className={cn(
              'flex flex-col text-[22px] font-bold leading-[1.05] tracking-tight',
              onDark ? 'text-white' : 'text-ink',
            )}
          >
            <span>Ryde</span>
            <span className={onDark ? 'text-[#8fe3b0]' : 'text-g-700'}>pus</span>
          </span>
        ) : (
          <span
            className={cn(
              'text-[22px] font-bold tracking-tight',
              onDark ? 'text-white' : 'text-ink',
            )}
          >
            Ryde
            <span className={onDark ? 'text-[#8fe3b0]' : 'text-g-700'}>pus</span>
          </span>
        ))}
    </div>
  )
}
