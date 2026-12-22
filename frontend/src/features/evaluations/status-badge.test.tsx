import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { EvaluationStatusBadge } from './status-badge'

describe('EvaluationStatusBadge', () => {
  it.each([
    ['published', null, 'Published'],
    ['published', '2026-12-01T09:00:00Z', 'In progress'],
    ['completed', null, 'Completed'],
    ['approved', null, 'Approved'],
  ] as const)('labels %s (group started %s) as %s', (status, groupStartedAt, label) => {
    render(<EvaluationStatusBadge status={status} groupStartedAt={groupStartedAt} />)
    expect(screen.getByText(label)).toBeInTheDocument()
  })
})
