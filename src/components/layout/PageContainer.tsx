import type { ReactNode } from 'react'
import { cn } from '../../utils/cn'

interface PageContainerProps {
  children: ReactNode
  className?: string
}

/**
 * Uniform page width — single source of truth.
 *
 * Always fills the AppShell board (max-w-5xl). No narrow/wide split:
 * Groups, Home, Trips, Wallet, TripDetail, FindRide, Profile all share
 * the same outer width. Grids collapse inside it (1-col -> 2-col),
 * the outer container never changes.
 */
export function PageContainer({ children, className }: PageContainerProps) {
  return <div className={cn('mx-auto w-full min-w-0 flex-1 max-w-none', className)}>{children}</div>
}
