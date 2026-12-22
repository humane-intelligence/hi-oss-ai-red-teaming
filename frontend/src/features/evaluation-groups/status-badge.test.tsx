import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PublicationStatusBadge } from './status-badge'

describe('PublicationStatusBadge', () => {
  it.each([
    ['published', null, 'Published'],
    ['published', '2026-12-01T09:00:00Z', 'In progress'],
    ['inactive', null, 'Completed'],
    ['approved', null, 'Approved'],
  ] as const)('labels %s (started_at %s) as %s', (status, startedAt, label) => {
    render(<PublicationStatusBadge status={status} startedAt={startedAt} />)
    expect(screen.getByText(label)).toBeInTheDocument()
  })
})
