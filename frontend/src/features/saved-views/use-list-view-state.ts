import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/lib/auth/auth-context'
import type { SavedViewResource, SavedViewState } from '@/lib/api/types'

// Compares with === — assumes primitive filter values (every list's
// defaultFilters holds only strings/booleans). An object/array value would never
// compare equal and would pin isDirty true, so keep filter values primitive.
function sameFilters(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].every((k) => a[k] === b[k])
}

// One list's captured state: committed search term, per-list filter values (an
// opaque object — the backend never interprets it), the sort token, hidden
// column ids, and the pagination offset. `searchDraft` mirrors the search box
// so the two-state (draft → commit-on-submit) pattern lives in one place.
//
// A named saved view serializes/restores everything EXCEPT the offset — a preset
// is a filter/sort/columns choice, not a page position, so `apply()` resets it.
// The same state is remembered per user and list, so leaving a list and coming back
// keeps it: hidden columns in localStorage (a preference); search, filters and sort in
// sessionStorage, i.e. this tab (the task at hand: a stale date range or search would silently
// skew the list days later, and the Deleted toggles pair a filter with a sort).
export type ListViewState<F extends Record<string, unknown>> = {
  search: string
  searchDraft: string
  filters: F
  orderBy: string | undefined
  hiddenColumns: string[]
  offset: number
  // True when search/filters/sort/hidden-columns differ from the defaults —
  // i.e. there is something for a "Reset" control to clear. Ignores offset.
  isDirty: boolean
  setSearchDraft: (value: string) => void
  commitSearch: () => void
  setFilter: <K extends keyof F>(key: K, value: F[K]) => void
  setOrderBy: (value: string) => void
  setOffset: (value: number) => void
  setHiddenColumns: (ids: string[]) => void
  serialize: () => SavedViewState
  apply: (state: SavedViewState) => void
  reset: () => void
}

const NONE_HIDDEN: string[] = []

const sameColumns = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id) => b.includes(id))

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isOptionalString = (v: unknown) => v == null || typeof v === 'string'

// Storage can be unavailable (private mode, quota) or hold a value of another shape (a later
// change to SavedViewState) — either way the list just starts from its defaults.
function readStored(storage: Storage, key: string): SavedViewState | null {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? 'null')
    if (!isPlainObject(parsed)) return null
    const { search, order_by, filters, hidden_columns } = parsed
    const valid =
      isOptionalString(search) &&
      isOptionalString(order_by) &&
      (filters == null || isPlainObject(filters)) &&
      (hidden_columns == null ||
        (Array.isArray(hidden_columns) && hidden_columns.every((id) => typeof id === 'string')))
    return valid ? (parsed as SavedViewState) : null
  } catch {
    return null
  }
}

function writeStored(storage: Storage, key: string, state: SavedViewState | null) {
  try {
    if (state) storage.setItem(key, JSON.stringify(state))
    else storage.removeItem(key)
  } catch {
    // Not remembering a list's state is harmless.
  }
}

// `defaultFilters` and `defaultHiddenColumns` MUST be stable references (declare them at module
// scope) — they seed the state and are the fallback for apply()/reset().
export function useListViewState<F extends Record<string, unknown>>({
  resource,
  defaultFilters,
  defaultOrderBy,
  defaultHiddenColumns = NONE_HIDDEN,
}: {
  resource: SavedViewResource
  defaultFilters: F
  defaultOrderBy?: string
  defaultHiddenColumns?: string[]
}): ListViewState<F> {
  const { user } = useAuth()
  const storageKey = user ? `red.list-view.${user.id}.${resource}` : null
  // Read during the first render, not in an effect, so the first fetch already uses it.
  const [stored] = useState(() =>
    storageKey
      ? {
          ...readStored(sessionStorage, storageKey),
          hidden_columns: readStored(localStorage, storageKey)?.hidden_columns,
        }
      : null,
  )
  const [search, setSearch] = useState(stored?.search ?? '')
  const [searchDraft, setSearchDraft] = useState(stored?.search ?? '')
  const [filters, setFilters] = useState<F>(() =>
    stored?.filters
      ? ({ ...defaultFilters, ...(stored.filters as Partial<F>) } as F)
      : defaultFilters,
  )
  const [orderBy, setOrderByValue] = useState<string | undefined>(
    stored?.order_by ?? defaultOrderBy,
  )
  const [hiddenColumns, setHiddenColumns] = useState<string[]>(
    stored?.hidden_columns ?? defaultHiddenColumns,
  )
  const [offset, setOffset] = useState(0)

  const commitSearch = useCallback(() => {
    setSearch(searchDraft.trim())
    setOffset(0)
  }, [searchDraft])

  const setFilter = useCallback(<K extends keyof F>(key: K, value: F[K]) => {
    setFilters((prev) => ({ ...prev, [key]: value }))
    setOffset(0)
  }, [])

  const setOrderBy = useCallback((value: string) => {
    setOrderByValue(value)
    setOffset(0)
  }, [])

  const serialize = useCallback(
    (): SavedViewState => ({
      order_by: orderBy ?? null,
      filters,
      hidden_columns: hiddenColumns,
      search: search.trim() || null,
    }),
    [orderBy, filters, hiddenColumns, search],
  )

  const apply = useCallback(
    (state: SavedViewState) => {
      const nextSearch = state.search ?? ''
      setSearch(nextSearch)
      setSearchDraft(nextSearch)
      // Merge over defaults so a view written before a filter existed still fills
      // every key; unknown stored keys are harmless (the query ignores them).
      setFilters({ ...defaultFilters, ...(state.filters as Partial<F>) } as F)
      setOrderByValue(state.order_by ?? defaultOrderBy)
      // The API always fills `hidden_columns`, so a view saved before a default existed keeps what
      // its author saw; the fallback only covers a hand-built state.
      setHiddenColumns(state.hidden_columns ?? defaultHiddenColumns)
      setOffset(0)
    },
    [defaultFilters, defaultOrderBy, defaultHiddenColumns],
  )

  const reset = useCallback(() => {
    setSearch('')
    setSearchDraft('')
    setFilters(defaultFilters)
    setOrderByValue(defaultOrderBy)
    setHiddenColumns(defaultHiddenColumns)
    setOffset(0)
  }, [defaultFilters, defaultOrderBy, defaultHiddenColumns])

  const columnsDirty = !sameColumns(hiddenColumns, defaultHiddenColumns)
  const queryDirty =
    search.trim() !== '' || orderBy !== defaultOrderBy || !sameFilters(filters, defaultFilters)
  const isDirty = columnsDirty || queryDirty

  // A part back at its defaults stores nothing, so a later change to those defaults still reaches it.
  useEffect(() => {
    if (!storageKey) return
    writeStored(localStorage, storageKey, columnsDirty ? { hidden_columns: hiddenColumns } : null)
  }, [storageKey, columnsDirty, hiddenColumns])

  useEffect(() => {
    if (!storageKey) return
    writeStored(
      sessionStorage,
      storageKey,
      queryDirty ? { filters, order_by: orderBy ?? null, search: search.trim() || null } : null,
    )
  }, [storageKey, queryDirty, filters, orderBy, search])

  return {
    search,
    searchDraft,
    filters,
    orderBy,
    hiddenColumns,
    offset,
    isDirty,
    setSearchDraft,
    commitSearch,
    setFilter,
    setOrderBy,
    setOffset,
    setHiddenColumns,
    serialize,
    apply,
    reset,
  }
}
