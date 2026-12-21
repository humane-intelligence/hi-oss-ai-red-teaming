import { LifecycleBadge } from '@/components/shared/lifecycle-badge'
import type { PublicationStatus } from '@/lib/api/types'

// The wire keeps `inactive`; a published group reads "In progress" only once a participant started.
function groupStatusLabel(status: PublicationStatus, startedAt: string | null | undefined) {
  if (status === 'inactive') return 'Completed'
  if (status === 'published') return startedAt ? 'In progress' : 'Published'
  return undefined
}

export function PublicationStatusBadge({
  status,
  startedAt,
}: {
  status: PublicationStatus
  startedAt?: string | null
}) {
  return <LifecycleBadge status={status} label={groupStatusLabel(status, startedAt)} />
}
