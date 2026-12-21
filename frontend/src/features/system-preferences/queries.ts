import { useContext } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { AuthContext } from '@/lib/auth/auth-context'
import { useOrganizationBranding } from '@/features/organizations/queries'
import { apiClient } from '@/lib/api/client'
import { unwrap } from '@/lib/api/fetcher'
import type { PublicPasswordPolicyResponse, PublicPlatformSettingsResponse } from '@/lib/api/types'

// The platform-settings singleton (GET /api/v1/platform-settings, admin-only).
export function usePlatformSettings() {
  return useQuery({
    queryKey: ['platform-settings'],
    queryFn: async () => unwrap(await apiClient.GET('/api/v1/platform-settings')),
  })
}

// The rules the platform ships with; the fallback while the public subset is loading or gone.
const SHIPPED_PASSWORD_POLICY: PublicPasswordPolicyResponse = {
  min_length: 8,
  require_uppercase: false,
  require_digit: false,
  require_symbol: false,
}

// Anonymous-safe subset of the same singleton (GET /api/v1/platform-settings/public, no auth) —
// drives whether the login/register screens offer sign-up and what they say about passwords.
// Fails open on error: the sign-up path stays visible and the password rules read as the shipped
// ones (hiding and tightening are the exceptions, and the backend enforces both regardless of what
// the UI shows), so errors are suppressed rather than toasted at a visitor. The tags switch is the
// exception and fails closed — see `useConversationTagsEnabled`. While the read is still
// pending `signup_enabled` fails open the same way, but the password callers hold their rendering
// off instead — see `usePasswordPolicy`. The read carries a deadline so that window is bounded.
// `apiClient` sets no timeout, so a hung read would never reach the error branch that falls back to
// the shipped rules, and the requirements list would sit on its placeholder indefinitely. Bounding
// the read is what makes that placeholder transient; with the client's `retry: 1` a hang settles in
// roughly twice this.
const READ_TIMEOUT_MS = 5_000

function usePublicPlatformSettings() {
  return useQuery<PublicPlatformSettingsResponse>({
    // The settings mutation writes this entry from its response rather than invalidating it (see
    // mutations.ts): the endpoint is browser-cacheable, so a refetch could return the old copy.
    queryKey: ['platform-settings', 'public'],
    queryFn: async ({ signal }) =>
      unwrap(
        await apiClient.GET('/api/v1/platform-settings/public', {
          // Keep the query's own cancellation; add the deadline on top of it.
          signal: AbortSignal.any([signal, AbortSignal.timeout(READ_TIMEOUT_MS)]),
        }),
      ),
    meta: { suppressErrorToast: true },
  })
}

// Off until the read succeeds, failure included: shown tags claim context the model got, and on an
// instance with tags off that claim would be false.
export function useConversationTagsEnabled(): boolean {
  return usePublicPlatformSettings().data?.conversation_tags_enabled ?? false
}

// The switch reads as off when its read fails, yet the backend still follows its own setting. A page
// that sends prompts says so, since tags saved on a conversation may be going out unseen.
export function useConversationTagsUnknown(): boolean {
  return usePublicPlatformSettings().isError
}

export function useSignupEnabled(): boolean {
  return usePublicPlatformSettings().data?.signup_enabled ?? true
}

// `isPending` is part of the answer, not a detail: the fallback is indistinguishable from a real
// shipped-policy read, so a caller that rendered the rules before the query settles would state the
// looser policy and then flip. Validation deliberately does not wait: the callers build their
// schema from the fallback while pending, so a submit in that window is checked against the looser
// rules and a password the configured policy refuses comes back as a 400 on the field — cheaper
// than disabling an anonymous recovery screen for as long as the read hangs.
export function usePasswordPolicy(): { policy: PublicPasswordPolicyResponse; isPending: boolean } {
  const query = usePublicPlatformSettings()
  return {
    policy: query.data?.password_policy ?? SHIPPED_PASSWORD_POLICY,
    isPending: query.isPending,
  }
}

// The client logo, one key per theme, each falling back to the other when only one is set. An
// organization's logo wins over the instance's: on `/o/<slug>` the slug's organization, once signed
// in the caller's own. `pending` lets a caller hold its slot instead of flashing the default brand.
export function useClientLogo(): { pending: boolean; light?: string; dark?: string } {
  const instance = usePublicPlatformSettings()
  // Lowercased: the link is typed by hand, and slugs are lowercase only.
  const slug = useParams<{ slug?: string }>().slug?.toLowerCase()
  const branding = useOrganizationBranding(slug)
  // Read without `useAuth`, which throws outside a provider: the auth pages render without one in tests.
  const user = useContext(AuthContext)?.user
  const org = slug ? branding.data : user?.organization
  for (const source of [org, instance.data]) {
    const light = source?.logo_light_key ?? undefined
    const dark = source?.logo_dark_key ?? undefined
    if (light || dark) return { pending: false, light: light ?? dark, dark: dark ?? light }
  }
  return { pending: instance.isPending || (!!slug && branding.isPending) }
}
