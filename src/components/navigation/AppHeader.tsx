import { useNavigate } from 'react-router-dom'
import { ArrowLeft01Icon } from 'hugeicons-react'
import type { ReactNode } from 'react'

interface AppHeaderProps {
  title: string
  onBack?: () => void
  right?: ReactNode
}

export function AppHeader({ title, onBack, right }: AppHeaderProps) {
  const navigate = useNavigate()

  return (
    <header className="sticky top-0 z-20 h-[50px] w-full rounded-[26px] border border-hair bg-panel/90 px-4 backdrop-blur sm:px-5">
      <div className="mx-auto flex h-full w-full max-w-none items-center gap-2">
        <button
          type="button"
          onClick={onBack ?? (() => navigate(-1))}
          aria-label="Go back"
          className="icon-btn !h-9 !w-9 !shadow-none border border-hair -ml-2 text-muted-foreground transition-colors hover:text-ink"
        >
          <ArrowLeft01Icon aria-hidden className="size-5" />
        </button>
        <h1 className="flex-1 truncate text-base font-medium tracking-tight text-ink">{title}</h1>
        {right}
      </div>
    </header>
  )
}
