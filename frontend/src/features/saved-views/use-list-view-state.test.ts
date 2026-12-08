import { describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { authWrapper, AUTH_USER_ID } from '@/lib/auth/auth.testutils'
import { useListViewState } from './use-list-view-state'

type Filters = { status: string; role: string }
const DEFAULT_FILTERS: Filters = { status: '', role: '' }

const STORAGE_KEY = `red.list-view.${AUTH_USER_ID}.evaluations`

function setup(wrapper = authWrapper([])) {
  return renderHook(
    () =>
      useListViewState<Filters>({
        resource: 'evaluations',
        defaultFilters: DEFAULT_FILTERS,
        defaultOrderBy: '-created_at',
      }),
    { wrapper },
  )
}

describe('useListViewState', () => {
  it('starts at defaults', () => {
    const { result } = setup()
    expect(result.current.search).toBe('')
    expect(result.current.filters).toEqual(DEFAULT_FILTERS)
    expect(result.current.orderBy).toBe('-created_at')
    expect(result.current.hiddenColumns).toEqual([])
    expect(result.current.offset).toBe(0)
  })

  it('commitSearch trims the draft and resets offset', () => {
    const { result } = setup()
    act(() => result.current.setOffset(40))
    act(() => result.current.setSearchDraft('  hello  '))
    act(() => result.current.commitSearch())
    expect(result.current.search).toBe('hello')
    expect(result.current.offset).toBe(0)
  })

  it('setFilter updates one key and resets offset', () => {
    const { result } = setup()
    act(() => result.current.setOffset(20))
    act(() => result.current.setFilter('status', 'published'))
    expect(result.current.filters).toEqual({ status: 'published', role: '' })
    expect(result.current.offset).toBe(0)
  })

  it('setOrderBy updates the token and resets offset', () => {
    const { result } = setup()
    act(() => result.current.setOffset(20))
    act(() => result.current.setOrderBy('title'))
    expect(result.current.orderBy).toBe('title')
    expect(result.current.offset).toBe(0)
  })

  it('serialize captures search/filters/order_by/hidden_columns and omits offset', () => {
    const { result } = setup()
    act(() => result.current.setSearchDraft('term'))
    act(() => result.current.commitSearch())
    act(() => result.current.setFilter('status', 'draft'))
    act(() => result.current.setHiddenColumns(['created_at']))
    const state = result.current.serialize()
    expect(state).toEqual({
      order_by: '-created_at',
      filters: { status: 'draft', role: '' },
      hidden_columns: ['created_at'],
      search: 'term',
    })
    expect(state).not.toHaveProperty('offset')
  })

  it('serialize emits null search when empty', () => {
    const { result } = setup()
    expect(result.current.serialize().search).toBeNull()
  })

  it('apply restores every field, syncs the draft, and resets offset', () => {
    const { result } = setup()
    act(() => result.current.setOffset(60))
    act(() =>
      result.current.apply({
        order_by: 'title',
        filters: { status: 'approved', role: 'admin' },
        hidden_columns: ['group'],
        search: 'restored',
      }),
    )
    expect(result.current.search).toBe('restored')
    expect(result.current.searchDraft).toBe('restored')
    expect(result.current.filters).toEqual({ status: 'approved', role: 'admin' })
    expect(result.current.orderBy).toBe('title')
    expect(result.current.hiddenColumns).toEqual(['group'])
    expect(result.current.offset).toBe(0)
  })

  it('apply fills missing filter keys from defaults and falls back on empty state', () => {
    const { result } = setup()
    act(() => result.current.apply({ filters: { status: 'new' } }))
    expect(result.current.filters).toEqual({ status: 'new', role: '' })
    expect(result.current.orderBy).toBe('-created_at')
    expect(result.current.search).toBe('')
    expect(result.current.hiddenColumns).toEqual([])
  })

  it('reset returns to defaults', () => {
    const { result } = setup()
    act(() =>
      result.current.apply({ search: 'x', filters: { status: 'y', role: 'z' }, order_by: 'title' }),
    )
    act(() => result.current.reset())
    expect(result.current.search).toBe('')
    expect(result.current.searchDraft).toBe('')
    expect(result.current.filters).toEqual(DEFAULT_FILTERS)
    expect(result.current.orderBy).toBe('-created_at')
  })

  it('isDirty is false at defaults and true once anything changes', () => {
    const { result } = setup()
    expect(result.current.isDirty).toBe(false)

    act(() => result.current.setFilter('status', 'published'))
    expect(result.current.isDirty).toBe(true)

    act(() => result.current.reset())
    expect(result.current.isDirty).toBe(false)

    act(() => result.current.setHiddenColumns(['created_at']))
    expect(result.current.isDirty).toBe(true)
  })

  it('isDirty tracks search and sort independently of offset', () => {
    const { result } = setup()
    act(() => result.current.setOffset(40))
    expect(result.current.isDirty).toBe(false)

    act(() => result.current.setSearchDraft('term'))
    act(() => result.current.commitSearch())
    expect(result.current.isDirty).toBe(true)

    act(() => result.current.reset())
    act(() => result.current.setOrderBy('title'))
    expect(result.current.isDirty).toBe(true)
  })

  it('starts with and resets to the default hidden columns, and is not dirty there', () => {
    const DEFAULT_HIDDEN = ['organization']
    const { result } = renderHook(
      () =>
        useListViewState<Filters>({
          resource: 'evaluations',
          defaultFilters: DEFAULT_FILTERS,
          defaultHiddenColumns: DEFAULT_HIDDEN,
        }),
      { wrapper: authWrapper([]) },
    )
    expect(result.current.hiddenColumns).toEqual(['organization'])
    expect(result.current.isDirty).toBe(false)

    act(() => result.current.setHiddenColumns([]))
    expect(result.current.isDirty).toBe(true)
    act(() => result.current.reset())
    expect(result.current.hiddenColumns).toEqual(['organization'])
  })

  it('remembers the choices after the list unmounts, without the offset', () => {
    const first = setup()
    act(() => first.result.current.setHiddenColumns(['created_at']))
    act(() => first.result.current.setFilter('status', 'draft'))
    act(() => first.result.current.setOffset(40))
    first.unmount()

    const { result } = setup()
    expect(result.current.hiddenColumns).toEqual(['created_at'])
    expect(result.current.filters).toEqual({ status: 'draft', role: '' })
    expect(result.current.orderBy).toBe('-created_at')
    expect(result.current.offset).toBe(0)
  })

  it('keeps each user and each list apart', () => {
    const first = setup()
    act(() => first.result.current.setHiddenColumns(['created_at']))
    first.unmount()

    const otherUser = setup(authWrapper([], [], null, { user: { id: 'someone-else' } }))
    expect(otherUser.result.current.hiddenColumns).toEqual([])

    const otherList = renderHook(
      () => useListViewState<Filters>({ resource: 'users', defaultFilters: DEFAULT_FILTERS }),
      { wrapper: authWrapper([]) },
    )
    expect(otherList.result.current.hiddenColumns).toEqual([])
  })

  it('keeps columns for later sessions, search, filters and sort only for this tab', () => {
    const first = setup()
    act(() => first.result.current.setHiddenColumns(['created_at']))
    act(() => first.result.current.setOrderBy('title'))
    act(() => first.result.current.setFilter('status', 'draft'))
    act(() => first.result.current.setSearchDraft('term'))
    act(() => first.result.current.commitSearch())
    first.unmount()
    sessionStorage.clear()

    const { result } = setup()
    expect(result.current.hiddenColumns).toEqual(['created_at'])
    expect(result.current.orderBy).toBe('-created_at')
    expect(result.current.filters).toEqual(DEFAULT_FILTERS)
    expect(result.current.search).toBe('')
  })

  it('does not bring back a sort without the filter it was paired with', () => {
    const first = setup()
    act(() => first.result.current.setFilter('status', 'deleted'))
    act(() => first.result.current.setOrderBy('-deleted_at'))
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    first.unmount()
    sessionStorage.clear()

    const { result } = setup()
    expect(result.current.filters).toEqual(DEFAULT_FILTERS)
    expect(result.current.orderBy).toBe('-created_at')
    expect(result.current.isDirty).toBe(false)
  })

  it('forgets the stored state once the list is back at its defaults', () => {
    const { result } = setup()
    act(() => result.current.setFilter('status', 'draft'))
    act(() => result.current.setHiddenColumns(['created_at']))
    expect(sessionStorage.getItem(STORAGE_KEY)).not.toBeNull()
    expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull()
    act(() => result.current.reset())
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('restores search into the draft, a non-default sort, and merges filters over defaults', () => {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ search: 'term', order_by: 'title', filters: { status: 'draft' } }),
    )
    const { result } = setup()
    expect(result.current.search).toBe('term')
    expect(result.current.searchDraft).toBe('term')
    expect(result.current.orderBy).toBe('title')
    expect(result.current.filters).toEqual({ status: 'draft', role: '' })
  })

  it('keeps a column the user unhid from the default hidden set', () => {
    const DEFAULT_HIDDEN = ['organization']
    const render = () =>
      renderHook(
        () =>
          useListViewState<Filters>({
            resource: 'evaluations',
            defaultFilters: DEFAULT_FILTERS,
            defaultHiddenColumns: DEFAULT_HIDDEN,
          }),
        { wrapper: authWrapper([]) },
      )
    const first = render()
    act(() => first.result.current.setHiddenColumns([]))
    first.unmount()

    expect(render().result.current.hiddenColumns).toEqual([])
  })

  it.each(
    [
      ['invalid JSON', '{not json'],
      ['an array', '["a"]'],
      ['a non-string search', '{"search": 5}'],
      ['a non-string sort', '{"order_by": 5}'],
      ['non-object filters', '{"filters": "abc"}'],
      ['non-array hidden columns', '{"hidden_columns": "created_at"}'],
    ].flatMap(([what, raw]) => [
      [what, 'localStorage', raw],
      [what, 'sessionStorage', raw],
    ]),
  )('starts from the defaults when the stored value is %s (%s)', (_, storage, raw) => {
    window[storage as 'localStorage' | 'sessionStorage'].setItem(STORAGE_KEY, raw!)
    const { result } = setup()
    expect(result.current.search).toBe('')
    expect(result.current.filters).toEqual(DEFAULT_FILTERS)
    expect(result.current.hiddenColumns).toEqual([])
    expect(result.current.isDirty).toBe(false)
  })
})
