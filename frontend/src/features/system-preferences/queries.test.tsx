import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { delay, http, HttpResponse } from 'msw'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider, useIsFetching } from '@tanstack/react-query'
import { server } from '@/test/msw/server'
import { publicSettingsHandler } from '@/test/msw/public-settings'
import { authWrapper } from '@/lib/auth/auth.testutils'
import type { OrganizationWithLogo } from '@/lib/api/types'
import { useClientLogo, useConversationTagsEnabled } from './queries'

const PUBLIC_URL = 'http://localhost/api/v1/platform-settings/public'

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

describe('useConversationTagsEnabled', () => {
  it('reads as off while the public settings are pending', () => {
    server.use(http.get(PUBLIC_URL, async () => delay('infinite')))
    const { result } = renderHook(() => useConversationTagsEnabled(), { wrapper })

    expect(result.current).toBe(false)
  })

  it('turns on once the settings say so', async () => {
    // The default handler answers `conversation_tags_enabled: true`; the "off" answer is pinned by
    // the page tests, since from here it is indistinguishable from the pending state.
    const { result } = renderHook(() => useConversationTagsEnabled(), { wrapper })

    await waitFor(() => expect(result.current).toBe(true))
  })

  it('fails closed when the read fails', async () => {
    let served = false
    server.use(
      http.get(PUBLIC_URL, () => {
        served = true
        return new HttpResponse(null, { status: 500 })
      }),
    )
    const { result } = renderHook(
      () => ({ enabled: useConversationTagsEnabled(), fetching: useIsFetching() }),
      { wrapper },
    )

    // Pending also reads as off, so wait for the failed read to settle before asserting.
    await waitFor(() => expect(served && result.current.fetching === 0).toBe(true))
    expect(result.current.enabled).toBe(false)
  })
})

describe('useClientLogo', () => {
  const instanceLogo = publicSettingsHandler({ logo_light_key: 'instance.png' })

  // `seen` collects every render's light key, so a logo shown for a single frame is caught.
  function renderLogo(
    slug?: string,
    organization: OrganizationWithLogo | null = null,
    seen: (string | undefined)[] = [],
  ) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const Auth = authWrapper([], [], organization)
    return renderHook(
      () => {
        const logo = useClientLogo(slug)
        seen.push(logo.light)
        return logo
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <Auth>
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
          </Auth>
        ),
      },
    )
  }

  it("shows the slug's organization logo on its sign-in link, matched case-insensitively", async () => {
    let requested = ''
    server.use(
      instanceLogo,
      http.get('http://localhost/api/v1/organizations/branding/:slug', ({ params }) => {
        requested = String(params.slug)
        return HttpResponse.json({ name: 'UN', logo_light_key: null, logo_dark_key: 'un-dark.png' })
      }),
    )
    const { result } = renderLogo('UN-Office')

    await waitFor(() => expect(result.current.light).toBe('un-dark.png'))
    expect(result.current.dark).toBe('un-dark.png')
    expect(requested).toBe('un-office')
  })

  it('falls back to the instance logo for an unknown slug', async () => {
    server.use(
      instanceLogo,
      http.get('http://localhost/api/v1/organizations/branding/:slug', () =>
        HttpResponse.json({ title: 'Not Found', status: 404 }, { status: 404 }),
      ),
    )
    const { result } = renderLogo('nobody')

    await waitFor(() => expect(result.current.pending).toBe(false))
    expect(result.current.light).toBe('instance.png')
  })

  it("shows the signed-in user's organization logo over the instance's", async () => {
    server.use(instanceLogo)
    const { result } = renderLogo(undefined, {
      id: 'org-1',
      name: 'UN',
      logo_light_key: 'un-light.png',
      logo_dark_key: null,
    })

    expect(result.current).toEqual({ pending: false, light: 'un-light.png', dark: 'un-light.png' })
  })

  it("holds instead of showing the instance logo while the slug's logo loads", async () => {
    server.use(
      instanceLogo,
      http.get('http://localhost/api/v1/organizations/branding/:slug', async () => {
        await delay(50)
        return HttpResponse.json({ name: 'UN', logo_light_key: 'un.png', logo_dark_key: null })
      }),
    )
    const seen: (string | undefined)[] = []
    const { result } = renderLogo('un', null, seen)
    await waitFor(() => expect(result.current.light).toBe('un.png'))
    expect(seen).not.toContain('instance.png')
  })

  it('keeps the instance logo for an organization without one', async () => {
    server.use(instanceLogo)
    const { result } = renderLogo(undefined, { id: 'org-1', name: 'Plain' })

    await waitFor(() => expect(result.current.light).toBe('instance.png'))
  })
})
