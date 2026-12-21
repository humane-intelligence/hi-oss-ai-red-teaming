import { describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { server } from '@/test/msw/server'
import { authWrapper } from '@/lib/auth/auth.testutils'
import { OrganizationFormPage } from './organization-form-page'
import { OrganizationDetailPage } from './organization-detail-page'
import type { OrganizationResponse } from '@/lib/api/types'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const ORG_ID = 'org-0001-0000-0000-000000000000'

const org: OrganizationResponse = {
  id: ORG_ID,
  name: 'UN Office',
  description: null,
  slug: 'un-office',
  logo_light_key: '2026/12/21/light.png',
  logo_dark_key: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

function renderAt(
  path: string,
  Wrapper = authWrapper(['organizations:read', 'organizations:update']),
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <Wrapper>
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/organizations/new" element={<OrganizationFormPage />} />
            <Route path="/organizations/:id/edit" element={<OrganizationFormPage />} />
            <Route path="/organizations/:id" element={<OrganizationDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </Wrapper>,
  )
}

describe('OrganizationFormPage', () => {
  it('sends the slug, and null for an empty slug and unset logos', async () => {
    const bodies: Record<string, unknown>[] = []
    server.use(
      http.post('http://localhost/api/v1/organizations', async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>)
        return HttpResponse.json({ ...org, id: ORG_ID }, { status: 201 })
      }),
      http.get(`http://localhost/api/v1/organizations/${ORG_ID}`, () => HttpResponse.json(org)),
      http.get(`http://localhost/api/v1/organizations/${ORG_ID}/members`, () =>
        HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
      ),
    )
    const user = userEvent.setup()
    renderAt('/organizations/new')

    await user.type(screen.getByLabelText('Name'), 'UN Office')
    await user.type(screen.getByLabelText('Sign-in link (optional)'), 'un-office')
    expect(screen.getByText(/\/o\/un-office see this organization’s logo/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toEqual({
      name: 'UN Office',
      description: null,
      slug: 'un-office',
      logo_light_key: null,
      logo_dark_key: null,
    })
    // Lands on the new organization's page, so nothing is left in flight for the next test.
    expect(await screen.findByRole('heading', { name: 'UN Office' })).toBeInTheDocument()
  })

  it('refuses a malformed slug before sending anything', async () => {
    const post = vi.fn()
    server.use(
      http.post('http://localhost/api/v1/organizations', () => {
        post()
        return HttpResponse.json(org, { status: 201 })
      }),
    )
    const user = userEvent.setup()
    renderAt('/organizations/new')

    await user.type(screen.getByLabelText('Name'), 'UN Office')
    await user.type(screen.getByLabelText('Sign-in link (optional)'), 'UN Office')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/3–63 lowercase letters/)).toBeInTheDocument()
    expect(post).not.toHaveBeenCalled()
  })

  it('shows a slug taken elsewhere on the field', async () => {
    server.use(
      http.post('http://localhost/api/v1/organizations', () =>
        HttpResponse.json(
          {
            title: 'Conflict',
            status: 409,
            detail: 'Another live organization already uses this slug.',
            errors: [
              {
                loc: ['body', 'slug'],
                msg: 'Another live organization already uses this slug.',
                type: 'duplicate_slug',
              },
            ],
          },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    )
    const user = userEvent.setup()
    renderAt('/organizations/new')

    await user.type(screen.getByLabelText('Name'), 'UN Office')
    await user.type(screen.getByLabelText('Sign-in link (optional)'), 'un-office')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(
      await screen.findByText('Another live organization already uses this slug.'),
    ).toBeInTheDocument()
  })

  it('keeps the stored slug and logo on an edit that only renames', async () => {
    let body: Record<string, unknown> | null = null
    server.use(
      http.get(`http://localhost/api/v1/organizations/${ORG_ID}`, () => HttpResponse.json(org)),
      http.patch(`http://localhost/api/v1/organizations/${ORG_ID}`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(org)
      }),
      http.get(`http://localhost/api/v1/organizations/${ORG_ID}/members`, () =>
        HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
      ),
    )
    const user = userEvent.setup()
    renderAt(`/organizations/${ORG_ID}/edit`)

    const name = await screen.findByDisplayValue('UN Office')
    await user.clear(name)
    await user.type(name, 'UN Counter-Terrorism')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(body).not.toBeNull())
    expect(body).toMatchObject({
      name: 'UN Counter-Terrorism',
      slug: 'un-office',
      logo_light_key: '2026/12/21/light.png',
      logo_dark_key: null,
    })
  })
  it('sends null for a cleared slug', async () => {
    let body: Record<string, unknown> | null = null
    server.use(
      http.get(`http://localhost/api/v1/organizations/${ORG_ID}`, () => HttpResponse.json(org)),
      http.patch(`http://localhost/api/v1/organizations/${ORG_ID}`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ ...org, slug: null })
      }),
      http.get(`http://localhost/api/v1/organizations/${ORG_ID}/members`, () =>
        HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
      ),
    )
    const user = userEvent.setup()
    renderAt(`/organizations/${ORG_ID}/edit`)

    await user.clear(await screen.findByDisplayValue('un-office'))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(body).toMatchObject({ slug: null }))
  })

  it("refreshes the caller's own organization logo, which the menu shows", async () => {
    const updateUser = vi.fn()
    server.use(
      http.get(`http://localhost/api/v1/organizations/${ORG_ID}`, () => HttpResponse.json(org)),
      http.patch(`http://localhost/api/v1/organizations/${ORG_ID}`, () =>
        HttpResponse.json({ ...org, logo_dark_key: '2026/12/22/dark.png' }),
      ),
      http.get(`http://localhost/api/v1/organizations/${ORG_ID}/members`, () =>
        HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
      ),
    )
    const user = userEvent.setup()
    renderAt(
      `/organizations/${ORG_ID}/edit`,
      authWrapper(
        ['organizations:read', 'organizations:update'],
        [],
        { id: ORG_ID, name: 'UN Office', logo_light_key: null, logo_dark_key: null },
        { updateUser },
      ),
    )

    await screen.findByDisplayValue('UN Office')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(updateUser).toHaveBeenCalledWith(
        expect.objectContaining({
          organization: {
            id: ORG_ID,
            name: 'UN Office',
            logo_light_key: '2026/12/21/light.png',
            logo_dark_key: '2026/12/22/dark.png',
          },
        }),
      ),
    )
  })
})

describe('OrganizationDetailPage', () => {
  it('shows the sign-in link', async () => {
    server.use(
      http.get(`http://localhost/api/v1/organizations/${ORG_ID}`, () => HttpResponse.json(org)),
      http.get(`http://localhost/api/v1/organizations/${ORG_ID}/members`, () =>
        HttpResponse.json({ items: [], total: 0, limit: 100, offset: 0 }),
      ),
    )
    renderAt(`/organizations/${ORG_ID}`)

    expect(await screen.findByText(`${window.location.origin}/o/un-office`)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy sign-in link' })).toBeInTheDocument()
  })
})
