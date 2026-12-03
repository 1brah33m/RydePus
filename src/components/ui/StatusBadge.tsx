import { cn } from '../../utils/cn'
import { Badge } from './Badge'
import type { GroupStatus, TripStatus } from '../../types'

const GROUP_LABELS: Record<GroupStatus, string> = {
  WAITING: 'Waiting',
  FULL: 'Full',
  SEARCHING_DRIVER: 'Finding driver',
  DRIVER_ASSIGNED: 'Driver found',
  DRIVER_ACCEPTED: 'Driver accepted',
  IN_TRIP: 'On the way',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
}

const TRIP_LABELS: Record<TripStatus, string> = {
  PENDING: 'Pending',
  DRIVER_ASSIGNED: 'Driver found',
  DRIVER_ACCEPTED: 'Driver accepted',
  IN_PROGRESS: 'On the way',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
}

// Pills use status colors only: done = green, in-progress = amber, pending/late = rose.
function groupTone(status: GroupStatus): 'amber' | 'green' | 'rose' {
  switch (status) {
    case 'COMPLETED':
      return 'green'
    case 'CANCELLED':
      return 'rose'
    case 'WAITING':
    case 'FULL':
    case 'SEARCHING_DRIVER':
    case 'DRIVER_ASSIGNED':
    case 'DRIVER_ACCEPTED':
    case 'IN_TRIP':
      return 'amber'
  }
}

function tripTone(status: TripStatus): 'amber' | 'green' | 'rose' {
  switch (status) {
    case 'COMPLETED':
      return 'green'
    case 'CANCELLED':
    case 'PENDING':
      return 'rose'
    case 'DRIVER_ASSIGNED':
    case 'DRIVER_ACCEPTED':
    case 'IN_PROGRESS':
      return 'amber'
  }
}

export function GroupStatusBadge({ status, className }: { status: GroupStatus; className?: string }) {
  const searching = status === 'SEARCHING_DRIVER'
  return (
    <Badge tone={groupTone(status)} dot className={cn(searching && 'animate-pulse', className)}>
      {GROUP_LABELS[status]}
    </Badge>
  )
}

export function TripStatusBadge({ status, className }: { status: TripStatus; className?: string }) {
  return (
    <Badge tone={tripTone(status)} dot className={className}>
      {TRIP_LABELS[status]}
    </Badge>
  )
}
