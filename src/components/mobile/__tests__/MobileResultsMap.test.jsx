// @vitest-environment jsdom
/**
 * (修正) MobileResultsMap: モバイル「一覧」タブ上部の結果マップ。
 *
 * - POI結果: 施設アイコン（poi-icon symbolレイヤ）として表示、結果範囲にfitBounds
 *   （アイコンが未解決・画像読込失敗のものは青い点（poi-fallback circleレイヤ））
 * - バリアフリー結果: 線（bf-line）＋点（bf-node）として表示
 * - 範囲が算出できない場合は state.bbox にfitBounds（フォールバック）
 * - 再検索（結果変化）: ソースのsetData + fitBounds が再実行される
 * - 検索タブの地図と干渉しない: グローバルなgetMapInstance()に登録しない
 * - 操作可能: interactive: false を渡さず、コンテナに pointer-events-none を
 *   付けない（ドラッグ移動・ピンチ／ホイール／ダブルタップでズームできる）
 *
 * (修正) hidden→表示 遷移:
 * - MobileShell は全タブを常時マウントし非活性タブに hidden を付けるため、
 *   結果マップは display:none（幅・高さ0）のまま生成・load されることがある。
 *   その状態では fitBounds せず（ソースへ setData だけ行いフィットを保留）、
 *   コンテナが 0サイズ→表示サイズ へ遷移したとき（タブ表示・折りたたみ展開）に
 *   map.resize() と保留中の fitBounds を実行する。
 * - 表示サイズ同士の変化（高さドラッグ等）では map.resize() だけ行い、
 *   再フィットしない。
 * - jsdom はレイアウトを計算しないため、コンポーネントの表示/非表示判定
 *   （ResizeObserver の contentRect 幅・高さ > 0）を直接検証できない。そこで
 *   コンポーネントが生成する ResizeObserver を制御可能なモックに置き換え、
 *   テストから fireSize(w,h) で 0サイズ→表示サイズ 遷移を擬装する。
 * - 表示/非表示の既定は「表示」（実ブラウザでは ResizeObserver の初期コールバック
 *   が map の 'load' より前に必ず発火し、実際の表示状態を反映するため）。
 *   隠れた状態の検証は、load 前に hideContainer()（fireSize(0,0)）で
 *   非表示だと擬装して行う。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, cleanup, waitFor, fireEvent } from '@testing-library/react'
import { AppContext } from '../../../context/AppContext'
import { appReducer, createInitialState } from '../../../state/appReducer'
import { getMapInstance } from '../../../hooks/useMapRef'
import MobileResultsMap, { photoPinCandidates } from '../MobileResultsMap'
import { centerMarkerGeoJSON } from '../../MapView'
import { searchCenterOf } from '../../../utils/geo'
import { facilityIconUrl } from '../../../utils/facilityIcon'
import { clearPhotoUrlCache } from '../../../utils/facilityPhotoPins'
import { bookletPolygonsGeoJSON } from '../../../utils/bookletPolygons'
import { FALLBACK_ICON } from '../../../utils/facilityIcon'
import { useState, useCallback, useImperativeHandle } from 'react'
import { barrierFreeToMapGeoJSON } from '../../../utils/barrierFreeGeoJSON'

// MapLibre GLはWebGLが必要でjsdomでは初期化できないためモジュール全体をモックする
const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

// (修正) 制御可能な ResizeObserver モック。jsdom はレイアウトを計算しないため
// getBoundingClientRect 等のサイズ信号は常に 0 になり、コンポーネントの表示/非表示
// 判定（contentRect 幅・高さ > 0）をテストできない。そこでコンポーネントが生成する
// ResizeObserver をこのモックで置き換え、テストから fireSize(w,h) で
// 0サイズ→表示サイズ 遷移を擬装できるようにする。
const roInstances = { list: [] }
class ControllableResizeObserver {
  constructor(cb) {
    this._cb = cb
    this._target = null
    this._connected = true
    roInstances.list.push(this)
  }
  observe(el) { this._target = el }
  unobserve() { this._target = null }
  disconnect() { this._target = null; this._connected = false }
  // コンテナが (w,h) に変わったと擬装してコールバックを発火
  fireSize(w, h) {
    if (!this._connected || !this._target) return
    this._cb([{ contentRect: { width: w, height: h }, target: this._target }], this)
  }
}
global.ResizeObserver = ControllableResizeObserver

const OSAKA_BBOX = { south: 34.7, west: 135.5, north: 34.8, east: 135.6 }

// ===== テスト用データ =====
const poiA = { type: 'node', id: 1, name: 'カフェA', lat: 34.7, lon: 135.5, tags: { amenity: 'cafe', name: 'カフェA' } }
const poiB = { type: 'node', id: 2, name: '中央公園', lat: 34.71, lon: 135.51, tags: { leisure: 'park', name: '中央公園' } }
const poiSingle = { type: 'node', id: 3, name: '単独カフェ', lat: 34.75, lon: 135.55, tags: { amenity: 'cafe', name: '単独カフェ' } }
const poiNoCoords = { type: 'node', id: 4, name: '座標なし施設', lat: null, lon: null, tags: { amenity: 'cafe', name: '座標なし施設' } }
const poiC = { type: 'node', id: 5, name: '新カフェ', lat: 34.9, lon: 135.7, tags: { amenity: 'cafe', name: '新カフェ' } }

const bfFootway = {
  type: 'way',
  id: 100,
  name: '中央通り歩道',
  tags: { highway: 'footway', tactile_paving: 'yes', name: '中央通り歩道' },
  bf: { kind: 'way', tactile: 'yes', geometry: [[135.0, 34.0], [135.01, 34.01], [135.02, 34.0]] }
}
const bfKerb = {
  type: 'node',
  id: 200,
  name: null,
  tags: { barrier: 'kerb' },
  bf: { kind: 'node', kerb: null, hasSound: false, hasVibration: false, geometry: [135.1, 34.1] }
}

// ===== ハーネス =====
function Harness({ preActions = [], children }) {
  const [state, dispatch] = React.useReducer(
    appReducer,
    preActions,
    (acts) => acts.reduce((s, a) => appReducer(s, a), createInitialState())
  )
  return (
    <AppContext.Provider value={{ state, dispatch }}>
      {children}
    </AppContext.Provider>
  )
}

const getMap = () => mockState.api._state.maps.at(-1)
const callsOf = (map, name) => map._calls.filter((c) => c.name === name)
const resizesOf = (map) => callsOf(map, 'resize')

// mockの'load'はqueueMicrotaskで自動発火するため、フラッシュする
async function flushLoad() {
  await act(async () => {})
}

// コンポーネントが生成した ResizeObserver（監視対象が結果マップコンテナのもの）
const getRO = () => roInstances.list.at(-1)
// コンテナが表示サイズになったと擬装して RO を発火する（hidden→表示 遷移）
async function showContainer(w = 360, h = 200) {
  const ro = getRO()
  if (ro) await act(() => { ro.fireSize(w, h) })
}
// コンテナが hidden（幅・高さ0）だと擬装して RO を発火する（表示→hidden 遷移）
async function hideContainer() {
  const ro = getRO()
  if (ro) await act(() => { ro.fireSize(0, 0) })
}

beforeEach(() => {
  if (mockState.api) mockState.api.resetState()
  roInstances.list.length = 0
})
afterEach(() => cleanup())

describe('MobileResultsMap: POI結果（kind="poi"）', () => {
  it('結果を点レイヤとして設定し、結果範囲にfitBoundsする', async () => {
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [poiA, poiB] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    expect(map).toBeTruthy()

    // 白い円を施設アイコンの背面に描画する。
    const src = map._sources.get('results')
    expect(src).toBeTruthy()
    expect(src.type).toBe('geojson')
    // (クラスタ表示) 全画面の既定動作: 重なり基準（clusterRadius 44・
    // clusterMaxZoom 13）でクラスタ化される（画面ごとの opt-in は廃止済み）
    expect(src.cluster).toBe(true)
    expect(src.clusterRadius).toBe(44)
    expect(src.clusterMaxZoom).toBe(13)
    // heading-cone-fill（現在地の向きコーン）が先に入るので2つ飛ばしで分割代入
    const [,, background, icon, fallback] = map._layers
    expect(map._layers.map((l) => l.id)).toEqual([
      'heading-cone-fill',
      'result-search-area-outline',
      'poi-background', 'poi-icon', 'poi-fallback', 'poi-label', 'poi-selected-background', 'poi-selected-icon', 'poi-selected-label',
      // (クラスタ表示) クラスタ円＋件数ラベルのレイヤ
      'poi-cluster', 'poi-cluster-count',
      // (検索の中心マーカー) 距離計算の基準点の専用レイヤ（施設ピンのレイヤより手前）
      'search-center-ring',
      // (冊子ポリゴン) 公開マップの冊子モード用レイヤ（非冊子モードでは空ソースのまま）
      'booklet-polygon-fill', 'booklet-polygon-line', 'booklet-polygon-point',
      'search-center-dot',
    ])
    expect(background).toMatchObject({
      type: 'circle',
      source: 'results',
      filter: icon.filter,
      paint: { 'circle-color': '#ffffff', 'circle-stroke-width': 2 },
    })
    // 通常ピンレイヤにはクラスタポイント除外フィルタが付く
    expect(fallback.filter).toEqual(['all', ['!', ['has', 'point_count']], ['==', ['get', 'icon'], '']])

    // (アイコンピン) 結果がGeoJSONとして設定され、properties.icon に
    // 解決されたアイコン名（施設カードと同じ getFacilityIcon）が付く
    await waitFor(() => {
      const fc = map._lastGeoJSON.data
      expect(fc.type).toBe('FeatureCollection')
      expect(fc.features).toHaveLength(2)
      expect(fc.features[0].geometry).toEqual({ type: 'Point', coordinates: [135.5, 34.7] })
      expect(fc.features[0].properties).toMatchObject({ key: 'node/1', icon: 'cafe.png' })
      expect(fc.features[1].properties).toMatchObject({ key: 'node/2', icon: 'tree_and_bench.png' })
    })
    // アイコン画像はマップへ登録される
    expect(map._images.has('cafe.png')).toBe(true)
    expect(map._images.has('tree_and_bench.png')).toBe(true)

    // 結果範囲にfitBounds
    const fit = callsOf(map, 'fitBounds')[0]
    expect(fit.args[0]).toEqual([[135.5, 34.7], [135.51, 34.71]])
    expect(fit.args[1]).toMatchObject({ padding: 24, maxZoom: 16 })
  })

  it('検索範囲は現在のBBOXと独立して表示し、結果が0件でも範囲に合わせる', async () => {
    const searchArea = {
      type: 'Polygon',
      coordinates: [[[135.5, 34.7], [135.6, 34.7], [135.6, 34.8], [135.5, 34.8], [135.5, 34.7]]],
    }
    render(
      <Harness preActions={[{ type: 'SET_BBOX', payload: { south: 35, west: 136, north: 36, east: 137 } }]}>
        <MobileResultsMap searchArea={searchArea} />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    expect(map.getSource('result-search-area')._data.features[0].geometry).toEqual(searchArea)
    expect(callsOf(map, 'fitBounds').at(-1).args[0]).toEqual([[135.5, 34.7], [135.6, 34.8]])
  })

  it('複数ポリゴンの境界を表示し、離れた区域も含めて地図を合わせる', async () => {
    const searchArea = { type: 'MultiPolygon', coordinates: [
      [[[135.5, 34.7], [135.6, 34.7], [135.6, 34.8], [135.5, 34.7]]],
      [[[136, 35], [136.1, 35], [136.1, 35.1], [136, 35]]],
    ] }
    render(<Harness><MobileResultsMap searchArea={searchArea} /></Harness>)
    await flushLoad()
    const map = getMap()
    expect(map.getSource('result-search-area')._data.features[0].geometry).toEqual(searchArea)
    expect(callsOf(map, 'fitBounds').at(-1).args[0]).toEqual([[135.5, 34.7], [136.1, 35.1]])
  })

  it('単一点の結果でもfitBoundsできる（範囲をわずかに拡張）', async () => {
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [poiSingle] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    // (アイコンピン) アイコン読込の後に setData・fitBounds が実行される
    await waitFor(() => expect(callsOf(getMap(), 'fitBounds')).toHaveLength(1))
    const fit = callsOf(getMap(), 'fitBounds')[0]
    const [[w, s], [e, n]] = fit.args[0]
    expect(w).toBeLessThan(135.55)
    expect(e).toBeGreaterThan(135.55)
    expect(s).toBeLessThan(34.75)
    expect(n).toBeGreaterThan(34.75)
  })

  it.each([
    { label: '数メートル離れた施設', longitude: 135.50001, maxZoom: 19 },
    { label: '座標が同じ施設', longitude: 135.5, maxZoom: 16 },
  ])('$label のズーム設定を地図が見えるまで保留する', async ({ longitude, maxZoom }) => {
    const results = [poiA, { ...poiB, lat: poiA.lat, lon: longitude }]
    render(
      <Harness preActions={[{ type: 'SET_RESULTS', payload: results }]}>
        <MobileResultsMap />
      </Harness>
    )
    await hideContainer()
    const map = getMap()
    await waitFor(() => expect(map._lastGeoJSON?.data.features).toHaveLength(2))
    expect(callsOf(map, 'fitBounds')).toHaveLength(0)

    await showContainer()
    expect(callsOf(map, 'fitBounds')[0].args[1]).toMatchObject({ maxZoom })
  })

  it('座標がnoneば結果は範囲算出不能 → state.bboxにfitBoundsする', async () => {
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [poiNoCoords] },
        { type: 'SET_STATUS', payload: 'success' },
        { type: 'SET_BBOX', payload: OSAKA_BBOX }
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    // 使用可能な座標なし → 空のFeatureCollection
    await waitFor(() => {
      expect(getMap()._lastGeoJSON).toBeTruthy()
      expect(getMap()._lastGeoJSON.data.features).toHaveLength(0)
    })
    const fit = callsOf(getMap(), 'fitBounds')[0]
    expect(fit.args[0]).toEqual([[135.5, 34.7], [135.6, 34.8]])
  })

  it('再検索（結果変化）でsetDataとfitBoundsが再実行される', async () => {
    let dispatchRef
    function Inner() {
      const [state, dispatch] = React.useReducer(
        appReducer,
        [{ type: 'SET_RESULTS', payload: [poiA, poiB] }, { type: 'SET_STATUS', payload: 'success' }],
        (acts) => acts.reduce((s, a) => appReducer(s, a), createInitialState())
      )
      dispatchRef = dispatch
      return (
        <AppContext.Provider value={{ state, dispatch }}>
          <MobileResultsMap kind="poi" />
        </AppContext.Provider>
      )
    }
    render(<Inner />)
    await flushLoad()

    const map = getMap()
    // (アイコンピン) 最初のsetDataはアイコン読込の後に実行される
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(2))
    const fitsBefore = callsOf(map, 'fitBounds').length

    // 再検索: 新しい結果に置き換わる
    await act(async () => {
      dispatchRef({ type: 'SET_RESULTS', payload: [poiC] })
    })

    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(1))
    expect(map._lastGeoJSON.data.features[0].properties.key).toBe('node/5')
    expect(callsOf(map, 'fitBounds').length).toBe(fitsBefore + 1)
    // (アイコンピン) 最初の読込ですでに登録済みのアイコンは再読込しない
    // （cafe.png・tree_and_bench.png の2回のloadImageのみ）
    expect(map._calls.filter((c) => c.name === 'loadImage')).toHaveLength(2)
    // 単一点の再検索: 点を中心にわずかに拡張された範囲へfitBounds
    const [[w, s], [e, n]] = callsOf(map, 'fitBounds').at(-1).args[0]
    expect(w).toBeCloseTo(135.6995, 6)
    expect(s).toBeCloseTo(34.8995, 6)
    expect(e).toBeCloseTo(135.7005, 6)
    expect(n).toBeCloseTo(34.9005, 6)
  })
})

describe('MobileResultsMap: loadImage の Promise 化（回帰）', () => {
  it('map.loadImage(url) の Promise が解決してから setData・fitBounds が実行される', async () => {
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [poiA, poiB] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    // (修正) maplibre-gl v6 の loadImage は Promise 専用API（url のみ引数）。
    // 旧コールバック形式 map.loadImage(url, cb) を呼び続けると Promise が永遠に
    // 解決せず setData・fitBounds に到達しない（ピンが一切出ない不具合）
    // (注) loadImage の _record は url をそのまま args として記録する（配列ではない）
    const loadImageUrls = callsOf(map, 'loadImage').map((c) => c.args)
    expect(loadImageUrls).toContain(facilityIconUrl('cafe.png'))
    expect(loadImageUrls).toContain(facilityIconUrl('tree_and_bench.png'))

    // Promise 解決後にソースへデータが入り、fitBounds が実行される
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features).toHaveLength(2)
      expect(map._lastGeoJSON.data.features.map((f) => f.properties.key)).toEqual(['node/1', 'node/2'])
    })
    await waitFor(() => expect(callsOf(map, 'fitBounds')).toHaveLength(1))
  })
})

describe('MobileResultsMap: バリアフリー結果（kind="barrier_free"）', () => {
  it('歩道を線・縁石を点として設定し、両方を含む範囲にfitBoundsする', async () => {
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [bfFootway, bfKerb] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}>
        <MobileResultsMap kind="barrier_free" />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    // ソース・レイヤ: 'barrier-free' + bf-line-casing/bf-line/bf-node（＋当たり判定レイヤ）
    expect(map._sources.get('barrier-free')).toBeTruthy()
    expect(map._layers.map((l) => l.id)).toEqual(['heading-cone-fill', 'result-search-area-outline', 'bf-line-casing', 'bf-line', 'bf-line-hit', 'bf-node', 'bf-node-hit', 'bf-selected-line', 'bf-selected-node', 'search-center-ring', 'booklet-polygon-fill', 'booklet-polygon-line', 'booklet-polygon-point', 'search-center-dot'])

    const fc = map._lastGeoJSON.data
    expect(fc.features).toHaveLength(2)
    const line = fc.features.find((f) => f.geometry.type === 'LineString')
    const point = fc.features.find((f) => f.properties.key === 'node/200')
    expect(line.geometry.coordinates).toEqual([[135.0, 34.0], [135.01, 34.01], [135.02, 34.0]])
    expect(line.properties).toMatchObject({ key: 'way/100', kind: 'way', tactile: 'yes' })
    expect(point.geometry.coordinates).toEqual([135.1, 34.1])
    expect(point.properties).toMatchObject({ key: 'node/200', kind: 'node', role: 'kerb' })

    // 線と点の両方を含む範囲
    const fit = callsOf(map, 'fitBounds')[0]
    expect(fit.args[0]).toEqual([[135.0, 34.0], [135.1, 34.1]])
  })
})

describe('MobileResultsMap: hidden→表示 遷移（修正）', () => {
  const poiPre = [
    { type: 'SET_RESULTS', payload: [poiA, poiB] },
    { type: 'SET_STATUS', payload: 'success' }
  ]

  it('隠れた状態（幅・高さ0）でマウントすると fitBounds をしない（setData のみ・保留）', async () => {
    render(
      <Harness preActions={poiPre}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    // コンテナが hidden（0サイズ）だと擬装（既定は「表示」なので非表示に設定）
    await hideContainer()
    await flushLoad()
    const map = getMap()
    expect(map).toBeTruthy()
    // ソースへの setData は行われる（アイコン読込の後に非同期で実行）
    await waitFor(() => {
      expect(map._lastGeoJSON).toBeTruthy()
      expect(map._lastGeoJSON.data.features).toHaveLength(2)
    })
    // fitBounds は呼ばれない（コンテナが 0サイズの間は保留）
    expect(callsOf(map, 'fitBounds')).toHaveLength(0)
    // resize も呼ばれない（表示への遷移が起きていないため）
    expect(resizesOf(map)).toHaveLength(0)
  })

  it('表示復帰（0サイズ→表示）時に map.resize() と結果範囲への fitBounds が実行される', async () => {
    render(
      <Harness preActions={poiPre}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await hideContainer()
    await flushLoad()
    const map = getMap()
    // (アイコンピン) 最初のsetData完了を待つ（hidden 中に保留される範囲はこの
    // 時点で作られるため、表示復帰前に確定しておかないとfitBoundsが実行されない）
    await waitFor(() => {
      expect(map._lastGeoJSON).toBeTruthy()
      expect(map._lastGeoJSON.data.features).toHaveLength(2)
    })
    expect(callsOf(map, 'fitBounds')).toHaveLength(0)

    // コンテナが表示サイズになったと擬装（タブ表示・折りたたみ展開）
    await showContainer(360, 200)

    // resize() が呼ばれる
    expect(resizesOf(map)).toHaveLength(1)
    // 保留していた結果範囲への fitBounds が実行される
    const fits = callsOf(map, 'fitBounds')
    expect(fits).toHaveLength(1)
    expect(fits[0].args[0]).toEqual([[135.5, 34.7], [135.51, 34.71]])
    expect(fits[0].args[1]).toMatchObject({ padding: 24, maxZoom: 16 })
  })

  it('表示サイズ同士の変化（高さドラッグ等）では resize() だけ行い再フィットしない', async () => {
    render(
      <Harness preActions={poiPre}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    // (アイコンピン) load 時のfitBounds完了を待つ（setData はアイコン読込の後）
    await waitFor(() => expect(callsOf(map, 'fitBounds')).toHaveLength(1))
    await showContainer(360, 200)
    const fitsAfterShow = callsOf(map, 'fitBounds').length   // 1（load 時）
    const resizesAfterShow = resizesOf(map).length            // 1

    // 高さが 200→280 に変わったと仮定して RO を再発火（表示サイズ同士）
    await showContainer(360, 280)

    // resize() は再び呼ばれる
    expect(resizesOf(map).length).toBe(resizesAfterShow + 1)
    // しかし fitBounds は追加されない（再フィットしない）
    expect(callsOf(map, 'fitBounds').length).toBe(fitsAfterShow)
  })

  it('隠れている間の再検索でも fitBounds せず、表示復帰時に最新範囲へフィットする', async () => {
    let dispatchRef
    function Inner() {
      const [state, dispatch] = React.useReducer(
        appReducer,
        [{ type: 'SET_RESULTS', payload: [poiA, poiB] }, { type: 'SET_STATUS', payload: 'success' }],
        (acts) => acts.reduce((s, a) => appReducer(s, a), createInitialState())
      )
      dispatchRef = dispatch
      return (
        <AppContext.Provider value={{ state, dispatch }}>
          <MobileResultsMap kind="poi" />
        </AppContext.Provider>
      )
    }
    render(<Inner />)
    await hideContainer()
    await flushLoad()
    const map = getMap()
    expect(callsOf(map, 'fitBounds')).toHaveLength(0)

    // 隠れたまま再検索（新しい結果に置き換え）
    await act(async () => {
      dispatchRef({ type: 'SET_RESULTS', payload: [poiC] })
    })
    // ソースは更新されるが、隠れているため fitBounds は呼ばれない
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(1))
    expect(map._lastGeoJSON.data.features[0].properties.key).toBe('node/5')
    expect(callsOf(map, 'fitBounds')).toHaveLength(0)

    // 表示復帰 → 最新（poiC）の範囲へフィット
    await showContainer(360, 200)
    const fits = callsOf(map, 'fitBounds')
    expect(fits).toHaveLength(1)
    const [[w, s], [e, n]] = fits[0].args[0]
    // 単一点: 点を中心にわずかに拡張された範囲
    expect(w).toBeCloseTo(135.6995, 6)
    expect(s).toBeCloseTo(34.8995, 6)
    expect(e).toBeCloseTo(135.7005, 6)
    expect(n).toBeCloseTo(34.9005, 6)
  })

  it('バリアフリー（kind="barrier_free"）でも隠れたままマウント→表示復帰で結果範囲にフィットする', async () => {
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [bfFootway, bfKerb] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}>
        <MobileResultsMap kind="barrier_free" />
      </Harness>
    )
    await hideContainer()
    await flushLoad()
    const map = getMap()
    // 隠れている間は fitBounds しない
    expect(callsOf(map, 'fitBounds')).toHaveLength(0)
    // ソース（barrier-free）への setData は行われる（線・点）
    expect(map._lastGeoJSON.data.features).toHaveLength(2)

    // 表示復帰 → resize ＋ 線・点を含む範囲への fitBounds
    await showContainer(360, 200)
    expect(resizesOf(map)).toHaveLength(1)
    const fits = callsOf(map, 'fitBounds')
    expect(fits).toHaveLength(1)
    expect(fits[0].args[0]).toEqual([[135.0, 34.0], [135.1, 34.1]])
  })
})

describe('MobileResultsMap: 検索タブの地図との干渉', () => {
  it('グローバルなgetMapInstance()には登録しない', async () => {
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [poiA] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()
    expect(getMapInstance()).toBeNull()
  })

  it('アンマウント時にマップが破棄される', async () => {
    const { unmount } = render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [poiA] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    unmount()
    expect(map._removed).toBe(true)
  })

  it('アクセシビリティ: 結果マップはrole=applicationでラベルを持つ（操作可能な地図）', async () => {
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [poiA] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    expect(screen.getByRole('application', { name: '検索結果マップ' })).toBeTruthy()
  })
})

describe('MobileResultsMap: 操作可能性（修正）', () => {
  it('interactive: false を渡さず、コンテナに pointer-events-none を付けない', async () => {
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [poiA] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    // Map コンストラクタに interactive: false を渡していない
    // （既定値でドラッグ移動・ピンチ／ホイール／ダブルタップズームが可能）
    expect(getMap()._options.interactive).not.toBe(false)
    // コンテナに pointer-events: none が付いていない
    const container = screen.getByRole('application', { name: '検索結果マップ' })
    expect(container.className).not.toContain('pointer-events-none')
  })

  it('pitchを0に固定する（maxPitch: 0、pitchWithRotate: false）、回転は従来どおり有効', () => {
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [poiA] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    const map = getMap()
    expect(map._options.maxPitch).toBe(0)
    expect(map._options.pitchWithRotate).toBe(false)
    expect(map._options.dragRotate).not.toBe(false)
    expect(map._options.touchZoomRotate).not.toBe(false)
  })

  it('GeolocateControl を trackUserLocation: true で追加する（現在地への追従が持続する）', () => {
    render(
      <Harness>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    const geo = mockState.api._state.controls.find((c) => 'trackUserLocation' in (c._options || {}))
    expect(geo).toBeTruthy()
    expect(geo._options.trackUserLocation).toBe(true)
  })
})

describe('MobileResultsMap: マーカータップ → onMarkerClick（修正）', () => {
  const poiPre = [
    { type: 'SET_RESULTS', payload: [poiA, poiB] },
    { type: 'SET_STATUS', payload: 'success' }
  ]

  it.each(['poi-icon', 'poi-background', 'poi-selected-icon'])('POI: %s のクリックで対応する結果を1回選択する', async (layerId) => {
    const onMarkerClick = vi.fn()
    render(
      <Harness preActions={poiPre}>
        <MobileResultsMap kind="poi" onMarkerClick={onMarkerClick} />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    // (アイコンピン) アイコン読込完了（setData）を待つ
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(2))
    const feature = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/1')
    expect(feature).toBeTruthy()
    expect(feature.properties.icon).toBe('cafe.png')
    act(() => {
      map.fire('click', layerId, {
        features: [feature],
        lngLat: { lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0] }
      })
    })

    // feature の key（type/id）から解決した結果がそのまま渡される
    expect(onMarkerClick).toHaveBeenCalledTimes(1)
    expect(onMarkerClick.mock.calls[0][0]).toEqual(poiA)
  })

  it('POI: タップされた key がどの結果にも対応しない場合は onMarkerClick しない', async () => {
    const onMarkerClick = vi.fn()
    render(
      <Harness preActions={poiPre}>
        <MobileResultsMap kind="poi" onMarkerClick={onMarkerClick} />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    act(() => {
      map.fire('click', 'poi-icon', {
        features: [{ properties: { key: 'node/999' } }],
        lngLat: { lat: 34.7, lng: 135.5 }
      })
    })
    expect(onMarkerClick).not.toHaveBeenCalled()
  })

  it('POI: アイコン読込失敗の機能はフォールバックの青い点（poi-fallback）になり、クリックで onMarkerClick が呼ばれる', async () => {
    // cafe.png の読込失敗を擬装する
    mockState.api.setImageLoadFailures([facilityIconUrl('cafe.png')])
    const onMarkerClick = vi.fn()
    render(
      <Harness preActions={poiPre}>
        <MobileResultsMap kind="poi" onMarkerClick={onMarkerClick} />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    // cafe アイコンの読込失敗 → properties.icon が空（フォールバック点）。
    // park アイコンは成功して施設アイコンのまま。
    await waitFor(() => {
      const features = map._lastGeoJSON.data.features
      expect(features.find((f) => f.properties.key === 'node/1').properties.icon).toBe('')
      expect(features.find((f) => f.properties.key === 'node/2').properties.icon).toBe('tree_and_bench.png')
    })
    expect(map._images.has('cafe.png')).toBe(false)
    expect(map._images.has('tree_and_bench.png')).toBe(true)

    // フォールバック点レイヤ（poi-fallback）をクリック
    const feature = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/1')
    act(() => {
      map.fire('click', 'poi-fallback', {
        features: [feature],
        lngLat: { lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0] }
      })
    })
    expect(onMarkerClick).toHaveBeenCalledTimes(1)
    expect(onMarkerClick.mock.calls[0][0]).toEqual(poiA)
  })

  it('POI: 対応表に無い施設はフォールバックアイコン（marker-stroked.png）で表示される', async () => {
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [{ type: 'node', id: 6, name: '不明施設', lat: 34.72, lon: 135.52, tags: { unknown_key: 'value' } }] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    await waitFor(() => {
      const features = map._lastGeoJSON.data.features
      expect(features).toHaveLength(1)
      expect(features[0].properties.icon).toBe('marker-stroked.png')
    })
    expect(map._images.has('marker-stroked.png')).toBe(true)
  })

  it('バリアフリー地図の線と点のクリックで対応する結果を渡す', async () => {
    const onMarkerClick = vi.fn()
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [bfFootway, bfKerb] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}>
        <MobileResultsMap kind="barrier_free" onMarkerClick={onMarkerClick} />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    const line = map._lastGeoJSON.data.features.find((f) => f.geometry.type === 'LineString')
    const point = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/200')
    act(() => {
      map.fire('click', 'bf-line', { features: [line] })
      map.fire('click', 'bf-selected-node', { features: [point] })
    })
    expect(onMarkerClick.mock.calls).toEqual([[bfFootway], [bfKerb]])
  })
})

describe('MobileResultsMap: results prop（メモ帳流用）', () => {
  it('results prop を指定すると、state の検索結果ではなく prop のデータを表示する', async () => {
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [poiA, poiB] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}>
        <MobileResultsMap kind="poi" results={[poiSingle]} />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    // ソースの GeoJSON は prop のデータ（単独カフェ）で、state の2結果ではない
    await waitFor(() => {
      const fc = map._lastGeoJSON.data
      expect(fc.features).toHaveLength(1)
      expect(fc.features[0].properties).toMatchObject({ key: 'node/3', icon: 'cafe.png' })
      expect(fc.features[0].geometry.coordinates).toEqual([135.55, 34.75])
    })

    // fitBounds も prop のデータの範囲へ（state の結果範囲ではない）
    await waitFor(() => expect(callsOf(map, 'fitBounds')).toHaveLength(1))
    const fit = callsOf(map, 'fitBounds')[0]
    const [[w, s], [e, n]] = fit.args[0]
    expect(w).toBeLessThan(135.55)
    expect(e).toBeGreaterThan(135.55)
    expect(s).toBeLessThan(34.75)
    expect(n).toBeGreaterThan(34.75)
  })

  it('prop 未指定なら従来どおり state の検索結果を使う', async () => {
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [poiA, poiB] },
        { type: 'SET_STATUS', payload: 'success' }
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    await waitFor(() => {
      const fc = map._lastGeoJSON.data
      expect(fc.features).toHaveLength(2)
      expect(fc.features.map((f) => f.properties.key)).toEqual(['node/1', 'node/2'])
    })
  })
})

describe('MobileResultsMap: ピンタップでカメラを動かさない（修正）', () => {
  const poiPre = [
    { type: 'SET_RESULTS', payload: [poiA, poiB] },
    { type: 'SET_STATUS', payload: 'success' }
  ]
  const bfPre = [
    { type: 'SET_RESULTS', payload: [bfFootway, bfKerb] },
    { type: 'SET_STATUS', payload: 'success' }
  ]
  // results prop に渡す結果配列は同一参照を保つ。ハーネス再レンダリング（選択変更）で
  // 新しい配列になると poiResults が変化し、applyData が再実行されて選択がフォーカス
  // されてしまうため。
  const poiResults = [poiA, poiB]
  const bfResults = [bfFootway, bfKerb]

  // カード選択（selectFacility / selectFeature）と同じ形の選択を作る。
  // バリアフリーは geometry（LineString / Point）、POI は lon / lat。
  function toSelection(result) {
    const key = `${result.type}/${result.id}`
    if (result.bf) {
      const feature = barrierFreeToMapGeoJSON([result]).features[0]
      return { key, geometry: feature?.geometry }
    }
    return { key, lon: result.lon, lat: result.lat }
  }

  // 親の選択状態を模したハーネス。ピンタップ（onMarkerClick）はカード選択と同じ形
  // （座標・geometry を含む）で選択を更新する。MobileResultsMap はピンタップ由来の
  // 選択変更ではカメラを動かさなければならないため、選択内容が座標を込んでも
  // カメラは動かないことを検証できる。カード由来の選択（selectCard）はタップ key
  // の記録を介さないため、従来どおりフォーカスする。
  const PinTapHarness = React.forwardRef(({ kind, results }, ref) => {
    const [selection, setSelection] = useState(null)
    const onMarkerClick = useCallback((result) => {
      setSelection(toSelection(result))
    }, [])
    useImperativeHandle(ref, () => ({
      selectCard: (result) => setSelection(toSelection(result))
    }))
    return <MobileResultsMap kind={kind} results={results} selection={selection} onMarkerClick={onMarkerClick} />
  })

  it('POI: ピンタップの選択変更では easeTo / fitBounds は呼ばれない', async () => {
    const ref = React.createRef()
    render(
      <Harness preActions={poiPre}>
        <PinTapHarness kind="poi" results={poiResults} ref={ref} />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(2))
    // load 時の fitBounds / easeTo をバースラインとして捕える
    const fitBoundsBefore = callsOf(map, 'fitBounds').length
    const easeToBefore = callsOf(map, 'easeTo').length

    const feature = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/1')
    await act(async () => {
      map.fire('click', 'poi-icon', {
        features: [feature],
        lngLat: { lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0] }
      })
    })
    // ピンタップ: カメラは動かない（選択が座標を込んでも easeTo / fitBounds は呼ばれない）
    expect(callsOf(map, 'easeTo')).toHaveLength(easeToBefore)
    expect(callsOf(map, 'fitBounds')).toHaveLength(fitBoundsBefore)
  })

  it('POI: カード由来の選択では従来どおりフォーカスする（easeTo）', async () => {
    const ref = React.createRef()
    render(
      <Harness preActions={poiPre}>
        <PinTapHarness kind="poi" results={poiResults} ref={ref} />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(2))
    const easeToBefore = callsOf(map, 'easeTo').length

    act(() => { ref.current.selectCard(poiA) })
    await waitFor(() => expect(callsOf(map, 'easeTo')).toHaveLength(easeToBefore + 1))
    expect(callsOf(map, 'easeTo')[easeToBefore].args[0]).toMatchObject({ center: [135.5, 34.7], zoom: 17 })
  })

  it('バリアフリー: ピンタップ（線）の選択変更では fitBounds は呼ばれない', async () => {
    const ref = React.createRef()
    render(
      <Harness preActions={bfPre}>
        <PinTapHarness kind="barrier_free" results={bfResults} ref={ref} />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(2))
    // load 時の fitBounds / easeTo をバースラインとして捕える
    const fitBoundsBefore = callsOf(map, 'fitBounds').length
    const easeToBefore = callsOf(map, 'easeTo').length

    const line = map._lastGeoJSON.data.features.find((f) => f.geometry.type === 'LineString')
    await act(async () => {
      map.fire('click', 'bf-line', { features: [line] })
    })
    // ピンタップ: fitBounds は新增されない
    expect(callsOf(map, 'fitBounds')).toHaveLength(fitBoundsBefore)
    expect(callsOf(map, 'easeTo')).toHaveLength(easeToBefore)
  })

  it('バリアフリー: カード由来の選択では従来どおりフォーカスする（fitBounds）', async () => {
    const ref = React.createRef()
    render(
      <Harness preActions={bfPre}>
        <PinTapHarness kind="barrier_free" results={bfResults} ref={ref} />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    await waitFor(() => expect(map._lastGeoJSON.data.features).toHaveLength(2))
    const fitBoundsBefore = callsOf(map, 'fitBounds').length

    act(() => { ref.current.selectCard(bfFootway) })
    await waitFor(() => expect(callsOf(map, 'fitBounds')).toHaveLength(fitBoundsBefore + 1))
    // 選択後の fitBounds は選択した線の範囲へ
    const fit = callsOf(map, 'fitBounds')[fitBoundsBefore]
    const [[w, s], [e, n]] = fit.args[0]
    expect(w).toBeLessThan(135.02)
    expect(e).toBeGreaterThan(135.0)
    expect(s).toBeLessThan(34.01)
    expect(n).toBeGreaterThan(34.0)
  })

  it('バリアフリー: 当たり判定レイヤ（bf-line-hit / bf-node-hit）を追加しクリック対象にする', async () => {
    render(
      <Harness preActions={bfPre}>
        <MobileResultsMap kind="barrier_free" />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    const layers = map._layers
    const nodeHit = layers.find((l) => l.id === 'bf-node-hit')
    const lineHit = layers.find((l) => l.id === 'bf-line-hit')
    expect(nodeHit).toBeTruthy()
    expect(lineHit).toBeTruthy()

    // 透明（opacity 0）で見た目を一切変えない
    expect(nodeHit.paint).toMatchObject({ 'circle-radius': 18, 'circle-opacity': 0 })
    expect(lineHit.paint).toMatchObject({ 'line-width': 20, 'line-opacity': 0 })

    // 同じ source・フィルタ
    expect(nodeHit.source).toBe('barrier-free')
    expect(nodeHit.filter).toEqual(['==', ['get', 'kind'], 'node'])
    expect(lineHit.filter).toEqual(['==', ['get', 'kind'], 'way'])

    // クリック委譲の対象に含まれている
    expect((map._handlers['click:bf-node-hit'] || []).length).toBeGreaterThan(0)
    expect((map._handlers['click:bf-line-hit'] || []).length).toBeGreaterThan(0)
  })

  it('バリアフリー: 点の当たり判定が線の当たり判定より上（重なった場所では点が選ばれる）', async () => {
    render(
      <Harness preActions={bfPre}>
        <MobileResultsMap kind="barrier_free" />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    const layerIds = map._layers.map((l) => l.id)
    const nodeHitIndex = layerIds.indexOf('bf-node-hit')
    const lineHitIndex = layerIds.indexOf('bf-line-hit')
    expect(nodeHitIndex).toBeGreaterThan(lineHitIndex)
  })
})

describe('MobileResultsMap: 中心マーカー（距離計算の基準点）', () => {
  it('centerMarkerGeoJSON: 中心（{lat, lon}）が渡されたら1 feature の FeatureCollection を作る', () => {
    const fc = centerMarkerGeoJSON({ lat: 34.71, lon: 135.51 })
    expect(fc.type).toBe('FeatureCollection')
    expect(fc.features).toHaveLength(1)
    expect(fc.features[0].geometry).toEqual({ type: 'Point', coordinates: [135.51, 34.71] })
    expect(fc.features[0].properties).toMatchObject({ kind: 'center' })
  })

  it('centerMarkerGeoJSON: null / 不正なら空の FeatureCollection（マーカー非表示）', () => {
    expect(centerMarkerGeoJSON(null).features).toHaveLength(0)
    expect(centerMarkerGeoJSON(undefined).features).toHaveLength(0)
    expect(centerMarkerGeoJSON({}).features).toHaveLength(0)
    expect(centerMarkerGeoJSON({ lat: null, lon: 135.51 }).features).toHaveLength(0)
    expect(centerMarkerGeoJSON({ lat: NaN, lon: 135.51 }).features).toHaveLength(0)
    expect(centerMarkerGeoJSON({ lat: 34.71, lon: NaN }).features).toHaveLength(0)
  })

  it('center prop を渡すと search-center ソースに中心の feature が入る', async () => {
    render(
      <Harness preActions={[{
        type: 'SET_RESULTS', payload: [poiA, poiB]
      }, { type: 'SET_STATUS', payload: 'success' }]}
      >
        <MobileResultsMap kind="poi" center={{ lat: 34.71, lon: 135.51 }} />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    const centerSource = map._sources.get('search-center')
    expect(centerSource).toBeTruthy()
    expect(centerSource.type).toBe('geojson')
    // (アイコンピン) setData はアイコン読込の後に行われるため待つ
    await waitFor(() => {
      expect(centerSource._data.features).toHaveLength(1)
      expect(centerSource._data.features[0].geometry.coordinates).toEqual([135.51, 34.71])
    })
  })

  it('center prop を渡さないと search-center ソースは空（マーカー非表示）', async () => {
    render(
      <Harness preActions={[{
        type: 'SET_RESULTS', payload: [poiA, poiB]
      }, { type: 'SET_STATUS', payload: 'success' }]}
      >
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    const centerSource = map._sources.get('search-center')
    expect(centerSource).toBeTruthy()
    await waitFor(() => expect(centerSource._data.features).toHaveLength(0))
  })

  it('検索（bbox）が変わると中心マーカーが正しい位置に一度表示される', async () => {
    let dispatchRef
    function SearchControl() {
      const [state, dispatch] = React.useReducer(
        appReducer,
        [
          { type: 'SET_RESULTS', payload: [poiA, poiB] },
          { type: 'SET_STATUS', payload: 'success' },
          { type: 'SET_BBOX', payload: { south: 34.7, west: 135.5, north: 34.72, east: 135.52 } }
        ],
        (acts) => acts.reduce((s, a) => appReducer(s, a), createInitialState())
      )
      dispatchRef = dispatch
      // MobileListTab と同様に、中心は bbox から決まる
      const center = searchCenterOf(state.bbox)
      return (
        <AppContext.Provider value={{ state, dispatch }}>
          <MobileResultsMap kind="poi" center={center} />
        </AppContext.Provider>
      )
    }
    render(<SearchControl />)
    await flushLoad()
    const map = getMap()
    const centerSource = map._sources.get('search-center')
    // 最初の検索の中心: lat (34.7+34.72)/2=34.71, lon (135.5+135.52)/2=135.51
    await waitFor(() => expect(centerSource._data.features).toHaveLength(1))
    expect(centerSource._data.features[0].geometry.coordinates).toEqual([135.51, 34.71])

    // 再検索: bbox を変えると center も変わる → マーカーが正しい位置に一度表示される
    await act(async () => {
      dispatchRef({ type: 'SET_BBOX', payload: { south: 34.75, west: 135.55, north: 34.77, east: 135.57 } })
    })
    await waitFor(() => {
      expect(centerSource._data.features).toHaveLength(1)
      const coords = centerSource._data.features[0].geometry.coordinates
      expect(coords[0]).toBeCloseTo(135.56, 5)
      expect(coords[1]).toBeCloseTo(34.76, 5)
    })
  })

  it('center の値が同じで参照だけが新しくなっても fitBounds / easeTo は再実行されない', async () => {
    const selection = { key: 'node/1', lon: 135.5, lat: 34.7 }
    let setCenter
    function CenterControl() {
      const [center, setCenterFn] = React.useState({ lat: 34.71, lon: 135.51 })
      setCenter = setCenterFn
      return <MobileResultsMap kind="poi" center={center} selection={selection} />
    }
    render(
      <Harness preActions={[{
        type: 'SET_RESULTS', payload: [poiA, poiB]
      }, { type: 'SET_STATUS', payload: 'success' }]}
      >
        <CenterControl />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    // load 時の fitBounds / easeTo をベースラインとして捕える
    await waitFor(() => expect(callsOf(map, 'fitBounds')).toHaveLength(1))
    const fitBoundsBefore = callsOf(map, 'fitBounds').length
    const easeToBefore = callsOf(map, 'easeTo').length

    // 値が同じ（34.71, 135.51）だが参照だけ新しい center を渡して再レンダリング
    await act(async () => { setCenter({ lat: 34.71, lon: 135.51 }) })
    // fitBounds / easeTo は再実行されない（キュー186 回帰: 中心が参照だけ変わることは再検索ではない）
    expect(callsOf(map, 'fitBounds')).toHaveLength(fitBoundsBefore)
    expect(callsOf(map, 'easeTo')).toHaveLength(easeToBefore)
  })

  it('中心マーカーのレイヤはクリック対象（clickableLayers）に含まれない', async () => {
    render(
      <Harness preActions={[{
        type: 'SET_RESULTS', payload: [poiA, poiB]
      }, { type: 'SET_STATUS', payload: 'success' }]}
      >
        <MobileResultsMap kind="poi" center={{ lat: 34.71, lon: 135.51 }} />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    const layerIds = map._layers.map((l) => l.id)
    // 中心マーカーのレイヤが存在する
    expect(layerIds).toContain('search-center-ring')
    expect(layerIds).toContain('search-center-dot')
    // クリックイベントは登録されていない（タップしても選択しない）
    expect(map._handlers['click:search-center-ring']).toBeUndefined()
    expect(map._handlers['click:search-center-dot']).toBeUndefined()
  })
})

describe('MobileResultsMap: 冊子ポリゴン（公開マップ・冊子モード）', () => {
  // モックのソースは生成時の def.data をそのまま持ち、setData 後は _data に
  // 入るため、どちらでも読める HELPER を使う
  const bookletSourceData = (map) => {
    const src = map.getSource('booklet-polygons')
    return src?._data ?? src?.data
  }
  const polygonFeature = {
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [[[135.5, 34.7], [135.6, 34.7], [135.6, 34.8], [135.5, 34.8], [135.5, 34.7]]],
    },
    properties: { key: 'one', userid: '作者A', color: '#be5372', booklet: true },
  }
  const lineFeature = {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: [[135.5, 34.7], [135.6, 34.75]] },
    properties: { key: 'two', userid: '作者B', color: '#a76821', booklet: true },
  }
  const makePolygons = (features) => ({ type: 'FeatureCollection', features })

  it('塗り・輪郭・点の3レイヤを冊子用ソースから描き、データはそのまま反映される', async () => {
    const polygons = makePolygons([polygonFeature, lineFeature])
    render(
      <Harness>
        <MobileResultsMap results={[]} polygons={polygons} onPolygonClick={vi.fn()} />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    const layerIds = map._layers.map((l) => l.id)
    expect(layerIds).toContain('booklet-polygon-fill')
    expect(layerIds).toContain('booklet-polygon-line')
    expect(layerIds).toContain('booklet-polygon-point')
    // 色は各 feature の properties.color（冊子のテーマ色）から取る
    const fill = map._layers.find((l) => l.id === 'booklet-polygon-fill')
    const line = map._layers.find((l) => l.id === 'booklet-polygon-line')
    const point = map._layers.find((l) => l.id === 'booklet-polygon-point')
    expect(fill.paint['fill-color']).toEqual(['get', 'color'])
    expect(fill.paint['fill-opacity']).toBe(0.15) // 塗りは半透明
    expect(line.paint['line-color']).toEqual(['get', 'color'])
    expect(point.paint['circle-color']).toEqual(['get', 'color'])
    expect(point.filter).toEqual(['==', ['geometry-type'], 'Point'])
    // ソースには渡された FeatureCollection が入る
    expect(bookletSourceData(map)).toEqual(polygons)
  })

  it('ポリゴンをタップすると onPolygonClick が feature の properties で呼ばれる', async () => {
    const onPolygonClick = vi.fn()
    render(
      <Harness>
        <MobileResultsMap results={[]} polygons={makePolygons([polygonFeature, lineFeature])} onPolygonClick={onPolygonClick} />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    act(() => {
      map.fire('click', 'booklet-polygon-fill', { features: [polygonFeature] })
      map.fire('click', 'booklet-polygon-line', { features: [lineFeature] })
    })
    expect(onPolygonClick.mock.calls).toEqual([[polygonFeature.properties], [lineFeature.properties]])
  })

  it('polygons が変わるとソースが更新される', async () => {
    const first = makePolygons([polygonFeature])
    const { rerender } = render(
      <Harness>
        <MobileResultsMap results={[]} polygons={first} onPolygonClick={vi.fn()} />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    expect(bookletSourceData(map)).toEqual(first)
    const second = makePolygons([lineFeature])
    await act(async () => { rerender(
      <Harness>
        <MobileResultsMap results={[]} polygons={second} onPolygonClick={vi.fn()} />
      </Harness>
    ) })
    expect(bookletSourceData(map)).toEqual(second)
  })

  it('polygons 未指定なら空データのまま（他モードの地図に影響しない）', async () => {
    render(
      <Harness>
        <MobileResultsMap results={[]} />
      </Harness>
    )
    await flushLoad()
    const map = getMap()
    expect(bookletSourceData(map)).toEqual({ type: 'FeatureCollection', features: [] })
  })
})

// ===== 写真ピン（2026-12-18 指示: 写真がある施設定場は丸写真ピン） =====
describe('MobileResultsMap: photoPinCandidates（表示範囲・上限・対象外）', () => {
  it('写真ソースがあるピンだけを対象にする', () => {
    const withPhoto = { type: 'node', id: 1, name: 'x', lat: 34.85, lon: 135.5, tags: { wikimedia_commons: 'https://upload.wikimedia.org/x.jpg' } }
    const noPhoto = { type: 'node', id: 2, name: 'y', lat: 34.85, lon: 135.5, tags: { amenity: 'cafe' } }
    expect(photoPinCandidates([withPhoto, noPhoto], null)).toEqual([withPhoto])
  })

  it('bounds を渡すと範囲内のピンだけ（mock 形式の getBounds()  ）', () => {
    const bounds = { _southWest: { lat: 34.8, lng: 135.4 }, _northEast: { lat: 34.9, lng: 135.6 } }
    const inside = { type: 'node', id: 1, lat: 34.85, lon: 135.5, tags: { wikimedia_commons: 'https://upload.wikimedia.org/y.jpg' } }
    const outside = { type: 'node', id: 2, lat: 34.7, lon: 135.5, tags: { wikimedia_commons: 'https://upload.wikimedia.org/y.jpg' } }
    expect(photoPinCandidates([inside, outside], bounds)).toEqual([inside])
  })

  it('冊子ピン（type=booklet）・バリアフリー（bf）・座標なしは対象外', () => {
    const tags = { wikimedia_commons: 'https://upload.wikimedia.org/y.jpg' }
    const booklet = { type: 'booklet', id: 1, lat: 34.85, lon: 135.5, tags }
    const bf = { type: 'way', id: 2, lat: 34.85, lon: 135.5, bf: { kind: 'way' }, tags }
    const noCoord = { type: 'node', id: 3, lat: null, lon: null, tags }
    expect(photoPinCandidates([booklet, bf, noCoord], null)).toEqual([])
  })

  it('上限 PHOTO_PIN_LIMIT（120）件までに抑える', () => {
    const many = Array.from({ length: 150 }, (_, i) => ({
      type: 'node', id: 1000 + i, lat: 34.85, lon: 135.5,
      tags: { wikimedia_commons: 'https://upload.wikimedia.org/y.jpg' },
    }))
    expect(photoPinCandidates(many, null)).toHaveLength(120)
  })
})

describe('MobileResultsMap: 写真ピン（wikimedia_commons 等のタグがある施設定場）', () => {
  const PHOTO_URL = 'https://upload.wikimedia.org/wikipedia/commons/thumb/x/60/Cafe.jpg/330px-Cafe.jpg'
  // 表示範囲内（mock の既定 bounds: lat 34.8-34.9 / lon 135.4-135.6）の施設
  const photoPoi = {
    type: 'node', id: 9001, name: '写真カフェ', lat: 34.85, lon: 135.5,
    tags: { amenity: 'cafe', name: '写真カフェ', 'name:ja': '日本語のカフェ名', wikimedia_commons: PHOTO_URL },
  }
  const plainPoi = {
    type: 'node', id: 9002, name: '通常カフェ', lat: 34.84, lon: 135.51,
    tags: { amenity: 'cafe', name: '通常カフェ' },
  }
  const pre = [
    { type: 'SET_RESULTS', payload: [photoPoi, plainPoi] },
    { type: 'SET_STATUS', payload: 'success' },
  ]

  // jsdom には canvas 2D がないため、丸切り抜き処理を擬装するスタブを付ける
  function stubCanvas() {
    const ctx = {
      save: () => {}, beginPath: () => {}, arc: () => {}, clip: () => {}, restore: () => {},
      drawImage: () => {},
      getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    }
    return vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
  }

  beforeEach(() => {
    clearPhotoUrlCache()
  })
  afterEach(() => {
    clearPhotoUrlCache()
    // stubCanvas のスパイを必ず戻す（次のテストの canvas 2D 不在検証に影響しないよう）
    vi.restoreAllMocks()
  })

  it('写真があるピンは丸写真アイコン（photo-node-9001）で描画され、無いピンは種別アイコンのまま', async () => {
    stubCanvas()
    render(
      <Harness preActions={pre}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    await waitFor(() => {
      const features = map._lastGeoJSON.data.features
      const photo = features.find((f) => f.properties.key === 'node/9001')
      const plain = features.find((f) => f.properties.key === 'node/9002')
      // 写真ピン: 丸写真アイコンが登録され、種別アイコンではない
      expect(photo.properties).toMatchObject({ icon: 'photo-node-9001', hasPhoto: true, name: '日本語のカフェ名' })
      expect(map._images.has('photo-node-9001')).toBe(true)
      // 写真のないピン: 従来どおり種別アイコン
      expect(plain.properties).toMatchObject({ icon: 'cafe.png', hasPhoto: false, name: '通常カフェ' })
      const icon = map._layers.find((layer) => layer.id === 'poi-icon')
      const selectedIcon = map._layers.find((layer) => layer.id === 'poi-selected-icon')
      const hasPhoto = ['boolean', ['get', 'hasPhoto'], false]
      expect(icon.layout['icon-size']).toEqual([
        'step', ['zoom'], ['case', hasPhoto, 28 / 64, 0.25],
        16, ['case', hasPhoto, 34 / 64, 0.3125],
        17, ['case', hasPhoto, 40 / 64, 0.375],
      ])
      expect(selectedIcon.layout['icon-size']).toEqual(icon.layout['icon-size'])
    })
  })

  it('表示範囲外のピンは写真を解決せず、moveend で範囲内になったら解決する', async () => {
    stubCanvas()
    // 既定 bounds（lat 34.8〜）より南の施設
    const southPoi = { ...photoPoi, id: 9003, lat: 34.7, name: '南の写真カフェ' }
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [southPoi] },
        { type: 'SET_STATUS', payload: 'success' },
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    await waitFor(() => {
      const feature = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/9003')
      expect(feature.properties.icon).toBe('cafe.png')
    })
    // 範囲外では写真URLの読み込みを行わない
    expect(callsOf(map, 'loadImage').some((c) => c.args.includes(PHOTO_URL))).toBe(false)

    // カメラを南へ動かした（moveend）→ 範囲内になり写真が解決される
    const bounds = map.getBounds()
    bounds._southWest.lat = 34.65
    await act(async () => { map.fire('moveend') })
    await waitFor(() => {
      const feature = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/9003')
      expect(feature.properties.icon).toBe('photo-node-9003')
    })
    expect(map._images.has('photo-node-9003')).toBe(true)
  })

  it('moveend で新規候補が無ければ setData しない（無駄な再描画をしない）', async () => {
    stubCanvas()
    render(
      <Harness preActions={pre}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/9001').properties.icon)
        .toBe('photo-node-9001')
    })
    // setData は毎回新しい GeoJSON オブジェクトを _lastGeoJSON に入れるため、
    // 同じオブジェクトのままなら setData が呼ばれていない（= 再描画していない）
    const last = map._lastGeoJSON
    await act(async () => { map.fire('moveend') })
    await act(async () => {})
    expect(map._lastGeoJSON).toBe(last)
  })

  it('写真の読み込みに失敗したピンは種別アイコンへフォールバックする', async () => {
    stubCanvas()
    mockState.api.setImageLoadFailures([PHOTO_URL])
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [photoPoi] },
        { type: 'SET_STATUS', payload: 'success' },
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    await waitFor(() => {
      const feature = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/9001')
      expect(feature.properties.icon).toBe('cafe.png')
    })
    expect(map._images.has('photo-node-9001')).toBe(false)
  })

  it('canvas 2D が使えない環境でも種別アイコンへフォールバックし落ちない', async () => {
    // stubCanvas せず getContext を null にする（jsdom 既定の挙動と同等）
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [photoPoi] },
        { type: 'SET_STATUS', payload: 'success' },
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    await waitFor(() => {
      const feature = map._lastGeoJSON.data.features.find((f) => f.properties.key === 'node/9001')
      expect(feature.properties.icon).toBe('cafe.png')
    })
    expect(map._images.has('photo-node-9001')).toBe(false)
  })

  it('冊子ピン（type=booklet）に画像タグがあっても写真ピンにしない', async () => {
    stubCanvas()
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [{ ...photoPoi, type: 'booklet' }] },
        { type: 'SET_STATUS', payload: 'success' },
      ]}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features).toHaveLength(1)
    })
    const icon = map._lastGeoJSON.data.features[0].properties.icon
    expect(icon.startsWith('photo-')).toBe(false)
    expect([...map._images.keys()].some((k) => k.startsWith('photo-'))).toBe(false)
  })

  it('バリアフリー地図（kind=barrier_free）では写真ピンを解決しない', async () => {
    stubCanvas()
    render(
      <Harness preActions={[
        { type: 'SET_RESULTS', payload: [{ ...photoPoi, bf: { kind: 'node', geometry: [135.5, 34.85] } }] },
        { type: 'SET_STATUS', payload: 'success' },
      ]}>
        <MobileResultsMap kind="barrier_free" />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    await act(async () => {})
    expect([...map._images.keys()].some((k) => k.startsWith('photo-'))).toBe(false)
  })
})

// ===== 冊子ピン（2026-12-18 指示: 所有者名の頭文字＋テーマ色の丸アイコン） =====
describe('MobileResultsMap: 冊子ピン（type=booklet のテーマ色＋頭文字アイコン）', () => {
  // PublicFacilityMap が渡す冊子ピン形状（group 付きの疑似結果）
  const bookPoi = (over = {}) => ({
    type: 'booklet', id: 'bk1', name: '花の冊子', lat: 34.85, lon: 135.5, tags: {},
    group: { key: 'bk1', userid: '作者A', book: '花の冊子', theme: 'sakura', ...over },
  })
  const pre = [
    { type: 'SET_RESULTS', payload: [bookPoi()] },
    { type: 'SET_STATUS', payload: 'success' },
  ]

  // canvas 2D の擬装（呼び出しを記録して色・頭文字の検証に使う）。ctx を返す
  function stubCanvas() {
    const ctx = {
      calls: [],
      save: () => {}, beginPath: () => {}, arc: () => {}, clip: () => {}, restore: () => {},
      drawImage: () => {},
      fill() { this.calls.push(['fill', this.fillStyle]) },
      fillText(text, x, y) { this.calls.push(['fillText', text, x, y, this.fillStyle]) },
      getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
    return ctx
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('冊子ピンはテーマ色の円＋所有者名の頭文字アイコン（booklet-bk1）で描画される', async () => {
    stubCanvas()
    render(
      <Harness preActions={pre}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features).toHaveLength(1)
    })
    const feature = map._lastGeoJSON.data.features[0]
    expect(feature.properties.type).toBe('booklet')
    expect(feature.properties.icon).toBe('booklet-bk1')
    expect(map._images.has('booklet-bk1')).toBe(true)
    // 既存の選択・クリック用の識別情報（key/name）は従来どおり
    expect(feature.properties.name).toBe('花の冊子')
  })

  it('円の色は冊子ポリゴンのテーマ色と一致し、頭文字は白で描く', async () => {
    const ctx = stubCanvas()
    render(
      <Harness preActions={pre}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    // 同じグループから作ったポリゴンの色とピン円の色が一致する
    const polygons = bookletPolygonsGeoJSON([{ ...bookPoi().group, points: [[135.5, 34.85]] }])
    const polygonColor = polygons.features[0].properties.color
    expect(ctx.calls).toContainEqual(['fill', polygonColor])
    // 所有者名「作者A」の頭文字「作」を白文字で描く
    expect(ctx.calls).toContainEqual(['fillText', '作', 64, 64, '#ffffff'])
  })

  it('再検索（applyData 再実行）でも冊子アイコンの登録（addImage）は1回だけ', async () => {
    stubCanvas()
    let dispatchRef
    function Inner() {
      const [state, dispatch] = React.useReducer(
        appReducer,
        pre,
        (acts) => acts.reduce((s, a) => appReducer(s, a), createInitialState())
      )
      dispatchRef = dispatch
      return (
        <AppContext.Provider value={{ state, dispatch }}>
          <MobileResultsMap kind="poi" />
        </AppContext.Provider>
      )
    }
    render(<Inner />)
    await flushLoad()

    const map = getMap()
    await waitFor(() => {
      expect(map._images.has('booklet-bk1')).toBe(true)
    })
    // 同じ結果での再検索 → applyData が再実行されても、登録済みアイコンは再登録しない
    // （bookletPins キャッシュ。実 MapLibre は同名 addImage で例外になるため重要）
    const spy = vi.spyOn(map, 'addImage')
    await act(async () => {
      dispatchRef({ type: 'SET_RESULTS', payload: [bookPoi()] })
    })
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features).toHaveLength(1)
    })
    expect(map._images.has('booklet-bk1')).toBe(true)
    expect(spy.mock.calls.filter((c) => c[0] === 'booklet-bk1')).toHaveLength(0)
  })

  it('canvas 2D が使えない環境では従来の種別アイコンへフォールバックする', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    render(
      <Harness preActions={pre}>
        <MobileResultsMap kind="poi" />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    await waitFor(() => {
      expect(map._lastGeoJSON.data.features).toHaveLength(1)
    })
    const feature = map._lastGeoJSON.data.features[0]
    // 冊子アイコンを登録せず、従来のフォールバック種別アイコンへ落ちる
    expect(feature.properties.icon).toBe(FALLBACK_ICON)
    expect(map._images.has('booklet-bk1')).toBe(false)
  })
})

describe('MobileResultsMap: 束ねウェイの線強調（#bf-way-bundle）', () => {
  const bfWays = [
    {
      type: 'way', id: 301, name: null,
      tags: { highway: 'footway', tactile_paving: 'yes' },
      bf: { kind: 'way', tactile: 'yes', geometry: [[135.6, 34.6], [135.61, 34.6]] }
    },
    {
      type: 'way', id: 302, name: null,
      tags: { highway: 'path', tactile_paving: 'yes' },
      bf: { kind: 'way', tactile: 'yes', geometry: [[135.62, 34.6], [135.63, 34.6]] }
    }
  ]
  const bfPre = [
    { type: 'SET_RESULTS', payload: bfWays },
    { type: 'SET_STATUS', payload: 'success' }
  ]
  const selectedLine = (map) => map._layers.find((l) => l.id === 'bf-selected-line')
  const selectedNode = (map) => map._layers.find((l) => l.id === 'bf-selected-node')

  it('highlightKeys が1件でも選択レイヤのフィルタがそのキーに一致する', async () => {
    render(
      <Harness preActions={bfPre}>
        <MobileResultsMap kind="barrier_free" highlightKeys={['way/301']} />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    // 選択なし＋highlightKeys 1件 → 単一キーの一致フィルタ
    expect(selectedLine(map).filter).toEqual(['all', ['==', ['get', 'kind'], 'way'], ['==', ['get', 'key'], 'way/301']])
    expect(selectedNode(map).filter).toEqual(['all', ['==', ['get', 'kind'], 'node'], ['==', ['get', 'key'], 'way/301']])
  })

  it('highlightKeys が複数件のとき選択レイヤのフィルタが in 式になる', async () => {
    render(
      <Harness preActions={bfPre}>
        <MobileResultsMap kind="barrier_free" highlightKeys={['way/301', 'way/302']} />
      </Harness>
    )
    await flushLoad()

    const map = getMap()
    expect(selectedLine(map).filter).toEqual([
      'all', ['==', ['get', 'kind'], 'way'],
      ['in', ['get', 'key'], ['literal', ['way/301', 'way/302']]]
    ])
  })

  it('highlightKeys だけの選択（束ねカードのタップ）ではカメラを動かさない', async () => {
    // selection は安定した参照にする（highlightKeys 変更時の再レンダーで
    // 新しいオブジェクトになるとカメラ移動の判定が変わるため）
    const selection = { key: 'way/301', lat: 34.6, lon: 135.6 }
    function Inner() {
      const [highlightKeys, setHighlightKeys] = React.useState(null)
      return (
        <>
          <button
            type="button"
            onClick={() => setHighlightKeys((k) => (k ? null : ['way/301', 'way/302']))}
          >
            highlightKeys切替
          </button>
          <MobileResultsMap kind="barrier_free" selection={selection} highlightKeys={highlightKeys} />
        </>
      )
    }
    render(<Harness preActions={bfPre}><Inner /></Harness>)
    await flushLoad()

    const map = getMap()
    // 初期選択（way/301）のフォーカスでカメラは動く（fitBounds or panTo）
    await waitFor(() => {
      expect(callsOf(map, 'fitBounds').length + callsOf(map, 'panTo').length).toBeGreaterThan(0)
    })
    const before = callsOf(map, 'fitBounds').length + callsOf(map, 'panTo').length
    // highlightKeys だけが変わっても selection は同じオブジェクト → カメラは動かない
    await act(() => { fireEvent.click(screen.getByRole('button', { name: 'highlightKeys切替' })) })
    expect(callsOf(map, 'fitBounds').length + callsOf(map, 'panTo').length).toBe(before)
    // ただしハイライトフィルタは更新される
    expect(selectedLine(map).filter).toEqual([
      'all', ['==', ['get', 'kind'], 'way'],
      ['in', ['get', 'key'], ['literal', ['way/301', 'way/302']]]
    ])
  })
})
