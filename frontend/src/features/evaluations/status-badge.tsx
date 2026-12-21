import { LifecycleBadge } from '@/components/shared/lifecycle-badge'
import { Badge } from '@/components/ui/badge'
import { sentenceCase } from '@/lib/sentence-case'
import type { EvaluationStatus } from '@/lib/api/types'

// Same words as the group: published reads "In progress" only once a participant started.
function evaluationStatusLabel(
  status: EvaluationStatus,
  groupStartedAt: string | null | undefined,
) {
  if (status === 'published') return groupStartedAt ? 'In progress' : 'Published'
  return sentenceCase(status)
}

export function EvaluationStatusBadge({
  status,
  groupStartedAt,
}: {
  status: EvaluationStatus
  groupStartedAt?: string | null
}) {
  return <LifecycleBadge status={status} label={evaluationStatusLabel(status, groupStartedAt)} />
}

export function NewTag() {
  return (
    <Badge variant="new" title="Created in the last 7 days">
      New
    </Badge>
  )
}
