import type { ReactNode } from 'react'
import { CheckmarkCircle02Icon, AlertCircleIcon, InformationCircleIcon } from 'hugeicons-react'
import { cn } from '../../utils/cn'

type Tone = 'success' | 'error' | 'info' | 'error-dark'

const styles: Record<Tone, { box: string; icon: string }> = {
  success: {
    box: 'border-transparent bg-success-bg text-success',
    icon: 'text-success',
  },
  error: {
    box: 'border-transparent bg-rose-bg text-rose',
    icon: 'text-rose',
  },
  info: {
    box: 'border border-hair bg-panel text-muted-foreground',
    icon: 'text-muted-foreground',
  },
  'error-dark': { box: 'border-transparent bg-rose-bg text-rose', icon: 'text-rose' },
}

const icons: Record<Tone, typeof CheckmarkCircle02Icon> = {
  success: CheckmarkCircle02Icon,
  error: AlertCircleIcon,
  'error-dark': AlertCircleIcon,
  info: InformationCircleIcon,
}

export function Alert({ tone = 'info', className, children }: { tone?: Tone; className?: string; children: ReactNode }) {
  const Icon = icons[tone]
  const style = styles[tone]
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex items-start gap-2.5 rounded-[16px] px-3.5 py-3 text-sm', style.box, className)}>
      <Icon aria-hidden className={cn('mt-0.5 size-4.5 shrink-0', style.icon)} />
      <div>{children}</div>
    </div>
  )
}
