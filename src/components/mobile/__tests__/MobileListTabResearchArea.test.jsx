// @vitest-environment jsdom
/**
 * (このエリアで再検索) MobileListTab
 *
 * - 地図モードの結果で「このエリアで再検索」ボタンをクリックすると、useSearch の
 *   search が地図の表示範囲を bbox にした criteria（buildSearchCriteria 経由）で
 *   呼ばれる
 * - 自治体モードの結果とサンプル検索の結果ではボタンが表示されない
 * - POI一覧・バリアフリー一覧の両方でボタンが出る
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { AppContext } from '../../../context/AppContext'
import { appReducer, createInitialState } from '../../../state/appReducer'
import MobileListTab from '../MobileListTab'

// MapLibre GLはWebGLが必要でjsdomでは初期化できないためモジュール全体をモックする
const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

// useSearch をモックして search() の呼び出しを検証する
const searchMockState = vi.hoisted(() => ({ search: vi.fn() }))
vi.mock('../../../hooks/useSearch', () => ({
  useSearch: () => ({ search: searchMockState.search }),
}))

const cafeA = { type: 'node', id: 1, name: 'カフェA', lat: 34.8, lon: 135.4, tags: { amenity: 'cafe', name: 'カフェA' } }
const park = { type: 'node', id: 2, name: '中央公園', lat: 34.9, lon: 135.5, tags: { leisure: 'park', name: '中央公園' } }
const bfFootway = {
  type: 'way',
  id: 100,
  name: '中央通り歩道',
  lat: 34.003333,
  lon: 135.01,
  tags: { highway: 'footway', tactile_paving: 'yes', name: '中央通り歩道' },
  osmId: 'way/100',
  bf: { kind: 'way', tactile: 'yes', lengthM: 152, kerb: null, hasSound: false, hasVibration: false, geometry: [[135.0, 34.0], [135.01, 34.01], [135.02, 34.0]] }
}

function Harness({ preActions = [], log = [], children }) {
  const [state, rawDispatch] = React.useReducer(
    appReducer,
    preActions,
    (acts) => acts.reduce((s, a) => appReducer(s, a), createInitialState())
  )
  const dispatch = (a) => {
    log.push(a)
    rawDispatch(a)
  }
  return (
    <AppContext.Provider value={{ state, dispatch }}>
      {children || <MobileListTab />}
    </AppContext.Provider>
  )
}

// モック地図の表示範囲（既定bbox）を boundsToBbox() で変換した期待値
const EXPECTED_BBOX = { south: 34.8, west: 135.4, north: 34.9, east: 135.6 }

describe('MobileListTab: このエリアで再検索 (onResearchArea)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    if (mockState.api) mockState.api.resetState()
  })
  afterEach(() => cleanup())

  it('POI一覧（地図モード）: ボタンをクリックすると search が表示範囲の bbox を持つ criteria で呼ばれる', async () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeA, park] },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)

    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    // 地図の生成と load の完了を待つ
    await waitFor(() => {
      const map = mockState.api._state.maps[0]
      expect(map).toBeTruthy()
      expect(map._sources.get('results')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'このエリアで再検索' }))
    expect(searchMockState.search).toHaveBeenCalledTimes(1)
    const criteria = searchMockState.search.mock.calls[0][0]
    expect(criteria.ok).toBe(true)
    expect(criteria.bbox).toEqual(EXPECTED_BBOX)
    expect(criteria.searchSource).toBe('map')
  })

  it('バリアフリー一覧（地図モード）: ボタンをクリックすると search が表示範囲の bbox を持つ criteria で呼ばれる', async () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [bfFootway] },
      { type: 'SET_RESULT_KIND', payload: 'barrier_free' },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)

    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    await waitFor(() => {
      const map = mockState.api._state.maps[0]
      expect(map).toBeTruthy()
      expect(map._sources.get('barrier-free')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'このエリアで再検索' }))
    expect(searchMockState.search).toHaveBeenCalledTimes(1)
    const criteria = searchMockState.search.mock.calls[0][0]
    expect(criteria.ok).toBe(true)
    expect(criteria.bbox).toEqual(EXPECTED_BBOX)
  })

  it('自治体モードの結果ではボタンが表示されない', () => {
    render(<Harness preActions={[
      { type: 'SET_SEARCH_SOURCE', payload: 'municipality' },
      { type: 'SET_RESULTS', payload: [cafeA, park] },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)

    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    expect(screen.queryByRole('button', { name: 'このエリアで再検索' })).toBeNull()
  })

  it('サンプル検索の結果ではボタンが表示されない', () => {
    render(<Harness preActions={[
      { type: 'SET_RESULTS', payload: [cafeA, park], sample: { label: 'サンプル', place: '大阪市' } },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)

    fireEvent.click(screen.getByRole('button', { name: 'マップ' }))
    expect(screen.queryByRole('button', { name: 'このエリアで再検索' })).toBeNull()
  })
})
