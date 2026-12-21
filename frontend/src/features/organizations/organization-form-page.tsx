import { useEffect, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { useOrganization } from './queries'
import { signInUrl } from './sign-in-link'
import { useCreateOrganization, useUpdateOrganization } from './mutations'
import { applyApiError } from '@/lib/api/form'
import { useUnsavedGuard } from '@/lib/use-unsaved-guard'
import { Breadcrumbs } from '@/components/shared/breadcrumbs'
import { PageHeader } from '@/components/shared/page-header'
import { FormField } from '@/components/shared/form-field'
import { ImageUploadField } from '@/components/shared/image-upload-field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent } from '@/components/ui/card'

// Mirrors the backend rule: the slug lands verbatim in the sign-in link.
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/

const schema = z.object({
  name: z.string().min(1, 'Required'),
  description: z.string(),
  slug: z
    .string()
    .trim()
    .refine(
      (v) => v === '' || (v.length >= 3 && v.length <= 63 && SLUG_RE.test(v)),
      'Use 3–63 lowercase letters, digits and single hyphens, e.g. acme-corp',
    ),
  // '' = no logo; sent as null.
  logo_light_key: z.string(),
  logo_dark_key: z.string(),
})
type FormValues = z.infer<typeof schema>

const EMPTY: FormValues = {
  name: '',
  description: '',
  slug: '',
  logo_light_key: '',
  logo_dark_key: '',
}

export function OrganizationFormPage() {
  const { id } = useParams<{ id: string }>()
  const isEdit = Boolean(id)
  const navigate = useNavigate()
  const existing = useOrganization(id ?? '')
  const create = useCreateOrganization()
  const update = useUpdateOrganization(id ?? '')

  const { register, handleSubmit, reset, setError, setValue, control, formState } =
    useForm<FormValues>({
      resolver: zodResolver(schema),
      defaultValues: EMPTY,
    })
  const logoLight = useWatch({ control, name: 'logo_light_key' })
  const logoDark = useWatch({ control, name: 'logo_dark_key' })
  const slug = useWatch({ control, name: 'slug' })
  const [uploads, setUploads] = useState(0)
  const trackUpload = (busy: boolean) => setUploads((n) => n + (busy ? 1 : -1))

  useEffect(() => {
    const o = existing.data
    if (!o) return
    reset({
      name: o.name,
      description: o.description ?? '',
      slug: o.slug ?? '',
      logo_light_key: o.logo_light_key ?? '',
      logo_dark_key: o.logo_dark_key ?? '',
    })
  }, [existing.data, reset])

  useUnsavedGuard(formState.isDirty || uploads > 0)

  const onSubmit = handleSubmit(async (v) => {
    // Explicit null clears a field server-side; an empty string would not.
    const body = {
      name: v.name.trim(),
      description: v.description.trim() || null,
      slug: v.slug || null,
      logo_light_key: v.logo_light_key || null,
      logo_dark_key: v.logo_dark_key || null,
    }
    try {
      if (isEdit) {
        await update.mutateAsync(body)
        navigate(`/organizations/${id}`)
      } else {
        const created = await create.mutateAsync(body)
        navigate(`/organizations/${created.id}`)
      }
    } catch (err) {
      applyApiError(err, setError)
    }
  })

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2"
        onClick={() => navigate(isEdit ? `/organizations/${id}` : '/organizations')}
      >
        <ArrowLeft className="size-4" /> Back
      </Button>
      <PageHeader
        title={isEdit ? 'Edit organization' : 'New organization'}
        breadcrumbs={
          <Breadcrumbs
            items={[
              { label: 'Organizations', to: '/organizations' },
              { label: isEdit ? 'Edit' : 'New' },
            ]}
          />
        }
      />
      <Card>
        <CardContent className="pt-6">
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <FormField label="Name" htmlFor="name" error={formState.errors.name?.message}>
              <Input id="name" {...register('name')} />
            </FormField>
            <FormField
              label="Description (optional)"
              htmlFor="description"
              error={formState.errors.description?.message}
            >
              <Textarea id="description" rows={4} {...register('description')} />
            </FormField>
            <FormField
              label="Sign-in link (optional)"
              htmlFor="slug"
              error={formState.errors.slug?.message}
            >
              <Input id="slug" aria-describedby="slug-hint" {...register('slug')} />
            </FormField>
            <p id="slug-hint" className="text-muted-foreground -mt-2 text-xs">
              {slug && SLUG_RE.test(slug)
                ? `People signing in at ${signInUrl(slug)} see this organization’s logo.`
                : 'Gives this organization its own sign-in page that shows its logo.'}{' '}
              Anyone with the link can see the organization’s name and logo without signing in.
            </p>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Logo (optional)</p>
              <p className="text-muted-foreground text-xs">
                Shown on its sign-in page and in the menu for its members, next to the platform
                brand. PNG or WebP with a transparent background works best; with only one set, it
                is used in both themes.
              </p>
              <div className="grid gap-4 pt-1 sm:grid-cols-2">
                {(
                  [
                    // Each preview sits on the background it will be shown on.
                    ['logo_light_key', 'Light theme', logoLight, 'bg-white'],
                    ['logo_dark_key', 'Dark theme', logoDark, 'bg-zinc-950'],
                  ] as const
                ).map(([name, label, value, surface]) => (
                  <div key={name} className="space-y-1.5">
                    <p id={`${name}-label`} className="text-sm">
                      {label}
                    </p>
                    <ImageUploadField
                      value={value}
                      onChange={(key) => setValue(name, key, { shouldDirty: true })}
                      onUploadingChange={trackUpload}
                      labelId={`${name}-label`}
                      alt={`${label} logo`}
                      noun="logo"
                      previewClassName="h-24 w-52 object-contain p-2"
                      surfaceClassName={surface}
                    />
                  </div>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => navigate(-1)}>
                Cancel
              </Button>
              <Button type="submit" disabled={formState.isSubmitting || uploads > 0}>
                {formState.isSubmitting ? 'Saving…' : isEdit ? 'Save' : 'Create'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
