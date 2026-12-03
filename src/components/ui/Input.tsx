import { useId } from 'react'
import type { InputHTMLAttributes, ReactNode } from 'react'
import { cn } from '../../utils/cn'

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  error?: string
  hint?: string
  leadingIcon?: ReactNode
  /** @deprecated Fernly is light-only; tone is ignored. */
  tone?: 'light' | 'dark'
}

export function Input({ label, error, hint, leadingIcon, className, id, ...rest }: InputProps) {
  const autoId = useId()
  const inputId = id ?? autoId
  const describedBy = error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined

  return (
    <div className="w-full">
      {label && (
        <label htmlFor={inputId} className="label mb-1.5 block">
          {label}
        </label>
      )}
      <div className="relative">
        {leadingIcon && (
          <span className="pointer-events-none absolute inset-y-0 left-[18px] flex items-center text-faint">
            {leadingIcon}
          </span>
        )}
        <input
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(
            'h-[50px] w-full rounded-[12px] border border-transparent bg-card px-4 text-[15px] text-ink shadow transition placeholder:text-faint',
            'hover:border-hair focus:border-g-600 focus:outline-none',
            leadingIcon ? 'pl-11' : undefined,
            error ? 'border-rose/60' : undefined,
            className,
          )}
          {...rest}
        />
      </div>
      {error ? (
        <p id={`${inputId}-error`} role="alert" className="animate-ryde-shake mt-1.5 text-sm text-rose">
          {error}
        </p>
      ) : hint ? (
        <p id={`${inputId}-hint`} className="mt-1.5 text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  )
}
