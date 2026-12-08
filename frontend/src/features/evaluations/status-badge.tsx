import { LifecycleBadge } from '@/components/shared/lifecycle-badge'
import { Badge } from '@/components/ui/badge'
import { sentenceCase } from '@/lib/sentence-case'
import type { EvaluationStatus } from '@/lib/api/types'

// An evaluation is `published` while its group runs, which reads as "out" rather than "running".
const LABELS: Partial<Record<EvaluationStatus, string>> = { published: 'In progress' }

function evaluationStatusLabel(status: EvaluationStatus): string {
  return LABELS[status] ?? sentenceCase(status)
}

export function EvaluationStatusBadge({ status }: { status: EvaluationStatus }) {
  return <LifecycleBadge status={status} label={evaluationStatusLabel(status)} />
}

export function NewTag() {
  return (
    <Badge variant="new" title="Created in the last 7 days">
      New
    </Badge>
  )
}
