// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { AppContext } from '../../../context/AppContext'
import { appReducer, createInitialState } from '../../../state/appReducer'
import MobileListTab from '../MobileListTab'

// 遅延中のフィルタには前回の目的が残っている状態を再現する。
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, useDeferredValue: (filters) => ({ ...filters, purposeFilter: '' }) }
})
vi.mock('maplibre-gl', async () => {
  const { createMapLibreMock } = await import('../../../test/maplibreMock')
  return createMapLibreMock()
})
vi.mock('../../../utils/resultThumbs', () => ({
  getCachedThumb: () => 'data:image/png;base64,AA==',
  queueThumb: vi.fn(async () => null),
}))

afterEach(cleanup)

describe('検索目的と遅延フィルタ', () => {
  it('前回の絞り込みが残る間も、新しい食べる検索に書店を表示しない', () => {
    const actions = [
      { type: 'SET_SEARCH_SOURCE', payload: 'map' },
      { type: 'SET_SIMPLE_SEARCH', payload: { purpose: '食べる' } },
      { type: 'SET_RESULTS', payload: [
        { type: 'node', id: 10, lat: 34.7, lon: 135.5, tags: { name: '喫茶店のテスト', amenity: 'cafe' } },
        { type: 'node', id: 11, lat: 34.7, lon: 135.5, tags: { name: '書店のテスト', shop: 'books' } },
      ] },
      { type: 'SET_STATUS', payload: 'success' },
    ]
    const state = actions.reduce(appReducer, createInitialState())
    render(<AppContext.Provider value={{ state, dispatch: vi.fn() }}><MobileListTab /></AppContext.Provider>)
    expect(screen.getByRole('heading', { name: '喫茶店のテスト' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: '書店のテスト' })).toBeNull()
  })
})
