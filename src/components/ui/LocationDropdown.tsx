import { DropdownMenu as DropdownMenuPrimitive } from '@animate-ui/react/primitives/radix-ui'
import { ArrowDown01Icon, Tick02Icon } from 'hugeicons-react'
import { cn } from '../../utils/cn'
import type { SelectOption } from './Select'

interface LocationDropdownProps {
  ariaLabel: string
  placeholder: string
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  /** Returns the 2-letter stop code badge shown in the list. Omit for a plain name list. */
  codeFor?: (value: string) => string
  /** Value that cannot be picked (e.g. the stop chosen in the other field). */
  excludeValue?: string
}

/**
 * Animated location picker built on the Animate UI dropdown primitives.
 * Replaces the native <select> everywhere so the list matches the project
 * tokens (bg-popover / border-border) in light and dark mode — native
 * option popups ignore all theming and render black/blue per the OS.
 */
export function LocationDropdown({
  ariaLabel,
  placeholder,
  value,
  options,
  onChange,
  codeFor,
  excludeValue,
}: LocationDropdownProps) {
  const selected = options.find((o) => o.value === value)

  return (
    <DropdownMenuPrimitive.Root>
      <DropdownMenuPrimitive.Trigger
        aria-label={ariaLabel}
        className="group flex h-9 w-full min-w-0 items-center justify-between gap-2 bg-transparent p-0 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <span
          className={cn(
            'min-w-0 flex-1 truncate',
            selected ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground',
          )}
        >
          {selected ? selected.label : placeholder}
        </span>
        <ArrowDown01Icon
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]:rotate-180"
        />
      </DropdownMenuPrimitive.Trigger>

      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          align="start"
          side="bottom"
          sideOffset={8}
          className="z-50 max-h-72 w-(--radix-dropdown-menu-trigger-width) min-w-60 origin-top overflow-y-auto rounded-2xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl outline-none"
        >
          {options.map((opt) => {
            const active = opt.value === value
            const excluded = excludeValue !== undefined && opt.value === excludeValue
            return (
              <DropdownMenuPrimitive.Item
                key={opt.value}
                disabled={excluded}
                title={excluded ? 'Already chosen in the other field' : undefined}
                onSelect={() => onChange(opt.value)}
                className={cn(
                  'flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 py-2 text-sm outline-none transition-colors',
                  active
                    ? 'bg-accent font-semibold text-accent-foreground'
                    : 'text-foreground hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground',
                  excluded && 'cursor-not-allowed opacity-45 hover:bg-transparent hover:text-foreground',
                )}
              >
                {codeFor ? (
                  <span
                    aria-hidden
                    className="flex h-7 w-10 shrink-0 items-center justify-center rounded-md bg-muted font-mono text-[11px] font-bold tabular-nums text-muted-foreground"
                  >
                    {codeFor(opt.value)}
                  </span>
                ) : null}
                <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                {excluded ? (
                  <span className="shrink-0 text-[11px] font-medium text-muted-foreground">in use</span>
                ) : (
                  active && <Tick02Icon aria-hidden className="size-4 shrink-0" />
                )}
              </DropdownMenuPrimitive.Item>
            )
          })}
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  )
}
