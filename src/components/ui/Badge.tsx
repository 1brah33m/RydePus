import { cn } from '../../utils/cn'
import type { HTMLAttributes, ReactNode } from 'react'

type Tone = 'amber' | 'teal' | 'blue' | 'violet' | 'green' | 'rose' | 'ink'

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone
  children: ReactNode
  dot?: boolean
}

const toneClasses: Record<Tone, string> = {
  // Status pills only: done = green on green-bg, in-progress = amber on amber-bg,
  // pending/late = rose on rose-bg. Teal/blue/violet collapse onto the green ramp.
  amber: 'pill pill--progress',
  teal: 'pill pill--done',
  blue: 'pill pill--done',
  violet: 'pill pill--done',
  green: 'pill pill--done',
  rose: 'pill pill--pending',
  ink: 'pill bg-panel text-muted-foreground',
}

const dots: Record<Tone, string> = {
  amber: 'bg-amber',
  teal: 'bg-g-700',
  blue: 'bg-g-700',
  violet: 'bg-g-700',
  green: 'bg-g-700',
  rose: 'bg-rose',
  ink: 'bg-faint',
}

export function Badge({ tone = 'ink', dot = false, className, children }: BadgeProps) {
  return (
    <span className={cn(toneClasses[tone], className)}>
      {dot && <span className={cn('size-1.5 rounded-full', dots[tone])} aria-hidden />}
      {children}
    </span>
  )
}
