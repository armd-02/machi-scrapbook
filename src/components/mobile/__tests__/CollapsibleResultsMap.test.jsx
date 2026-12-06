// @vitest-environment jsdom
/**
 * (このエリアで再検索) CollapsibleResultsMap: onResearchArea prop
 *
 * - onResearchArea を渡している場合: 地図が開いている間に地図エリアの上部中央に
 *   「このエリアで再検索」ボタンが表示される
 * - onResearchArea を渡していない場合: ボタンは表示されない（メモ帳マップ・
 *   公開マップの利用箇所は従来どおり）
 * - クリック時: 地図の表示範囲（map.getBounds()）を boundsToBbox() で
 *   {south, west, north, east} に変換して onResearchArea(bbox) を呼ぶ
 * - 折りたたみ中はボタンが出ない。最大化（ポータル表示）中もボタンが見える
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react'
import { AppContext } from '../../../context/AppContext'
import { appReducer, createInitialState } from '../../../state/appReducer'
import CollapsibleResultsMap from '../CollapsibleResultsMap'

// MapLibre GLはWebGLが必要でjsdomでは初期化できないためモジュール全体をモックする
const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

const poiA = { type: 'node', id: 1, name: 'カフェA', lat: 34.8, lon: 135.4, tags: { amenity: 'cafe', name: 'カフェA' } }

// モック地図の表示範囲（既定bbox）を boundsToBbox() で変換した期待値
const EXPECTED_BBOX = { south: 34.8, west: 135.4, north: 34.9, east: 135.6 }

// MobileResultsMap は useApp を使うため AppContext.Provider を必要とする
function Provider({ children }) {
  const [state] = React.useReducer(appReducer, createInitialState())
  return (
    <AppContext.Provider value={{ state, dispatch: () => {} }}>
      {children}
    </AppContext.Provider>
  )
}

describe('CollapsibleResultsMap: このエリアで再検索 (onResearchArea)', () => {
  beforeEach(() => {
    if (mockState.api) mockState.api.resetState()
  })
  afterEach(() => cleanup())

  it('onResearchArea を渡しているときは地図が開いている間に「このエリアで再検索」ボタンが表示される', () => {
    render(
      <Provider>
        <CollapsibleResultsMap results={[poiA]} initiallyOpen showWindowControls onResearchArea={vi.fn()} />
      </Provider>
    )
    expect(screen.getByRole('button', { name: 'このエリアで再検索' })).toBeTruthy()
  })

  it('onResearchArea を渡していないときはボタンが表示されない', () => {
    render(
      <Provider>
        <CollapsibleResultsMap results={[poiA]} initiallyOpen showWindowControls />
      </Provider>
    )
    expect(screen.queryByRole('button', { name: 'このエリアで再検索' })).toBeNull()
  })

  it('折りたたみ中はボタンが出ない。展開すると出る', () => {
    render(
      <Provider>
        <CollapsibleResultsMap results={[poiA]} showWindowControls onResearchArea={vi.fn()} />
      </Provider>
    )
    expect(screen.queryByRole('button', { name: 'このエリアで再検索' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /地図を表示/ }))
    expect(screen.getByRole('button', { name: 'このエリアで再検索' })).toBeTruthy()
  })

  it('クリックすると地図の表示範囲（getBounds）を boundsToBbox() で変換した bbox が onResearchArea に渡される', async () => {
    const onResearchArea = vi.fn()
    render(
      <Provider>
        <CollapsibleResultsMap results={[poiA]} initiallyOpen showWindowControls onResearchArea={onResearchArea} />
      </Provider>
    )
    // 地図の生成と load の完了を待つ（load の際にソースが作られる）
    await waitFor(() => {
      const map = mockState.api._state.maps[0]
      expect(map).toBeTruthy()
      expect(map._sources.get('results')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'このエリアで再検索' }))
    expect(onResearchArea).toHaveBeenCalledTimes(1)
    expect(onResearchArea).toHaveBeenCalledWith(EXPECTED_BBOX)
  })

  it('最大化（ポータル表示）中でもボタンが見える', () => {
    render(
      <Provider>
        <CollapsibleResultsMap results={[poiA]} initiallyOpen showWindowControls onResearchArea={vi.fn()} />
      </Provider>
    )
    fireEvent.click(screen.getByRole('button', { name: '地図を最大化' }))
    expect(screen.getByRole('button', { name: 'このエリアで再検索' })).toBeTruthy()
  })
})


describe('CollapsibleResultsMap: 中心の通知', () => {
  beforeEach(() => mockState.api?.resetState())
  afterEach(() => cleanup())

  it('初期表示と moveend で中心を通知し、閉じるとリスナーを解除する', async () => {
    const onViewportChange = vi.fn()
    render(<Provider><CollapsibleResultsMap results={[poiA]} initiallyOpen onViewportChange={onViewportChange} /></Provider>)
    await waitFor(() => expect(onViewportChange).toHaveBeenCalled())
    const map = mockState.api._state.maps[0]
    const center = map.getCenter()
    expect(onViewportChange.mock.calls[0][0]).toEqual([center.lng, center.lat])
    map._options.center = [139.75, 35.68]
    act(() => map.fire('moveend'))
    expect(onViewportChange).toHaveBeenLastCalledWith([139.75, 35.68])
    fireEvent.click(screen.getByRole('button', { name: /地図を隠す/ }))
    onViewportChange.mockClear()
    act(() => map.fire('moveend'))
    expect(onViewportChange).not.toHaveBeenCalled()
  })
})

describe('CollapsibleResultsMap: 中心マーカー（center prop の通過とメモ帳側）', () => {
  beforeEach(() => mockState.api?.resetState())
  afterEach(() => cleanup())

  it('center prop を渡すと、地図の search-center ソースにデータが入る（props で明示的に渡す）', async () => {
    render(
      <Provider>
        <CollapsibleResultsMap results={[poiA]} initiallyOpen center={{ lat: 34.8, lon: 135.4 }} />
      </Provider>
    )
    await waitFor(() => {
      const map = mockState.api._state.maps[0]
      expect(map._sources.get('search-center')).toBeTruthy()
      expect(map._sources.get('search-center')._data.features).toHaveLength(1)
      expect(map._sources.get('search-center')._data.features[0].geometry.coordinates).toEqual([135.4, 34.8])
    })
  })

  it('center prop を渡さないと（メモ帳側）マーカーは出ない', async () => {
    render(
      <Provider>
        <CollapsibleResultsMap results={[poiA]} initiallyOpen />
      </Provider>
    )
    await waitFor(() => {
      const map = mockState.api._state.maps[0]
      expect(map._sources.get('search-center')).toBeTruthy()
      expect(map._sources.get('search-center')._data.features).toHaveLength(0)
    })
  })
})
