import { Cancel01Icon } from 'hugeicons-react'
import type { ReactNode } from 'react'
import { cn } from '../../utils/cn'

interface ModalProps {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  panelClassName?: string
}

export function Modal({ open, onClose, title, children, panelClassName }: ModalProps) {
  if (!open) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-g-950/40 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className={cn(
          'max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-[22px] bg-card p-[22px] shadow-xl ring-1 ring-hair sm:my-auto',
          panelClassName,
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="card-title text-ink">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="icon-btn !h-8 !w-8 !shadow-none border border-hair text-muted-foreground hover:text-ink"
          >
            <Cancel01Icon aria-hidden className="size-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
