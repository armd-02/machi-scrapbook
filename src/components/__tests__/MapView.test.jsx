// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, act, cleanup } from '@testing-library/react'
import MapView, { bboxToOverlayGeoJSON } from '../MapView'
import { aroundSearchArea, squareBboxAround } from '../../utils/geo'
import { haversineKm } from '../../utils/nearbyCandidates'
import { AppContext } from '../../context/AppContext'
import { BASEMAP_STYLE } from '../../utils/mapStyle'

/**
 * MapLibre移行（Task 1）+ 検索後カメラ不動（Task 2）の検証
 *
 * - (Task 2) 検索実行（bboxSource='search'）ではfitBoundsを呼ばない。
 *   カメラ変更はURL復元由来（bboxSource='url'）の初回適用時のみ。
 * - (#xx) 検索範囲地図は地物（POI点・クラスタ・バリアフリー地物）を描画せず、
 *   クリックでポップアップも出さない（検索範囲矩形・中心マーカーのみ）。
 * - (#xx) 確定場所（bboxSource: geocode/municipality）の確定時は、従来のfitBounds
 *   ではなく中心点（searchCenterOf）へpanTo + zoomTo（ズームはbboxFitZoomで
 *   fitBounds相当の水準）し、中心マーカー（赤い◎、検索結果マップと同一の見た目）
 *   を中心点に表示する。確定されていない（bboxなし・検索/URL由来）ときはマーカーなし。
 * - (#xx) 検索範囲矩形（BBOXオーバーレイ）は確定場所（geocode/municipality）
 *   のbboxにのみ描画され、クリアで消える。検索由来・URL由来のbboxには描画しない。
 * - (a) OSMFJベクタタイルベースマップ（BASEMAP_STYLEオブジェクト、リモート取得なし）
 * - (#60) ウィンドウリサイズでmap.resize()
 */

// vi.mockファクトリはファイル先頭にホイスされるため、共通モックは動的importで参照。
// autoLoad: false → 'load'イベントをテストが制御して発火する。
const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock({ autoLoad: false })
  return mockState.api
})

class MockResizeObserver { observe() {} unobserve() {} disconnect() {} }

beforeEach(() => {
  global.ResizeObserver = global.ResizeObserver || MockResizeObserver
  if (mockState.api) mockState.api.resetState()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const BBOX_OSAKA = { south: 34.66, west: 135.47, north: 34.69, east: 135.5 }
const BBOX_KYOto = { south: 34.7, west: 135.48, north: 34.71, east: 135.49 }

const RESULTS = [
  {
    type: 'node', id: 9001, lat: 34.68, lon: 135.48,
    name: '<script>alert(1)</script>',
    tags: { name: '<script>alert(1)</script>', amenity: 'cafe', wheelchair: 'yes' }
  },
  {
    // overpass.jsのパイプラインはway/relationのcenterをトップレベルlat/lonに正規化する
    type: 'way', id: 9002, lat: 34.67, lon: 135.49, center: { lat: 34.67, lon: 135.49 },
    name: 'テストラーメン屋',
    tags: { name: 'テストラーメン屋', amenity: 'restaurant', cuisine: 'ramen' }
  }
]

function renderMap(state = {}, props = {}) {
  const fullState = {
    results: [], bbox: null, bboxSource: null,
    status: 'idle',
    ...state
  }
  const view = render(
    <AppContext.Provider value={{ state: fullState, dispatch: vi.fn() }}>
      <MapView {...props} />
    </AppContext.Provider>
  )
  return { view, state: fullState }
}

const getMap = () => mockState.api._state.maps.at(-1)
const fireLoad = () => act(() => { getMap().fire('load') })
const callsOf = (map, name) => map._calls.filter((c) => c.name === name)

describe('Task 2: 検索後のカメラ不変', () => {
  it('検索由来のbbox（bboxSource=search）ではfitBoundsを呼ばない', () => {
    renderMap({ bbox: BBOX_KYOto, bboxSource: 'search', results: RESULTS })
    fireLoad()
    expect(callsOf(getMap(), 'fitBounds')).toHaveLength(0)
    // 初期center/zoomもBBOXから派生しない（既定の大阪中心）
    const map = getMap()
    expect(map._options.center).toEqual([135.5023, 34.6937])
    expect(map._options.zoom).toBe(13)
  })

  it('URL復元由来のbbox（bboxSource=url）は初回ロード時のみfitBoundsする', () => {
    renderMap({ bbox: BBOX_OSAKA, bboxSource: 'url' })
    fireLoad()
    const fits = callsOf(getMap(), 'fitBounds')
    expect(fits).toHaveLength(1)
    // [[west, south], [east, north]]（MapLibreは{lng, lat}順）
    expect(fits[0].args[0]).toEqual([[135.47, 34.66], [135.5, 34.69]])
    expect(fits[0].args[1]).toEqual({ padding: 20 })
  })

  it('URL復元fit後に検索すると、再fitされない（カメラ位置・ズームは不変）', () => {
    const { view, state } = renderMap({ bbox: BBOX_OSAKA, bboxSource: 'url', results: RESULTS })
    fireLoad()
    expect(callsOf(getMap(), 'fitBounds')).toHaveLength(1)

    // 検索実行: 新規bbox（source=search）でstateが更新される
    const next = { ...state, bbox: BBOX_KYOto, bboxSource: 'search' }
    act(() => {
      view.rerender(
        <AppContext.Provider value={{ state: next, dispatch: vi.fn() }}>
          <MapView />
        </AppContext.Provider>
      )
    })

    // fitBoundsは初回の1件のみ（再fitなし）
    expect(callsOf(getMap(), 'fitBounds')).toHaveLength(1)
    // jumpToも呼ばれない（カメラ位置・ズームの変更なし）
    expect(callsOf(getMap(), 'jumpTo')).toHaveLength(0)
  })

})

describe('(#xx) 検索範囲矩形オーバーレイ（BBOXオーバーレイ）と確定場所fit', () => {
  // jsdomではgetBoundingClientRectが常に0を返すため、fit系テストでは
  // コンテナのサイズをパッチして「表示中」を再現する。
  function mockVisibleContainer() {
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    spy.mockReturnValue({
      width: 300, height: 300, top: 0, left: 0, right: 300, bottom: 300, x: 0, y: 0,
      toJSON: () => ({}),
    })
    return spy
  }

  it('確定場所（bboxSource=geocode）では矩形を描画する（ソース+線レイヤ+矩形GeoJSON）', () => {
    renderMap({ bbox: BBOX_OSAKA, bboxSource: 'geocode', results: RESULTS })
    fireLoad()
    const map = getMap()

    // 矩形の線レイヤが追加される（＋確定場所の中心マーカー2レイヤ）。
    // (#xx) 検索結果の地物レイヤ（point-circle等）は存在しない。
    // heading-cone-fill: 現在地の向きコーン（attachHeadingCone。他レイヤより背面）。
    expect(map._layers.map((l) => l.id)).toEqual([
      'heading-cone-fill',
      'bbox-overlay-line',
      'search-center-ring', 'search-center-dot',
    ])
    const src = map.getSource('bbox-overlay')
    expect(src).toBeTruthy()

    // 矩形GeoJSON: 閉じたLineString（5点、[lng, lat]順）
    const fc = src._data
    expect(fc.type).toBe('FeatureCollection')
    expect(fc.features).toHaveLength(1)
    const geom = fc.features[0].geometry
    expect(geom.type).toBe('LineString')
    expect(geom.coordinates).toEqual([
      [135.47, 34.66], // 西南
      [135.5, 34.66],  // 東南
      [135.5, 34.69],  // 東北
      [135.47, 34.69], // 西北
      [135.47, 34.66], // 開始点に戻る（閉じる）
    ])

    // レイヤ構造: 線レイヤで bbox-overlay ソースを指す
    const layer = map._layers.find((l) => l.id === 'bbox-overlay-line')
    expect(layer.type).toBe('line')
    expect(layer.source).toBe('bbox-overlay')
  })

  it('確定場所（geocode）ではfitBoundsではなく中心点へpanTo+zoomToする', () => {
    const spy = mockVisibleContainer()
    renderMap({ bbox: BBOX_OSAKA, bboxSource: 'geocode' })
    // マウント時は地図未ロード → 移動は保留（まだ呼ばれない）
    expect(callsOf(getMap(), 'fitBounds')).toHaveLength(0)
    expect(callsOf(getMap(), 'panTo')).toHaveLength(0)
    expect(callsOf(getMap(), 'zoomTo')).toHaveLength(0)
    fireLoad()
    // ロード完了時に保留の移動が適用される
    // 中心点はbbox中心（BBOX_OSAKA: lon=(135.47+135.5)/2, lat=(34.66+34.69)/2）
    expect(callsOf(getMap(), 'panTo')).toEqual([
      { name: 'panTo', args: [[135.485, 34.675], { duration: 800 }] },
    ])
    // ズームはfitBounds相当の水準（300×300・padding40・maxZoom17 → 13.103281209148493）
    const zooms = callsOf(getMap(), 'zoomTo')
    expect(zooms).toHaveLength(1)
    expect(zooms[0].args[0]).toBeCloseTo(13.103281209148493, 6)
    expect(zooms[0].args[1]).toEqual({ duration: 800 })
    spy.mockRestore()
  })

  it('確定場所（municipality）では代表点（bbox.center）へ移動し、中心マーカーも代表点に出る', () => {
    const spy = mockVisibleContainer()
    const muniBbox = { ...BBOX_OSAKA, center: { lat: 34.75, lon: 135.55 } }
    renderMap({ bbox: muniBbox, bboxSource: 'municipality' })
    fireLoad()
    const map = getMap()
    // 代表点へ移動（bbox中心ではない）
    expect(callsOf(map, 'panTo')).toEqual([
      { name: 'panTo', args: [[135.55, 34.75], { duration: 800 }] },
    ])
    // 中心マーカーも代表点（[lng, lat]順）にデータが入る
    const src = map.getSource('search-center')
    expect(src).toBeTruthy()
    const fc = src._data
    expect(fc.features).toHaveLength(1)
    expect(fc.features[0].geometry.coordinates).toEqual([135.55, 34.75])
    spy.mockRestore()
  })

  it('確定場所では中心マーカー（赤い◎）のソース/レイヤが作成され、中心点データが渡る', () => {
    const spy = mockVisibleContainer()
    renderMap({ bbox: BBOX_OSAKA, bboxSource: 'geocode' })
    fireLoad()
    const map = getMap()

    // 施設ピンとは別ソースで、環（ring）・点（dot）の2レイヤ
    expect(map._layers.map((l) => l.id)).toContain('search-center-ring')
    expect(map._layers.map((l) => l.id)).toContain('search-center-dot')
    const src = map.getSource('search-center')
    expect(src).toBeTruthy()
    const fc = src._data
    expect(fc.type).toBe('FeatureCollection')
    expect(fc.features).toHaveLength(1)
    expect(fc.features[0].geometry.type).toBe('Point')
    expect(fc.features[0].geometry.coordinates).toEqual([135.485, 34.675])
    expect(fc.features[0].properties).toEqual({ kind: 'center' })
    // clickハンドラは登録されていない（タップ対象でない）
    expect(map._handlers['click:search-center-ring']).toBeUndefined()
    expect(map._handlers['click:search-center-dot']).toBeUndefined()
    spy.mockRestore()
  })

  it('未確定（bboxなし・検索/URL由来）では中心マーカーを生成しない', () => {
    const spy = mockVisibleContainer()
    // bboxなし
    renderMap({})
    fireLoad()
    expect(getMap().getSource('search-center')).toBeNull()
    expect(getMap()._layers.map((l) => l.id)).not.toContain('search-center-ring')
    expect(getMap()._layers.map((l) => l.id)).not.toContain('search-center-dot')

    // 検索由来・URL由来も確定場所ではない
    renderMap({ bbox: BBOX_KYOto, bboxSource: 'search' })
    fireLoad()
    expect(getMap().getSource('search-center')).toBeNull()
    renderMap({ bbox: BBOX_OSAKA, bboxSource: 'url' })
    fireLoad()
    expect(getMap().getSource('search-center')).toBeNull()
    spy.mockRestore()
  })

  it('bboxがクリアされると中心マーカーのソース/レイヤが削除される', () => {
    const spy = mockVisibleContainer()
    const { view, state } = renderMap({ bbox: BBOX_OSAKA, bboxSource: 'geocode' })
    fireLoad()
    const map = getMap()
    expect(map.getSource('search-center')).toBeTruthy()

    // クリア: bbox=null
    const cleared = { ...state, bbox: null, bboxSource: null }
    act(() => {
      view.rerender(
        <AppContext.Provider value={{ state: cleared, dispatch: vi.fn() }}>
          <MapView />
        </AppContext.Provider>
      )
    })
    expect(map.getSource('search-center')).toBeNull()
    expect(map._layers.map((l) => l.id)).not.toContain('search-center-ring')
    expect(map._layers.map((l) => l.id)).not.toContain('search-center-dot')
    spy.mockRestore()
  })

  it('同一bbox値の再dispatchではfitBounds・setDataを繰り返さない（dedup）', () => {
    const { view, state } = renderMap({ bbox: BBOX_OSAKA, bboxSource: 'geocode' })
    fireLoad()
    const map = getMap()
    expect(callsOf(map, 'panTo')).toHaveLength(1)
    expect(callsOf(map, 'zoomTo')).toHaveLength(1)
    const setDataBefore = map._calls.filter((c) => c.name === 'setData').length

    // 値が同じbboxを新しいオブジェクトとして再dispatch（useSearchの毎検索SET_BBOXに相当）
    const next = { ...state, bbox: { ...BBOX_OSAKA }, bboxSource: 'geocode' }
    act(() => {
      view.rerender(
        <AppContext.Provider value={{ state: next, dispatch: vi.fn() }}>
          <MapView />
        </AppContext.Provider>
      )
    })

    // panTo/zoomToは初回の1件のみ（再適用なし）
    expect(callsOf(map, 'panTo')).toHaveLength(1)
    expect(callsOf(map, 'zoomTo')).toHaveLength(1)
    // 矩形のsetDataも繰り返されない（_lastGeoJSONが矩形で上書きされない）
    const setDataAfter = map._calls.filter((c) => c.name === 'setData').length
    expect(setDataAfter).toBe(setDataBefore)
    // 矩形ソースは維持される
    expect(map.getSource('bbox-overlay')).toBeTruthy()
  })

  it('bboxがクリア（null）されると矩形オーバーレイが削除され、同じ場所の再確定でfitし直せる', () => {
    const spy = mockVisibleContainer()
    const { view, state } = renderMap({ bbox: BBOX_OSAKA, bboxSource: 'geocode' })
    fireLoad()
    const map = getMap()
    expect(map.getSource('bbox-overlay')).toBeTruthy()
    expect(callsOf(map, 'panTo')).toHaveLength(1)
    expect(callsOf(map, 'zoomTo')).toHaveLength(1)

    // クリア: bbox=null（入力欄を空にした場合）
    const cleared = { ...state, bbox: null, bboxSource: null }
    act(() => {
      view.rerender(
        <AppContext.Provider value={{ state: cleared, dispatch: vi.fn() }}>
          <MapView />
        </AppContext.Provider>
      )
    })
    // 矩形ソース・レイヤが削除される（向きコーンは残る）
    expect(map.getSource('bbox-overlay')).toBeNull()
    expect(map._layers.map((l) => l.id)).toEqual(['heading-cone-fill'])

    // 同じ場所を再確定 → 移動し直し・矩形・中心マーカーを再描画（フラグがリセットされている）
    const again = { ...cleared, bbox: { ...BBOX_OSAKA }, bboxSource: 'geocode' }
    act(() => {
      view.rerender(
        <AppContext.Provider value={{ state: again, dispatch: vi.fn() }}>
          <MapView />
        </AppContext.Provider>
      )
    })
    expect(map.getSource('bbox-overlay')).toBeTruthy()
    expect(map.getSource('search-center')).toBeTruthy()
    expect(callsOf(map, 'panTo')).toHaveLength(2)
    expect(callsOf(map, 'zoomTo')).toHaveLength(2)
    spy.mockRestore()
  })

  it('検索由来bbox（bboxSource=search）の確定場所fitは行わない（fitBounds追加なし）', () => {
    const spy = mockVisibleContainer()
    const { view, state } = renderMap({ bbox: BBOX_OSAKA, bboxSource: 'geocode' })
    fireLoad()
    const map = getMap()
    expect(callsOf(map, 'panTo')).toHaveLength(1)
    expect(callsOf(map, 'zoomTo')).toHaveLength(1)

    // 検索実行: bbox値が変わりsource=searchに
    const next = { ...state, bbox: BBOX_KYOto, bboxSource: 'search' }
    act(() => {
      view.rerender(
        <AppContext.Provider value={{ state: next, dispatch: vi.fn() }}>
          <MapView />
        </AppContext.Provider>
      )
    })

    // 再適用されない（panTo/zoomToは初回の1件のみ）
    expect(callsOf(map, 'panTo')).toHaveLength(1)
    expect(callsOf(map, 'zoomTo')).toHaveLength(1)
    // 矩形オーバーレイも削除される（確定場所ではなくなったため）
    expect(map.getSource('bbox-overlay')).toBeNull()
    // 中心マーカーも消える
    expect(map.getSource('search-center')).toBeNull()
    spy.mockRestore()
  })
})

describe('(a) OSMベースマップ（ベクタタイル）', () => {
  it('OSMFJベースマップスタイル（osmfj_poi、カメラフィールド除去済み）で初期化する', () => {
    renderMap({})
    const map = getMap()
    // ベースマップは community_mapmaker 由来のスタイル（src/styles/osmfj_poi.json）
    // を mapStyle.js が読み込み、center/zoom/bearing/pitch を除去して export する
    // BASEMAP_STYLE を使う。Mapオプションの style はこのスタイルオブジェクトそのもの
    // （リモート取得不要）。
    expect(map._options.style).toBe(BASEMAP_STYLE)
  })
})

describe('(2026-12-20) 現在地ボタンの追従', () => {
  it('GeolocateControl を trackUserLocation: true で追加する（押下後は現在地に追従し続ける）', () => {
    renderMap({})
    const geo = mockState.api._state.controls.find((c) => 'trackUserLocation' in (c._options || {}))
    expect(geo).toBeTruthy()
    expect(geo._options.trackUserLocation).toBe(true)
    expect(geo._options.positionOptions).toEqual({ enableHighAccuracy: true })
  })
})



describe('(#xx) 検索範囲地図は地物（POI点・バリアフリー地物）を描画しない', () => {
  it('load後に検索結果用のソース（results）とレイヤ（point-circle等）が存在しない', () => {
    renderMap({ results: RESULTS, bbox: BBOX_OSAKA, bboxSource: 'geocode' })
    fireLoad()
    const map = getMap()
    // 地物レイヤは1つもない（向きコーン＋検索範囲矩形＋中心マーカー2レイヤのみ）
    expect(map._layers.map((l) => l.id)).toEqual([
      'heading-cone-fill',
      'bbox-overlay-line', 'search-center-ring', 'search-center-dot',
    ])
    expect(map.getSource('results')).toBeNull()
    expect(map.getSource('barrier-free')).toBeNull()
  })

  it('検索結果が到着・更新してもresultsソースは生成されない', () => {
    const { view, state } = renderMap({ results: [] })
    fireLoad()
    const map = getMap()
    act(() => {
      view.rerender(
        <AppContext.Provider
          value={{ state: { ...state, results: RESULTS, bbox: BBOX_KYOto, bboxSource: 'search' }, dispatch: vi.fn() }}
        >
          <MapView />
        </AppContext.Provider>
      )
    })
    expect(map.getSource('results')).toBeNull()
    expect(map._layers.some((l) => l.id === 'point-circle' || l.id === 'clusters' || l.id === 'cluster-count')).toBe(false)
  })

  it('バリアフリー検索結果（resultKind=barrier_free）でもbfソース・レイヤは生成されない', () => {
    const { view, state } = renderMap({ results: [] })
    fireLoad()
    const map = getMap()
    act(() => {
      view.rerender(
        <AppContext.Provider
          value={{ state: { ...state, results: RESULTS, resultKind: 'barrier_free', bbox: BBOX_KYOto, bboxSource: 'search' }, dispatch: vi.fn() }}
        >
          <MapView />
        </AppContext.Provider>
      )
    })
    expect(map.getSource('barrier-free')).toBeNull()
    expect(map._layers.some((l) => l.id.startsWith('bf-'))).toBe(false)
  })

  it('地図をクリックしてもポップアップ・ハイライトマーカーが生成されない', () => {
    renderMap({ results: RESULTS })
    fireLoad()
    const map = getMap()
    const popupsBefore = mockState.api._state.popups.length

    act(() => {
      map.fire('click', 'point-circle', {
        features: [{ type: 'Feature', properties: { key: 'node/9001' }, geometry: { type: 'Point', coordinates: [135.48, 34.68] } }],
        lngLat: { lat: 34.68, lng: 135.48 }
      })
      map.fire('click')
    })

    // ポップアップも、施設ピン風のハイライトマーカーも作られない
    expect(mockState.api._state.popups.length).toBe(popupsBefore)
    expect(mockState.api._state.markers.filter((m) => m._element?.className === 'map-highlight-marker')).toHaveLength(0)
  })

  it('アクティブ結果（activeResultId）を設定してもマーカーやpanToが発生しない', () => {
    const { view, state } = renderMap({ results: RESULTS })
    fireLoad()
    const map = getMap()
    act(() => {
      view.rerender(
        <AppContext.Provider
          value={{ state: { ...state, results: RESULTS, activeResultId: 'node/9001' }, dispatch: vi.fn() }}
        >
          <MapView />
        </AppContext.Provider>
      )
    })
    expect(mockState.api._state.markers.filter((m) => m._element?.className === 'map-highlight-marker')).toHaveLength(0)
    expect(callsOf(map, 'panTo')).toHaveLength(0)
  })

  it('MapViewは凡例を描画しない（凡例は親レイアウトの地図ブロック側に配置）', () => {
    const { view } = renderMap({ results: RESULTS, resultKind: 'barrier_free' })
    fireLoad()
    expect(view.queryByText('凡例')).toBeNull()
  })
})

describe('#60: リサイズ時の再描画（resize）', () => {
  afterEach(() => vi.useRealTimers())

  it('ウィンドウリサイズでmap.resize()が呼ばれる', () => {
    vi.useFakeTimers()
    renderMap({ results: RESULTS })
    fireLoad()
    const map = getMap()

    act(() => {
      fireEvent(window, new Event('resize'))
    })
    vi.advanceTimersByTime(110)

    expect(callsOf(map, 'resize').length).toBeGreaterThanOrEqual(1)
  })
})

describe('検索範囲オーバーレイ: around 検索は矩形ではなく円のリング（around-overlay-circle）', () => {
  // 複合検索（compoundCriteria・駅＋検索語）のbboxは around メタデータを
  // 持つ。オーバーレイは半径の円（searchAreaGeometry のクローズドリング・65点）
  // を描き、自治体bbox（aroundなし）は従来どおり矩形（5点）のまま。
  it('bboxToOverlayGeoJSON: bbox.around ありは65点の円リング、なしは矩形', () => {
    const area = aroundSearchArea({ lat: 34.7, lon: 135.5 })
    const circle = bboxToOverlayGeoJSON(area)
    expect(circle.features).toHaveLength(1)
    expect(circle.features[0].geometry.type).toBe('LineString')
    const ring = circle.features[0].geometry.coordinates
    expect(ring).toHaveLength(65)
    expect(ring[0]).toEqual(ring.at(-1))
    // リング上の点は中心から半径1.0km
    for (const [lon, lat] of ring) {
      expect(haversineKm(34.7, 135.5, lat, lon) * 1000).toBeCloseTo(area.around.radiusM, 3)
    }

    // aroundなし（自治体bbox・地図範囲）は従来どおり矩形（5点）
    const rect = bboxToOverlayGeoJSON(BBOX_OSAKA)
    expect(rect.features[0].geometry.coordinates).toEqual([
      [135.47, 34.66], [135.5, 34.66], [135.5, 34.69], [135.47, 34.69], [135.47, 34.66],
    ])
  })

  it('複合検索のbbox（around付き）ではオーバーレイが円のリングになる', () => {
    // compoundCriteria（高槻市駅 カフェ相当: 半径500m）と同じ形のbbox
    const target = { lat: 34.84986, lon: 135.62325, radius: 500 }
    const bbox = { ...squareBboxAround(target, (2 * 500) / 1000), around: { radiusM: 500, lat: target.lat, lon: target.lon }, source: 'geocode' }
    renderMap({ bbox, bboxSource: 'geocode', results: [] })
    fireLoad()
    const map = getMap()
    const src = map.getSource('bbox-overlay')
    expect(src).toBeTruthy()
    const ring = src._data.features[0].geometry.coordinates
    expect(ring).toHaveLength(65)
    expect(ring[0]).toEqual(ring.at(-1))
    for (const [lon, lat] of ring) {
      expect(haversineKm(target.lat, target.lon, lat, lon) * 1000).toBeCloseTo(500, 3)
    }
  })

  it('自治体bbox（source: municipality）では従来どおり矩形を描画する', () => {
    renderMap({ bbox: { ...BBOX_OSAKA, center: { lat: 34.675, lon: 135.485 } }, bboxSource: 'municipality', results: [] })
    fireLoad()
    const map = getMap()
    const coords = map.getSource('bbox-overlay')._data.features[0].geometry.coordinates
    expect(coords).toHaveLength(5)
  })
})

describe('(#xx 2026-12-19) 地図表示化（visible false→true）時の検索中心への再センター', () => {
  // ユーザー報告: 一度検索した後に「地図で検索」タブを選択すると、地図が
  // 初期位置（大阪）のままになる。visible prop の false→true 遷移（タブ表示化）で
  // 最後に検索した場所（searchCenterOf(state.bbox)）へカメラを移動する。
  // ズームはbboxFitZoom（確定場所fitと同じ）。未検索（bboxなし）では動かない。

  function mockVisibleContainer() {
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    spy.mockReturnValue({
      width: 300, height: 300, top: 0, left: 0, right: 300, bottom: 300, x: 0, y: 0,
      toJSON: () => ({}),
    })
    return spy
  }

  // 前のテストのgetBoundingClientRect spyが漏れていると（clearAllMocksは
  // 実装を戻さない）非表示コンテナ（サイズ0）のテストが壊れるため、
  // 各テストの前に素のjsdom（サイズ0）へ戻す。
  beforeEach(() => { vi.restoreAllMocks() })
  afterEach(() => { vi.restoreAllMocks() })

  const KYOTO_CENTER = [135.485, 34.705] // BBOX_KYOto の中心（[経度, 緯度]）

  const rerenderVisible = (view, state, visible) => act(() => {
    view.rerender(
      <AppContext.Provider value={{ state, dispatch: vi.fn() }}>
        <MapView visible={visible} />
      </AppContext.Provider>
    )
  })

  it('アクティブ化時に検索由来bboxでも検索中心へpanTo+zoomToする（検索実行では動かない）', () => {
    mockVisibleContainer()
    const { view, state } = renderMap({ bbox: BBOX_KYOto, bboxSource: 'search' }, { visible: false })
    fireLoad()
    // 検索由来（Task 2）では検索実行時にカメラは動かない
    expect(callsOf(getMap(), 'panTo')).toHaveLength(0)

    rerenderVisible(view, state, true)
    const pans = callsOf(getMap(), 'panTo')
    expect(pans).toHaveLength(1)
    expect(pans[0].args[0]).toEqual(KYOTO_CENTER)
    expect(callsOf(getMap(), 'zoomTo')).toHaveLength(1)
    // fitBoundsは使わない（確定場所fitと同じpanTo+zoomTo）
    expect(callsOf(getMap(), 'fitBounds')).toHaveLength(0)
  })

  it('未検索（bboxなし）ではアクティブ化しても動かない（従来挙動維持）', () => {
    mockVisibleContainer()
    const { view, state } = renderMap({}, { visible: false })
    fireLoad()
    rerenderVisible(view, state, true)
    expect(callsOf(getMap(), 'panTo')).toHaveLength(0)
    expect(callsOf(getMap(), 'zoomTo')).toHaveLength(0)
    expect(getMap()._options.center).toEqual([135.5023, 34.6937])
  })

  it('初期マウントがvisible=trueでは発火しない（従来挙動維持）', () => {
    mockVisibleContainer()
    renderMap({ bbox: BBOX_KYOto, bboxSource: 'search' }, { visible: true })
    fireLoad()
    expect(callsOf(getMap(), 'panTo')).toHaveLength(0)
    expect(callsOf(getMap(), 'zoomTo')).toHaveLength(0)
  })

  it('visibleが変わらない再レンダでは発火しない（false→true の遷移のみ）', () => {
    mockVisibleContainer()
    const { view, state } = renderMap({ bbox: BBOX_KYOto, bboxSource: 'search' }, { visible: false })
    fireLoad()
    rerenderVisible(view, state, false)
    expect(callsOf(getMap(), 'panTo')).toHaveLength(0)
    rerenderVisible(view, state, true)
    expect(callsOf(getMap(), 'panTo')).toHaveLength(1)
    // visible=true のままの再レンダでは再発火しない
    rerenderVisible(view, state, true)
    expect(callsOf(getMap(), 'panTo')).toHaveLength(1)
  })

  it('false→true 遷移のたびに再発火する（タブを開く每回検索中心に合わせる）', () => {
    mockVisibleContainer()
    const { view, state } = renderMap({ bbox: BBOX_KYOto, bboxSource: 'search' }, { visible: false })
    fireLoad()
    rerenderVisible(view, state, true)
    rerenderVisible(view, state, false)
    rerenderVisible(view, state, true)
    expect(callsOf(getMap(), 'panTo')).toHaveLength(2)
  })

  it('アクティブ化時点で地図未ロードなら保留し、load時に適用する', () => {
    mockVisibleContainer()
    const { view, state } = renderMap({ bbox: BBOX_KYOto, bboxSource: 'search' }, { visible: false })
    // まだfireLoadしていない
    rerenderVisible(view, state, true) // 未ロードでのアクティブ化 → 保留
    expect(callsOf(getMap(), 'panTo')).toHaveLength(0)
    fireLoad() // ロード完了時に保留を適用
    const pans = callsOf(getMap(), 'panTo')
    expect(pans).toHaveLength(1)
    expect(pans[0].args[0]).toEqual(KYOTO_CENTER)
  })

  it('アクティブ化時点でコンテナが非表示なら保留し、表示復帰（ResizeObserver）で適用する', async () => {
    // コンテナサイズ0（非表示）のまま fireLoad → アクティブ化 → 保留。
    // その後サイズ0→300へ变化してResizeObserverが発火し、保留を適用する。
    let roCallback = null
    class CapturingResizeObserver {
      constructor(cb) { roCallback = cb }
      observe() {} unobserve() {} disconnect() {}
    }
    const origRO = global.ResizeObserver
    global.ResizeObserver = CapturingResizeObserver
    try {
      const { view, state } = renderMap({ bbox: BBOX_KYOto, bboxSource: 'search' }, { visible: false })
      fireLoad() // 地図はロード済み・コンテナはサイズ0（非表示）
      rerenderVisible(view, state, true) // 非表示でのアクティブ化 → 保留
      expect(callsOf(getMap(), 'panTo')).toHaveLength(0)

      // 表示化: サイズ変化をResizeObserverが検知 → 100msデバウンス後に適用
      mockVisibleContainer()
      act(() => { roCallback() })
      await act(async () => { await new Promise((r) => setTimeout(r, 150)) })
      const pans = callsOf(getMap(), 'panTo')
      expect(pans).toHaveLength(1)
      expect(pans[0].args[0]).toEqual(KYOTO_CENTER)
    } finally {
      global.ResizeObserver = origRO
    }
  })

  it('非表示中に保留された確定場所fit（geocode）はアクティブ化時に消費され二重適用されない', () => {
    // 非表示（サイズ0）で確定場所が設定される → pendingBboxFitRef 保留
    const { view, state } = renderMap({}, { visible: false })
    fireLoad()
    const confirmed = { ...state, bbox: BBOX_KYOto, bboxSource: 'geocode' }
    rerenderVisible(view, confirmed, false) // bbox effect: 非表示 → pending
    expect(callsOf(getMap(), 'panTo')).toHaveLength(0)

    // アクティブ化（コンテナ表示）: 再センターが保留fitを消費し1回だけ適用
    mockVisibleContainer()
    rerenderVisible(view, confirmed, true)
    const pans = callsOf(getMap(), 'panTo')
    expect(pans).toHaveLength(1)
    expect(pans[0].args[0]).toEqual(KYOTO_CENTER)
  })
})
