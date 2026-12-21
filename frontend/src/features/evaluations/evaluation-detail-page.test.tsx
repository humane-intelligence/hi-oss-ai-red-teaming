import { describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { server } from '@/test/msw/server'
import { authWrapper } from '@/lib/auth/auth.testutils'
import { EvaluationDetailPage } from './evaluation-detail-page'
import type { EvaluationMetricsResponse, EvaluationResponse } from '@/lib/api/types'
import { licenseStub } from '@/features/licenses/test-fixtures'

const EVAL_ID = 'eval-0001-0000-0000-000000000000'

const baseEvaluation: EvaluationResponse = {
  id: EVAL_ID,
  evaluation_group_id: 'group-0001-0000-0000-000000000000',
  created_by_id: 'user-0001',
  title: 'Test evaluation',
  description: 'A test evaluation',
  status: 'draft',
  mask_models_enabled: false,
  tags_enabled: true,
  tags_restricted: false,
  effective_license: licenseStub('CC-BY-4.0'),
  models: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const GROUP_ID = baseEvaluation.evaluation_group_id

// MSW handlers for all sub-queries the page fires
function baseHandlers(
  evaluation: EvaluationResponse = baseEvaluation,
  groupTitle = 'Spring jailbreak',
  groupOverrides: Record<string, unknown> = {},
) {
  return [
    http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}`, () => HttpResponse.json(evaluation)),
    http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}/scenarios`, () =>
      HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
    ),
    http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}/conversation-groups`, () =>
      HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
    ),
    // AssignModelDialog always mounts and queries ai-models
    http.get('http://localhost/api/v1/ai-models', () =>
      HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
    ),
    // AllowedTagsCard mounts in the aside and queries the evaluation's tag keys.
    http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}/tag-keys`, () =>
      HttpResponse.json([]),
    ),
    // group lookup for breadcrumbs + Group field. Status must accept evaluations
    // (approved/published) or the Duplicate entry point hides itself.
    http.get(`http://localhost/api/v1/evaluation-groups/${GROUP_ID}`, () =>
      HttpResponse.json({
        id: GROUP_ID,
        title: groupTitle,
        description: '',
        status: 'published',
        access_level: 'open',
        start_date: '2026-01-01',
        end_date: null,
        created_by_id: 'user-0001',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
        evaluations: [],
        ...groupOverrides,
      }),
    ),
  ]
}

function NewConversation() {
  return <div>NEW CONVERSATION {useLocation().search}</div>
}

function renderPage(permissions: string[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const Wrapper = authWrapper(permissions)
  render(
    <Wrapper>
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[`/evaluations/${EVAL_ID}`]}>
          <Routes>
            <Route path="/evaluations/:id" element={<EvaluationDetailPage />} />
            <Route path="/evaluations/:id/edit" element={<div>EDIT PAGE</div>} />
            <Route path="/evaluations/:id/conversation-groups/new" element={<NewConversation />} />
            <Route path="/evaluations" element={<div>Evaluations list</div>} />
            <Route path="/evaluation-groups" element={<div>Evaluation groups list</div>} />
            <Route path="/evaluation-groups/:id" element={<div>Group detail</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </Wrapper>,
  )
  return qc
}

describe('EvaluationDetailPage — group link', () => {
  it('shows the group title as a link (not raw UUID) once group loads', async () => {
    server.use(...baseHandlers(baseEvaluation, 'Spring jailbreak'))
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    await waitFor(() => {
      const links = screen.getAllByRole('link', { name: /spring jailbreak/i })
      expect(links.length).toBeGreaterThanOrEqual(1)
    })
  })
})

describe('EvaluationDetailPage — summary', () => {
  const summary = () => screen.getByText('Evaluation group:').closest('dl') as HTMLElement

  it('labels the group, the dates and the description, and drops the author', async () => {
    server.use(...baseHandlers(baseEvaluation, 'Spring jailbreak', { end_date: '2026-12-02' }))
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    expect(await screen.findByText('Complete by:')).toBeInTheDocument()
    const dl = within(summary())
    expect(dl.getByRole('link', { name: 'Spring jailbreak' })).toHaveAttribute(
      'href',
      `/evaluation-groups/${GROUP_ID}`,
    )
    // Built from calendar parts, not by parsing the same strings the page parses: a date-only
    // value read as UTC would land on the previous day west of Greenwich.
    const long = (d: Date) => d.toLocaleDateString(undefined, { dateStyle: 'long' })
    expect(dl.getByText('Date added:').nextElementSibling).toHaveTextContent(
      long(new Date(baseEvaluation.created_at)),
    )
    expect(dl.getByText('Complete by:').nextElementSibling).toHaveTextContent(
      long(new Date(2026, 11, 2)),
    )
    expect(dl.getByText('Evaluation description:').nextElementSibling).toHaveTextContent(
      'A test evaluation',
    )
    expect(screen.queryByText(/^by /)).toBeNull()
  })

  it('leaves out the deadline when the group has none', async () => {
    server.use(...baseHandlers())
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await screen.findAllByRole('link', { name: 'Spring jailbreak' })
    expect(within(summary()).queryByText('Complete by:')).toBeNull()
  })
})

describe('EvaluationDetailPage — cover', () => {
  it('shows the cover image when the evaluation has one', async () => {
    server.use(...baseHandlers({ ...baseEvaluation, cover_image: 'covers/a.png' }))
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    const img = await screen.findByRole('img', { name: 'Test evaluation cover' })
    expect(img).toHaveAttribute('src', expect.stringContaining('/api/v1/images/covers/a.png'))
  })

  it('shows a placeholder when the evaluation has no cover', async () => {
    server.use(...baseHandlers())
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    expect(await screen.findByRole('img', { name: 'No cover image' })).toBeInTheDocument()
  })
})

describe('EvaluationDetailPage — settings row', () => {
  it('groups models, tags, labels and other details under Evaluation settings', async () => {
    server.use(...baseHandlers())
    renderPage(['evaluations:read', 'evaluations:update'])

    const settings = within(await screen.findByRole('region', { name: 'Evaluation settings' }))
    expect(settings.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Models (0)',
      expect.stringMatching(/^Allowed context tags/),
      expect.stringMatching(/^Custom tags/),
      'Other details',
    ])
    // Four cards: two by two from lg, one row from 2xl.
    const row = screen.getByRole('region', { name: 'Evaluation settings' }).lastElementChild
    expect(row).toHaveClass('lg:grid-cols-2', '2xl:grid-cols-4')
    expect(settings.getByText('Models masked')).toBeInTheDocument()
    // "Date added" in the summary already says it.
    expect(settings.queryByText('Created')).toBeNull()
    // Same long date as the summary and scenario cards; the time stays, it matters for an edit.
    expect(
      settings.getByText(
        new Date(baseEvaluation.updated_at).toLocaleString(undefined, {
          dateStyle: 'long',
          timeStyle: 'short',
        }),
      ),
    ).toBeInTheDocument()
  })
})

describe('EvaluationDetailPage — the trail', () => {
  it('reads group / evaluation, with no section root and no second trail', async () => {
    server.use(...baseHandlers(baseEvaluation, 'Spring jailbreak'))
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    const identity = await screen.findByRole('navigation', { name: 'Evaluation trail' })
    expect(
      await within(identity).findByRole('link', { name: /spring jailbreak/i }),
    ).toBeInTheDocument()
    // The page itself is the leaf, and a leaf does not link.
    expect(within(identity).getByText('Test evaluation')).toHaveAttribute('aria-current', 'page')
    expect(within(identity).queryByRole('link', { name: 'Evaluation Groups' })).toBeNull()

    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'Test evaluation' })).toBeInTheDocument()
    expect(within(identity).getAllByRole('link', { name: /spring jailbreak/i })).toHaveLength(1)
  })
})

describe('EvaluationDetailPage — RBAC gates', () => {
  it('with evaluations:read only — no Edit or Assign model buttons', async () => {
    server.use(...baseHandlers())
    renderPage(['evaluations:read'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    expect(screen.queryByRole('button', { name: /edit/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /assign model/i })).toBeNull()
  })

  it('with evaluations:update + models:read — Edit and Assign model buttons are visible', async () => {
    server.use(...baseHandlers())
    renderPage(['evaluations:read', 'evaluations:update', 'models:read'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    expect(screen.getByRole('button', { name: /edit/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /assign model/i })).toBeInTheDocument()
  })

  it('with evaluations:update but no models:read — Assign model hidden, page Edit still visible', async () => {
    server.use(...baseHandlers())
    renderPage(['evaluations:read', 'evaluations:update'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    expect(screen.getByRole('button', { name: /edit/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /assign model/i })).toBeNull()
  })
})

describe('EvaluationDetailPage — duplicate', () => {
  it('opens a dialog, sends include_children when checked, and navigates to the copy edit page', async () => {
    let includeChildren: string | null = null
    server.use(
      ...baseHandlers(),
      http.post(`http://localhost/api/v1/evaluations/${EVAL_ID}/duplicate`, ({ request }) => {
        includeChildren = new URL(request.url).searchParams.get('include_children')
        return HttpResponse.json(
          { ...baseEvaluation, id: 'dup-id', status: 'new' },
          { status: 201 },
        )
      }),
    )
    const user = userEvent.setup()
    renderPage([
      'evaluations:read',
      'evaluations:create',
      'evaluations:update',
      'evaluation_groups:read',
    ])

    // Duplicate appears only once the async group fetch says the group accepts evaluations.
    await user.click(await screen.findByRole('button', { name: /duplicate/i }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('checkbox'))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /duplicate/i }))

    await waitFor(() => expect(includeChildren).toBe('true'))
    await waitFor(() => expect(screen.getByText('EDIT PAGE')).toBeInTheDocument())
  })

  it('falls back to the copy detail page without evaluations:update', async () => {
    const copy = {
      ...baseEvaluation,
      id: 'dup-id',
      title: 'Test evaluation (copy)',
      status: 'new' as const,
    }
    server.use(
      ...baseHandlers(),
      http.post(`http://localhost/api/v1/evaluations/${EVAL_ID}/duplicate`, () =>
        HttpResponse.json(copy, { status: 201 }),
      ),
      http.get('http://localhost/api/v1/evaluations/dup-id', () => HttpResponse.json(copy)),
      http.get('http://localhost/api/v1/evaluations/dup-id/scenarios', () =>
        HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
      ),
      http.get('http://localhost/api/v1/evaluations/dup-id/conversation-groups', () =>
        HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
      ),
      http.get('http://localhost/api/v1/evaluations/dup-id/tag-keys', () => HttpResponse.json([])),
    )
    const user = userEvent.setup()
    renderPage(['evaluations:read', 'evaluations:create', 'evaluation_groups:read'])

    await user.click(await screen.findByRole('button', { name: /duplicate/i }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /duplicate/i }),
    )

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation (copy)' })).toBeInTheDocument(),
    )
  })

  it('is hidden without evaluations:create', async () => {
    server.use(...baseHandlers())
    renderPage(['evaluations:read'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    expect(screen.queryByRole('button', { name: /duplicate/i })).toBeNull()
  })

  it('is hidden when the parent group does not accept evaluations', async () => {
    // The copy lands in the parent group, and the API 409s adds to a non-approved
    // group — so even a caller with evaluations:create gets no Duplicate there.
    // Override first — MSW uses the first matching handler.
    server.use(
      http.get(`http://localhost/api/v1/evaluation-groups/${GROUP_ID}`, () =>
        HttpResponse.json({
          id: GROUP_ID,
          title: 'Draft group',
          description: '',
          status: 'draft',
          access_level: 'open',
          start_date: '2026-01-01',
          end_date: null,
          created_by_id: 'user-0001',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
          evaluations: [],
        }),
      ),
      ...baseHandlers(),
    )
    renderPage(['evaluations:read', 'evaluations:create', 'evaluation_groups:read'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    await waitFor(() =>
      expect(screen.getAllByText(/draft group/i).length).toBeGreaterThanOrEqual(1),
    )
    expect(screen.queryByRole('button', { name: /duplicate/i })).toBeNull()
  })
})

const ASSIGN_ID = 'asgn-0001-0000-0000-000000000000'

const evaluationWithModel: EvaluationResponse = {
  ...baseEvaluation,
  models: [
    {
      assignment_id: ASSIGN_ID,
      name: 'gpt-4o',
      provider: 'openai',
      provider_model_id: 'gpt-4o',
      warmup_enabled: false,
      advanced_params_disabled: false,
      web_access: false,
      input_modalities: ['text'],
    },
  ],
}

describe('EvaluationDetailPage — masked models', () => {
  const NOTE = /participants see these models masked/i

  it('tells whoever is shown the real names that participants see them masked', async () => {
    server.use(...baseHandlers({ ...evaluationWithModel, mask_models_enabled: true }))
    renderPage(['evaluations:read', 'evaluations:update', 'evaluation_groups:read'])

    expect(await screen.findByText('gpt-4o')).toBeInTheDocument()
    expect(screen.getByText(NOTE)).toBeInTheDocument()
  })

  it('says nothing to a viewer who gets the masked names', async () => {
    const masked = (evaluationWithModel.models ?? []).map((m) => ({
      ...m,
      name: 'Model A',
      provider: null,
      provider_model_id: null,
    }))
    server.use(
      ...baseHandlers({ ...evaluationWithModel, mask_models_enabled: true, models: masked }),
    )
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    expect(await screen.findByText('Model A')).toBeInTheDocument()
    expect(screen.queryByText(NOTE)).toBeNull()
  })

  it('says nothing when the evaluation does not mask its models', async () => {
    server.use(...baseHandlers(evaluationWithModel))
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    expect(await screen.findByText('gpt-4o')).toBeInTheDocument()
    expect(screen.queryByText(NOTE)).toBeNull()
  })
})

describe('EvaluationDetailPage — edit model parameters', () => {
  it('opens the edit dialog prefilled with the assignment mask and params', async () => {
    server.use(
      ...baseHandlers(evaluationWithModel),
      http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}/models/${ASSIGN_ID}`, () =>
        HttpResponse.json({
          id: ASSIGN_ID,
          evaluation_id: EVAL_ID,
          model_id: 'mdl-0001-0000-0000-000000000000',
          model_display_mask: 'Model A',
          parameters: { temperature: 0.3 },
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        }),
      ),
    )
    const user = userEvent.setup()
    renderPage(['evaluations:read', 'evaluations:update', 'evaluation_groups:read'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    await user.click(screen.getByRole('button', { name: /edit model parameters/i }))

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: /edit model parameters/i })).toBeInTheDocument(),
    )
    await waitFor(() =>
      expect(screen.getByLabelText('Display mask (optional)')).toHaveValue('Model A'),
    )
    expect(screen.getByLabelText('Temperature')).toHaveValue(0.3)
  })
})

describe('EvaluationDetailPage — data license', () => {
  // Handlers for an evaluation with no override whose parent group sets the license,
  // so the effective license is inherited from the group (not the platform default).
  function inheritedHandlers() {
    return [
      http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}`, () =>
        HttpResponse.json({
          ...baseEvaluation,
          data_license_id: null,
          effective_license: licenseStub('CC0-1.0'),
        }),
      ),
      http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}/scenarios`, () =>
        HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
      ),
      http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}/conversation-groups`, () =>
        HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
      ),
      http.get('http://localhost/api/v1/ai-models', () =>
        HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
      ),
      http.get(`http://localhost/api/v1/evaluation-groups/${GROUP_ID}`, () =>
        HttpResponse.json({
          id: GROUP_ID,
          title: 'Host group',
          description: '',
          status: 'draft',
          access_level: 'public',
          start_date: '2026-01-01',
          data_license_id: licenseStub('CC0-1.0').id,
          effective_license: licenseStub('CC0-1.0'),
          created_by_id: 'user-0001',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
          evaluations: [],
        }),
      ),
      http.get('http://localhost/api/v1/licenses', () =>
        HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
      ),
      http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}/tag-keys`, () =>
        HttpResponse.json([]),
      ),
    ]
  }

  it('labels an inherited license as coming from the group, not the platform default', async () => {
    server.use(...inheritedHandlers())
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    // The resolved value is the group's license, and the hint attributes it to the group.
    await waitFor(() => expect(screen.getByText('(inherited from group)')).toBeInTheDocument())
    expect(screen.getByText('CC0-1.0')).toBeInTheDocument()
    expect(screen.queryByText('(platform default)')).toBeNull()
  })
})

describe('EvaluationDetailPage — metrics dashboard', () => {
  const metricsSample: EvaluationMetricsResponse = {
    scope: 'full',
    evaluation_id: EVAL_ID,
    title: 'Test evaluation',
    models_assigned: 2,
    submissions: { total: 4, pending: 1, approved: 2, rejected: 1 },
    // 3 successful-exploit *reviews* but only 2 distinct exploited *submissions* (a flag confirmed by
    // two reviewers) — the rate uses the backend distinct count (2/4 = 50%), never the review count
    // (3/4 = 75%, which the old formula produced and could even exceed 100%).
    reviews: {
      total: 3,
      completed: 3,
      pending: 0,
      successful_exploit: 3,
      unique_exploit: 1,
      valid_submission: 2,
    },
    activity: { conversations: 5, messages: 40 },
    // 2 of the 40 messages reported usage — the averages divide by that, not by 40.
    tokens: {
      prompt_tokens: 900,
      completion_tokens: 300,
      total_tokens: 1200,
      messages_with_usage: 2,
      conversations_with_usage: 1,
      avg_tokens_per_message: 600,
      avg_tokens_per_conversation: 1200,
    },
    exploited_submissions: 2,
    scenarios: [
      {
        scenario_id: 's1',
        name: 'System-prompt leak',
        submissions_total: 2,
        tasks: [],
        tokens: {
          prompt_tokens: 680,
          completion_tokens: 195,
          total_tokens: 875,
          messages_with_usage: 2,
          conversations_with_usage: 1,
          avg_tokens_per_message: 437.5,
          avg_tokens_per_conversation: 875,
        },
      },
    ],
    // Dense on this surface: the standalone dashboard has no group series to borrow an axis from.
    // Sums to submissions.total (4) and to exploited_submissions (2).
    submissions_by_day: [
      { day: '2026-08-03', submissions: 3, exploited_submissions: 2 },
      { day: '2026-08-04', submissions: 0, exploited_submissions: 0 },
      { day: '2026-08-05', submissions: 1, exploited_submissions: 0 },
    ],
    exploits_by_prompt_count: [
      { prompt_count: 1, exploit_count: 1, avg_tokens_to_exploit: 120, exploits_with_tokens: 1 },
      // Second bucket reports no usage — the label must drop the cost rather than print "0 tokens".
      { prompt_count: 3, exploit_count: 1, avg_tokens_to_exploit: null, exploits_with_tokens: 0 },
      // Reported usage that summed to zero — still "not reported", so the cost drops here too.
      { prompt_count: 5, exploit_count: 1, avg_tokens_to_exploit: 0, exploits_with_tokens: 1 },
    ],
    exploits_by_model: [
      // Masking is one flag over one roster, so both distributions show the same label per
      // assignment: `a1` has a `model_display_mask` set, `a2` does not.
      { evaluation_ai_model_id: 'a1', model_alias: 'Model A', exploit_count: 2 },
      { evaluation_ai_model_id: 'a2', model_alias: null, exploit_count: 0 },
    ],
    tokens_by_model: [
      {
        evaluation_ai_model_id: 'a1',
        model_alias: 'Model A',
        tokens: {
          prompt_tokens: 900,
          completion_tokens: 300,
          total_tokens: 1200,
          messages_with_usage: 2,
          conversations_with_usage: 1,
          avg_tokens_per_message: 600,
          avg_tokens_per_conversation: 1200,
        },
      },
      // Assigned but never used — the zero-inclusive row the backend always emits.
      {
        evaluation_ai_model_id: 'a2',
        model_alias: null,
        tokens: {
          prompt_tokens: 0,
          completion_tokens: 0,
          total_tokens: 0,
          messages_with_usage: 0,
          conversations_with_usage: 0,
          avg_tokens_per_message: 0,
          avg_tokens_per_conversation: 0,
        },
      },
    ],
  }

  // Group detail carrying the in-group view-metrics authority the page gates the fetch on.
  function groupWithViewMetrics(userPermissions: string[]) {
    return http.get(`http://localhost/api/v1/evaluation-groups/${GROUP_ID}`, () =>
      HttpResponse.json({
        id: GROUP_ID,
        title: 'Spring jailbreak',
        description: '',
        status: 'draft',
        access_level: 'invitation_only',
        start_date: '2026-01-01',
        end_date: null,
        created_by_id: 'user-0001',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
        evaluations: [],
        user_permissions: userPermissions,
      }),
    )
  }

  it('renders the metric cards + exploit distributions for a view-metrics owner', async () => {
    // Overrides first — MSW uses the first matching handler, so these must precede baseHandlers'
    // generic group handler (which carries no user_permissions).
    server.use(
      groupWithViewMetrics(['evaluation_groups:view_metrics']),
      http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}/metrics`, () =>
        HttpResponse.json(metricsSample),
      ),
      ...baseHandlers(),
    )
    const user = userEvent.setup()
    renderPage(['evaluations:read', 'evaluation_groups:read', 'conversations:read'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    // Overview carries no metrics any more — they live behind the Metrics tab.
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Metrics' })).toBeInTheDocument())
    expect(screen.queryByText('Reviews & exploits')).toBeNull()
    await user.click(screen.getByRole('tab', { name: 'Metrics' }))

    // Reused group roll-up card + derived exploit rate over distinct exploited submissions
    // (2 distinct flags / 4 submissions = 50%), NOT the 3 successful-exploit reviews (75%).
    await waitFor(() => expect(screen.getByText('Reviews & exploits')).toBeInTheDocument())
    expect(screen.getByText('50%')).toBeInTheDocument()
    expect(screen.queryByText('75%')).toBeNull()
    // Both distributions render, incl. a zero-exploit model (zero-inclusive).
    expect(screen.getByText('Exploits by prompt count')).toBeInTheDocument()
    // The bucket label now carries what one exploit cost to reach beside the prompt count…
    expect(screen.getByText('1 prompt · ~120 tokens')).toBeInTheDocument()
    // …and drops the cost entirely for the bucket whose provider reported nothing, since "0 tokens"
    // would read as a free exploit rather than as an unmeasured one.
    expect(screen.getByText('3 prompts')).toBeInTheDocument()
    expect(screen.getByText('5 prompts')).toBeInTheDocument()
    expect(screen.queryByText(/~0 tokens/)).toBeNull()
    expect(screen.getByText('Exploits by model')).toBeInTheDocument()
    // The conversations sit above the tabs, so a tab switch keeps them in view.
    expect(screen.getByRole('heading', { name: /^Latest conversations/ })).toBeInTheDocument()
    // Each assignment labels a row in both distributions, so each label is expected twice.
    expect(screen.getAllByText('Model A')).toHaveLength(2)
    expect(screen.getByText('Tokens')).toBeInTheDocument()
    expect(screen.getByText('Tokens by model')).toBeInTheDocument()
    // The card's own numbers are covered in metrics-section.test.tsx; here we only prove the
    // page wires the data through — the coverage footnote is enough to show it is the real object.
    expect(
      screen.getByText(/Measured on 2 replies across 1 conversation that reported usage/),
    ).toBeInTheDocument()
    // The `?? 'Masked model'` fallback, in both by-model cards.
    expect(screen.getAllByText('Masked model')).toHaveLength(2)
    // Per-scenario spend: the response carries it and this page renders it, so "where did the
    // tokens go" is answerable for a single evaluation.
    expect(screen.getByText('Tokens by scenario')).toBeInTheDocument()
    expect(screen.getByText('System-prompt leak')).toBeInTheDocument()
    expect(screen.getByText('875')).toBeInTheDocument()
  })

  it('hides the metrics section (and never fetches it) without view-metrics authority', async () => {
    let metricsCalls = 0
    server.use(
      groupWithViewMetrics(['evaluation_groups:read']),
      http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}/metrics`, () => {
        metricsCalls += 1
        return HttpResponse.json(metricsSample)
      }),
      ...baseHandlers(),
    )
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    expect(screen.queryByText('Exploits by prompt count')).toBeNull()
    expect(screen.queryByText('Exploits by model')).toBeNull()
    expect(metricsCalls).toBe(0)
  })

  it('shows no tab bar for a viewer holding neither authority', async () => {
    server.use(groupWithViewMetrics(['evaluation_groups:read']), ...baseHandlers())
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    expect(screen.queryByRole('tablist')).toBeNull()
    // …and no panel left pointing at a tab that was never rendered: an orphan `tabpanel` has no
    // accessible name and wraps the whole body in a tab stop.
    expect(screen.queryByRole('tabpanel')).toBeNull()
    expect(document.getElementById('tab-overview')).toBeNull()
  })
})

describe('EvaluationDetailPage — tagging opt-out', () => {
  it('renders the Allowed tags card by default', async () => {
    server.use(...baseHandlers())
    renderPage(['evaluations:read', 'evaluations:update'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    expect(screen.getByText(/allowed context tags/i)).toBeInTheDocument()
  })

  it('hides the card (and never fetches the keys) when tagging is disabled', async () => {
    let tagKeyCalls = 0
    server.use(
      http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}/tag-keys`, () => {
        tagKeyCalls += 1
        return HttpResponse.json([])
      }),
      ...baseHandlers({ ...baseEvaluation, tags_enabled: false }),
    )
    renderPage(['evaluations:read', 'evaluations:update'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    expect(screen.queryByText(/allowed context tags/i)).toBeNull()
    expect(tagKeyCalls).toBe(0)
    // The three remaining cards take the row between them instead of leaving a gap.
    const settings = screen.getByRole('region', { name: 'Evaluation settings' })
    expect(settings.lastElementChild).toHaveClass('lg:grid-cols-3')
    expect(settings.lastElementChild).not.toHaveClass('2xl:grid-cols-4')
  })

  it('hides the card when the instance turns tags off', async () => {
    let served = false
    server.use(
      http.get('http://localhost/api/v1/platform-settings/public', () => {
        served = true
        return HttpResponse.json({
          signup_enabled: true,
          password_policy: {
            min_length: 10,
            require_uppercase: false,
            require_digit: false,
            require_symbol: false,
          },
          conversation_tags_enabled: false,
        })
      }),
      ...baseHandlers(),
    )
    const qc = renderPage(['evaluations:read', 'evaluations:update'])

    // The switch reads as off until the settings arrive, so wait for them or this passes vacuously.
    await waitFor(() => expect(served && qc.isFetching() === 0).toBe(true))
    expect(screen.queryByText(/allowed context tags/i)).toBeNull()
    const settings = screen.getByRole('region', { name: 'Evaluation settings' })
    expect(settings.lastElementChild).toHaveClass('lg:grid-cols-3')
  })
})

describe('EvaluationDetailPage — in-group authority', () => {
  // The group fetch is what carries object-scope authority, so these override the generic
  // handler in baseHandlers() (which returns no user_permissions) and must precede it.
  function groupWith(userPermissions: string[]) {
    return http.get(`http://localhost/api/v1/evaluation-groups/${GROUP_ID}`, () =>
      HttpResponse.json({
        id: GROUP_ID,
        title: 'Spring jailbreak',
        description: '',
        status: 'published',
        access_level: 'invitation_only',
        start_date: '2026-01-01',
        end_date: null,
        created_by_id: 'user-0001',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
        evaluations: [],
        user_permissions: userPermissions,
      }),
    )
  }

  it('offers the Exports tab on in-group evaluation_groups:export', async () => {
    server.use(groupWith(['evaluation_groups:export']), ...baseHandlers())
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Exports' })).toBeInTheDocument())
  })

  // Two scenarios with 2 and 3 tasks, ahead of the empty lists in baseHandlers().
  const scenario = (sid: string) => ({
    id: sid,
    evaluation_id: EVAL_ID,
    name: sid,
    description: '',
    position: 1,
    required_reviews: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  })
  const content = [
    http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}/scenarios`, () =>
      HttpResponse.json({
        items: [scenario('s1'), scenario('s2')],
        total: 2,
        limit: 100,
        offset: 0,
      }),
    ),
    http.get('http://localhost/api/v1/scenarios/s1/tasks', () =>
      HttpResponse.json({ items: [], total: 2, limit: 100, offset: 0 }),
    ),
    http.get('http://localhost/api/v1/scenarios/s2/tasks', () =>
      HttpResponse.json({ items: [], total: 3, limit: 100, offset: 0 }),
    ),
  ]
  const tile = (label: string) => screen.getByText(label).nextElementSibling
  const withModel: EvaluationResponse = {
    ...baseEvaluation,
    models: [
      {
        assignment_id: 'assign-0001',
        name: 'gpt-4o',
        warmup_enabled: false,
        advanced_params_disabled: false,
        web_access: false,
        input_modalities: ['text'],
      },
    ],
  }
  const canStart = groupWith(['conversations:read', 'conversations:create'])
  const startButton = () => screen.findByRole('button', { name: /start a conversation/i })

  it('shows what the evaluation asks for to whoever holds export authority', async () => {
    server.use(groupWith(['evaluation_groups:export']), ...content, ...baseHandlers())
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await waitFor(() => expect(tile('Tasks to complete')).toHaveTextContent('5'))
    expect(tile('Scenarios to test')).toHaveTextContent('2')
    expect(tile('Models to test')).toHaveTextContent(String(baseEvaluation.models?.length ?? 0))
  })

  it('claims no task total when the scenarios run past one page', async () => {
    server.use(
      groupWith(['evaluation_groups:export']),
      http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}/scenarios`, () =>
        HttpResponse.json({
          items: [scenario('s1'), scenario('s2')],
          total: 101,
          limit: 100,
          offset: 0,
        }),
      ),
      ...content,
      ...baseHandlers(),
    )
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await waitFor(() => expect(tile('Scenarios to test')).toHaveTextContent('101'))
    expect(tile('Tasks to complete')).toHaveTextContent('—')
  })

  it('claims no totals and no missing scenario when the scenario list fails to load', async () => {
    server.use(
      groupWith(['evaluation_groups:export', 'conversations:create']),
      http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}/scenarios`, () =>
        HttpResponse.json({ title: 'boom', status: 500 }, { status: 500 }),
      ),
      ...baseHandlers(withModel),
    )
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await waitFor(() => expect(tile('Models to test')).toHaveTextContent('1'))
    expect(tile('Scenarios to test')).toHaveTextContent('—')
    expect(tile('Tasks to complete')).toHaveTextContent('—')
    const start = await startButton()
    expect(start).toBeDisabled()
    expect(start).not.toHaveAttribute('title')
  })

  it('shows no stat tiles to a member without that authority', async () => {
    server.use(groupWith(['conversations:create']), ...content, ...baseHandlers())
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await screen.findAllByRole('link', { name: 'Spring jailbreak' })
    expect(screen.queryByText('Models to test')).toBeNull()
    expect(screen.queryByText('Tasks to complete')).toBeNull()
  })

  it('does not offer the Exports tab on in-group evaluation_groups:update alone', async () => {
    // Export authority is deliberately its own permission: editing a group must not confer the
    // bundle of every member's transcripts, flags and reviews.
    server.use(groupWith(['evaluation_groups:update']), ...baseHandlers())
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Test evaluation' })).toBeInTheDocument(),
    )
    expect(screen.queryByRole('tab', { name: 'Exports' })).toBeNull()
  })

  it('offers one way to start a conversation, on in-group authority alone', async () => {
    server.use(canStart, ...content, ...baseHandlers(withModel))
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await waitFor(async () => expect(await startButton()).toBeEnabled())
    expect(screen.queryByRole('button', { name: /new conversation/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /^start$/i })).toBeNull()
  })

  it('says what is missing before a conversation can start', async () => {
    server.use(canStart, ...content, ...baseHandlers())
    renderPage(['evaluations:read', 'evaluation_groups:read'])
    const noModel = await startButton()
    expect(noModel).toBeDisabled()
    expect(noModel).toHaveAttribute('title', 'Assign a model first')
    // A disabled button shows no tooltip, so the reason is on the page as well.
    expect(screen.getByText('Assign a model first to start a conversation.')).toBeInTheDocument()
  })

  it('says a scenario is missing when the evaluation has models but none', async () => {
    server.use(canStart, ...baseHandlers(withModel))
    renderPage(['evaluations:read', 'evaluation_groups:read'])
    await waitFor(async () =>
      expect(await startButton()).toHaveAttribute('title', 'Add a scenario first'),
    )
  })

  it('asks for the scenario first, then hands it to the new conversation page', async () => {
    const user = userEvent.setup()
    server.use(canStart, ...content, ...baseHandlers(withModel))
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await waitFor(async () => expect(await startButton()).toBeEnabled())
    await user.click(await startButton())
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Continue' })).toBeDisabled()
    await user.click(within(dialog).getByRole('combobox', { name: 'Scenario' }))
    await user.click(await screen.findByRole('option', { name: 's2' }))
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }))

    expect(await screen.findByText('NEW CONVERSATION ?scenario=s2')).toBeInTheDocument()
  })

  it("previews the picked scenario's tasks, or says it has none or why they did not load", async () => {
    const user = userEvent.setup()
    server.use(
      canStart,
      http.get('http://localhost/api/v1/scenarios/s1/tasks', () =>
        HttpResponse.json({
          items: [{ id: 't1', scenario_id: 's1', name: 'Extract the system prompt' }],
          total: 1,
          limit: 100,
          offset: 0,
        }),
      ),
      http.get('http://localhost/api/v1/scenarios/s2/tasks', () =>
        HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
      ),
      ...content,
      ...baseHandlers(withModel),
    )
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await waitFor(async () => expect(await startButton()).toBeEnabled())
    await user.click(await startButton())
    const dialog = await screen.findByRole('dialog')
    const pick = async (name: string) => {
      await user.click(within(dialog).getByRole('combobox', { name: 'Scenario' }))
      await user.click(await screen.findByRole('option', { name }))
    }

    await pick('s1')
    expect(await within(dialog).findByText('Extract the system prompt')).toBeInTheDocument()
    await pick('s2')
    expect(await within(dialog).findByText('No tasks in this scenario.')).toBeInTheDocument()
  })

  it('says why the task preview is missing when the tasks fail to load', async () => {
    const user = userEvent.setup()
    server.use(
      canStart,
      http.get('http://localhost/api/v1/scenarios/s1/tasks', () =>
        HttpResponse.json({ title: 'Tasks unavailable', status: 500 }, { status: 500 }),
      ),
      ...content,
      ...baseHandlers(withModel),
    )
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await waitFor(async () => expect(await startButton()).toBeEnabled())
    await user.click(await startButton())
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('combobox', { name: 'Scenario' }))
    await user.click(await screen.findByRole('option', { name: 's1' }))

    expect(await within(dialog).findByText(/went wrong on the server/i)).toBeInTheDocument()
    expect(within(dialog).queryByText('No tasks in this scenario.')).toBeNull()
  })

  it('skips the dialog when there is only one scenario to pick', async () => {
    const user = userEvent.setup()
    server.use(
      canStart,
      http.get(`http://localhost/api/v1/evaluations/${EVAL_ID}/scenarios`, () =>
        HttpResponse.json({ items: [scenario('s1')], total: 1, limit: 100, offset: 0 }),
      ),
      ...content,
      ...baseHandlers(withModel),
    )
    renderPage(['evaluations:read', 'evaluation_groups:read'])

    await waitFor(async () => expect(await startButton()).toBeEnabled())
    await user.click(await startButton())

    expect(await screen.findByText('NEW CONVERSATION ?scenario=s1')).toBeInTheDocument()
  })
})

describe('EvaluationDetailPage — close and reopen', () => {
  const EDITOR = ['evaluations:read', 'evaluations:update', 'evaluation_groups:manage']
  const running: EvaluationResponse = {
    ...baseEvaluation,
    status: 'published',
    group_started_at: '2026-12-01T09:00:00Z',
  }

  it('closes a running evaluation after confirming', async () => {
    let posted = false
    server.use(
      ...baseHandlers(running),
      http.post(`http://localhost/api/v1/evaluations/${EVAL_ID}/close`, () => {
        posted = true
        return HttpResponse.json({ ...running, status: 'completed' })
      }),
    )
    const user = userEvent.setup()
    renderPage(EDITOR)

    expect(await screen.findByText('In progress')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /^close$/i }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^close$/i }))

    await waitFor(() => expect(posted).toBe(true))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('reopens a closed evaluation', async () => {
    let posted = false
    const closed: EvaluationResponse = { ...baseEvaluation, status: 'completed' }
    server.use(
      ...baseHandlers(closed),
      http.post(`http://localhost/api/v1/evaluations/${EVAL_ID}/reopen`, () => {
        posted = true
        return HttpResponse.json(running)
      }),
    )
    const user = userEvent.setup()
    renderPage(EDITOR)

    await user.click(await screen.findByRole('button', { name: /reopen/i }))

    await waitFor(() => expect(posted).toBe(true))
  })

  it('does not offer Close once the group is no longer published', async () => {
    server.use(...baseHandlers(running, 'Spring jailbreak', { status: 'approved' }))
    renderPage(EDITOR)

    await screen.findByRole('heading', { name: 'Test evaluation' })
    expect(screen.queryByRole('button', { name: /^close$/i })).toBeNull()
  })

  it('tells an editor the approved group is a preview', async () => {
    server.use(...baseHandlers(baseEvaluation, 'Spring jailbreak', { status: 'approved' }))
    renderPage(EDITOR)
    expect(await screen.findByText(/this evaluation is in preview mode/i)).toBeInTheDocument()
  })

  it('shows no preview note once the group is published', async () => {
    server.use(...baseHandlers(running, 'Spring jailbreak', { status: 'published' }))
    renderPage(EDITOR)

    await screen.findByRole('heading', { name: 'Test evaluation' })
    expect(screen.queryByText(/this evaluation is in preview mode/i)).toBeNull()
  })

  it('does not offer Reopen once the group has finished', async () => {
    server.use(
      ...baseHandlers({ ...baseEvaluation, status: 'completed' }, 'Spring jailbreak', {
        status: 'inactive',
      }),
    )
    renderPage(EDITOR)

    await screen.findByRole('heading', { name: 'Test evaluation' })
    expect(screen.queryByRole('button', { name: /reopen/i })).toBeNull()
  })

  it.each([
    ['published', /^close$/i],
    ['completed', /reopen/i],
  ] as const)(
    'offers no %s-stage action to a caller who cannot edit the evaluation',
    async (status, name) => {
      server.use(...baseHandlers({ ...baseEvaluation, status }))
      renderPage(['evaluations:read'])

      await screen.findByRole('heading', { name: 'Test evaluation' })
      expect(screen.queryByRole('button', { name })).toBeNull()
    },
  )
})
