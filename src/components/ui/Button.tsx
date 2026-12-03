import { forwardRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { cn } from '../../utils/cn'
import { Spinner } from './Spinner'

type Variant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger'
type Size = 'sm' | 'md' | 'lg'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  /** Renders the button as a react-router Link when set. */
  to?: string
  loading?: boolean
  fullWidth?: boolean
  children: ReactNode
}

const variantClasses: Record<Variant, string> = {
  primary: 'btn--primary border-0 shadow text-on-dark disabled:opacity-50',
  secondary: 'rounded-full bg-g-100 text-g-950 hover:brightness-105 disabled:opacity-50 shadow-sm',
  outline: 'rounded-full border border-hair bg-card text-ink hover:bg-g-100 disabled:opacity-50 shadow-sm',
  ghost: 'btn--ghost !shadow-none disabled:opacity-50',
  danger: 'rounded-full border border-rose/30 bg-rose-bg text-rose hover:brightness-95 disabled:opacity-50',
}

const sizeClasses: Record<Size, string> = {
  sm: 'min-h-[46px] px-5 py-2 text-sm rounded-full gap-1.5',
  md: 'min-h-[54px] px-[26px] py-2 text-[16px] rounded-full gap-2',
  lg: 'min-h-[54px] px-[26px] py-3 text-[16px] rounded-full gap-2',
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', to, loading = false, fullWidth = false, className, children, disabled, ...rest },
  ref,
) {
  const classes = cn(
    'btn-press inline-flex min-w-0 max-w-full items-center justify-center text-center leading-snug font-medium break-words select-none disabled:pointer-events-none',
    variantClasses[variant],
    sizeClasses[size],
    fullWidth && 'w-full',
    className,
  )

  if (to) {
    return (
      <Link to={to} className={classes} aria-disabled={disabled || loading}>
        {children}
      </Link>
    )
  }

  return (
    <button ref={ref} className={classes} disabled={disabled || loading} {...rest}>
      {loading && <Spinner size="sm" className="text-current" />}
      {children}
    </button>
  )
})
