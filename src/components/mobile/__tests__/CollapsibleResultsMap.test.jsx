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

    // (design-p3) 見出しの絵文字🗺️は廃止: 線画の地図アイコン（svg）＋タイトル表示
    const toggle = screen.getByRole('button', { name: /地図を表示/ })
    expect(toggle.querySelector('svg[aria-hidden="true"]')).toBeTruthy()
    fireEvent.click(toggle)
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
    // 第2引数に現在のズームも渡す（追加パネルの位置選択マップへの引き継ぎ用）
    expect(onViewportChange.mock.calls[0][1]).toBe(map.getZoom())
    map._options.center = [139.75, 35.68]
    act(() => map.fire('moveend'))
    expect(onViewportChange).toHaveBeenLastCalledWith([139.75, 35.68], map.getZoom())
    fireEvent.click(screen.getByRole('button', { name: /地図を隠す/ }))
    onViewportChange.mockClear()
    act(() => map.fire('moveend'))
    expect(onViewportChange).not.toHaveBeenCalled()
  })
})

describe('CollapsibleResultsMap: ピンタップでの最大化解除・見出し削除', () => {
  beforeEach(() => mockState.api?.resetState())
  afterEach(() => cleanup())

  // 地図上のピンをタップしたとき-mobileResultsMap-が地図イベントから発火する形を再現する
  const tapPin = (key) => {
    const map = mockState.api._state.maps.at(-1)
    act(() => {
      map.fire('click', 'poi-icon', {
        features: [{ type: 'Feature', properties: { key }, geometry: { type: 'Point', coordinates: [135.4, 34.8] } }]
      })
    })
  }

  it('非最大化中はピンタップで onMarkerClick が結果を受け取る（最大化状態は変わらない）', async () => {
    const onMarkerClick = vi.fn()
    render(<Provider><CollapsibleResultsMap results={[poiA]} initiallyOpen showWindowControls onMarkerClick={onMarkerClick} /></Provider>)
    await waitFor(() => expect(mockState.api._state.maps.at(-1)?._sources.get('results')).toBeTruthy())
    tapPin('node/1')
    expect(onMarkerClick).toHaveBeenCalledTimes(1)
    expect(onMarkerClick.mock.calls[0][0]).toBe(poiA)
    expect(document.querySelector('.results-map-panel').className).not.toContain('fixed')
  })

  it('最大化中にピンをタップすると最大化が解除され、onMarkerClick が結果を受け取る', async () => {
    const onMarkerClick = vi.fn()
    render(<Provider><CollapsibleResultsMap results={[poiA]} initiallyOpen showWindowControls onMarkerClick={onMarkerClick} /></Provider>)
    await waitFor(() => expect(mockState.api._state.maps.at(-1)?._sources.get('results')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '地図を最大化' }))
    const panel = () => document.querySelector('.results-map-panel')
    expect(panel().className).toContain('fixed')
    // 最大化でパネルがポータルへ移り地図が張り替えられるため、
    // 新しい地図の load（クリックハンドラ登録）を待つ
    await waitFor(() => expect(mockState.api._state.maps.at(-1)._sources.get('results')).toBeTruthy())
    tapPin('node/1')
    expect(onMarkerClick).toHaveBeenCalledTimes(1)
    expect(onMarkerClick.mock.calls[0][0]).toBe(poiA)
    // 最大化が解除され（fixed が外れ）、ボタンが「最大化」に戻る
    expect(panel().className).not.toContain('fixed')
    expect(screen.getByRole('button', { name: '地図を最大化' })).toBeTruthy()
  })

  it('表示中のパネルに旧絵文字見出し（🗺️ 検索結果マップ）が出ない（見出しは線画アイコン＋文言に改修済み。ボタンは残る）', () => {
    render(<Provider><CollapsibleResultsMap results={[poiA]} initiallyOpen showWindowControls /></Provider>)
    expect(screen.queryByText('🗺️ 検索結果マップ')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '地図を最大化' }))
    expect(screen.queryByText('🗺️ 検索結果マップ')).toBeNull()
    expect(screen.getByRole('button', { name: '地図を元の大きさに戻す' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '地図を閉じる' })).toBeTruthy()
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

// ===== (公開マップ初期表示で大阪を見せない) fitInitialResults prop（ユーザー依頼 2026-12-18） =====
describe('CollapsibleResultsMap: 公開マップ初期表示（fitInitialResults prop）', () => {
  beforeEach(() => {
    if (mockState.api) mockState.api.resetState()
  })
  afterEach(() => cleanup())

  it('fitInitialResults を渡すと初期カメラがデータ範囲（bounds）で、大阪中心ではない', () => {
    render(
      <Provider>
        <CollapsibleResultsMap results={[poiA]} initiallyOpen fitInitialResults />
      </Provider>
    )
    const map = mockState.api._state.maps[0]
    expect(map).toBeTruthy()
    // マップ生成時のカメラにデータ範囲の bounds が入り、大阪中心（center）ではない
    expect(map._options.bounds).toBeTruthy()
    expect(map._options.center).toBeUndefined()
  })

  it('fitInitialResults を渡さないと従来の挙動（大阪 DEFAULT_CENTER・zoom 12）のまま', () => {
    render(
      <Provider>
        <CollapsibleResultsMap results={[poiA]} initiallyOpen />
      </Provider>
    )
    const map = mockState.api._state.maps[0]
    expect(map).toBeTruthy()
    expect(map._options.center).toEqual([135.5023, 34.6937])
    expect(map._options.zoom).toBe(12)
    expect(map._options.bounds).toBeUndefined()
  })
})

describe('CollapsibleResultsMap: 公開マップのクラスタ表示（clusterPoi prop）', () => {
  beforeEach(() => {
    if (mockState.api) mockState.api.resetState()
  })
  afterEach(() => cleanup())

  it('clusterPoi を渡すと results ソースが重なり基準でクラスタ化される（clusterRadius 44・clusterMaxZoom 14）', async () => {
    render(
      <Provider>
        <CollapsibleResultsMap results={[poiA]} initiallyOpen clusterPoi />
      </Provider>
    )
    // ソース／レイヤは地図の load 後（非同期）に追加される
    await waitFor(() => {
      expect(mockState.api._state.maps[0]._sources.get('results')).toBeTruthy()
    })
    const map = mockState.api._state.maps[0]
    const src = map._sources.get('results')
    expect(src.cluster).toBe(true)
    expect(src.clusterRadius).toBe(44)
    expect(src.clusterMaxZoom).toBe(14)
    // クラスタ円＋件数ラベルのレイヤが追加され、通常ピンレイヤには
    // クラスタポイント除外フィルタが付く
    const ids = map._layers.map((l) => l.id)
    expect(ids).toContain('poi-cluster')
    expect(ids).toContain('poi-cluster-count')
    const icon = map._layers.find((l) => l.id === 'poi-icon')
    expect(icon.filter).toEqual(['all', ['!', ['has', 'point_count']], ['!=', ['get', 'icon'], '']])
  })

  it('clusterPoi を渡さないと（検索結果・メモ帳等は従来どおり）クラスタ無効のまま', async () => {
    render(
      <Provider>
        <CollapsibleResultsMap results={[poiA]} initiallyOpen />
      </Provider>
    )
    await waitFor(() => {
      expect(mockState.api._state.maps[0]._sources.get('results')).toBeTruthy()
    })
    const map = mockState.api._state.maps[0]
    const src = map._sources.get('results')
    expect(src.cluster).toBeFalsy()
    expect(map._layers.map((l) => l.id)).not.toContain('poi-cluster')
  })
})
