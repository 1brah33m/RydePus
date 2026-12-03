import type { ReactNode } from 'react'

interface MobileViewportProps {
  children: ReactNode
}

/**
 * Global full-viewport scroll container. Page green (#e9ebe9) behind every
 * screen; content scrolls inside while the sidebar/topbar stay put.
 */
export function MobileViewport({ children }: MobileViewportProps) {
  return (
    <div className="h-dvh w-full overflow-hidden bg-page text-ink">
      <div data-scroll-root="true" className="h-full w-full overflow-y-auto overflow-x-hidden lg:overscroll-contain">{children}</div>
    </div>
  )
}
