import { UserGroupIcon } from 'hugeicons-react'
import type { Group } from '../../types'
import { timeAgo } from '../../utils/format'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { RouteIndicator } from '../shared/RouteIndicator'

interface GroupCardProps {
  group: Group
  onJoin?: () => void
  joining?: boolean
  /** Seats the joiner needs (own + others). Join is disabled when fewer remain. */
  neededSeats?: number
}

export function GroupCard({ group, onJoin, joining = false, neededSeats = 1 }: GroupCardProps) {
  const occupied = group.seatsFilled
  const waiting = group.maxSize - occupied
  // Members must see a way back into their own group, not a Join button the
  // server would reject with "already joined".
  const isMember = group.members.some((m) => m.isCurrentUser)
  const hasRoomForNeeded = waiting >= neededSeats
  const joinable = !isMember && group.status === 'WAITING' && waiting > 0 && hasRoomForNeeded
  const showShortBy = !isMember && group.status === 'WAITING' && waiting > 0 && !hasRoomForNeeded

  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <RouteIndicator pickup={group.pickup} destination={group.destination} />
        <GroupStatusMark status={group.status} />
      </div>

      <div className="mt-3 flex items-center gap-2 text-sm text-ink-600 dark:text-slate-400">
        <UserGroupIcon aria-hidden className="size-4 text-ink-400 dark:text-slate-500" />
        <span className="font-medium text-ink-800 dark:text-slate-200">
          {occupied}/{group.maxSize} passengers
        </span>
        <span aria-hidden className="text-ink-300 dark:text-slate-600">
          ·
        </span>
        <span className="text-ink-400 dark:text-slate-500">{timeAgo(group.createdAt)}</span>
      </div>

      <p className="mt-1 text-sm text-ink-500 dark:text-slate-400">
        {group.status === 'WAITING'
          ? `Waiting for ${waiting} more passenger${waiting === 1 ? '' : 's'}`
          : group.status === 'FULL'
            ? group.boughtSeats > 0
              ? 'Full — seats paid for, finding a driver'
              : 'Group is full — ready for a driver'
            : 'Group sent to driver queue'}
      </p>

      {joinable ? (
        <Button
          size="sm"
          fullWidth
          className="mt-3.5"
          onClick={onJoin}
          loading={joining}
          disabled={joining}
        >
          {joining ? 'JOINING…' : 'JOIN GROUP'}
        </Button>
      ) : showShortBy ? (
        <p
          role="note"
          aria-label={`Not enough seats: you need ${neededSeats}, only ${waiting} left`}
          title={`You need ${neededSeats} seats but only ${waiting} ${waiting === 1 ? 'is' : 'are'} left`}
          className="mt-3.5 cursor-not-allowed rounded-xl bg-muted px-4 py-2.5 text-center text-sm font-semibold text-muted-foreground"
        >
          Need {neededSeats} · {waiting} left
        </p>
      ) : (
        isMember && (
          <Button size="sm" fullWidth variant="outline" className="mt-3.5" to={`/groups/${group.id}`}>
            VIEW GROUP — YOU&apos;RE IN
          </Button>
        )
      )}
    </Card>
  )
}

function GroupStatusMark({ status }: { status: Group['status'] }) {
  if (status === 'WAITING') {
    return <Badge tone="amber" dot>Waiting</Badge>
  }
  if (status === 'FULL') {
    return <Badge tone="blue" dot>Full</Badge>
  }
  if (status === 'SEARCHING_DRIVER') {
    return <Badge tone="violet" dot className="animate-pulse">Finding driver</Badge>
  }
  return <Badge tone="ink">Closed</Badge>
}