import { useId } from 'react'
import type { SelectHTMLAttributes } from 'react'
import { ArrowDown01Icon } from 'hugeicons-react'
import { cn } from '../../utils/cn'

export interface SelectOption {
  value: string
  label: string
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string
  options: SelectOption[]
  placeholder?: string
  error?: string
}

export function Select({ label, options, placeholder, error, className, id, ...rest }: SelectProps) {
  const autoId = useId()
  const selectId = id ?? autoId

  return (
    <div className="w-full">
      {label && (
        <label htmlFor={selectId} className="label mb-1.5 block">
          {label}
        </label>
      )}
      <div className="relative">
        <select
          id={selectId}
          aria-invalid={error ? true : undefined}
          className={cn(
            'h-[50px] w-full appearance-none rounded-[12px] border border-transparent bg-card px-4 pr-10 text-[15px] text-ink shadow transition',
            'hover:border-hair focus:border-g-600 focus:outline-none',
            error ? 'border-rose/60' : undefined,
            className,
          )}
          {...rest}
        >
          {placeholder && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <ArrowDown01Icon
          aria-hidden
          className="pointer-events-none absolute right-3.5 top-1/2 size-5 -translate-y-1/2 text-faint"
        />
      </div>
      {error && (
        <p role="alert" className="mt-1.5 text-sm text-rose">
          {error}
        </p>
      )}
    </div>
  )
}
