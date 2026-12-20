// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createMapLibreMock } from '../../test/maplibreMock'
import {
  attachHeadingCone,
  HEADING_CONE_SOURCE_ID,
  HEADING_CONE_FILL_LAYER_ID,
} from '../mapHeadingCone'

// 東京駅付近の座標（テスト用の基準点）
const LON = 139.7671
const LAT = 35.6812

let api
let map
let control
let detach

/** モック地図＋GeolocateControl を作成して attach する */
function setup({ loaded = false } = {}) {
  api = createMapLibreMock({ autoLoad: false })
  map = new api.Map({ container: 'map', center: [LON, LAT], zoom: 15 })
  control = new api.GeolocateControl({ positionOptions: { enableHighAccuracy: true } })
  if (loaded) map.loaded = () => true
  return { map, control }
}

/** window に deviceorientation 系イベントを流す */
function fireOrientation(type, props) {
  const event = new Event(type || 'deviceorientation')
  Object.assign(event, props)
  window.dispatchEvent(event)
}

function coneData() {
  const source = map.getSource(HEADING_CONE_SOURCE_ID)
  return source ? source._data : null
}

let savedDOE

beforeEach(() => {
  savedDOE = window.DeviceOrientationEvent
  setup()
})

afterEach(() => {
  if (detach) {
    detach()
    detach = null
  }
  if (savedDOE === undefined) {
    delete window.DeviceOrientationEvent
  } else {
    window.DeviceOrientationEvent = savedDOE
  }
  vi.restoreAllMocks()
})

describe('attachHeadingCone — ソースとレイヤの追加', () => {
  it('ロード前に attach しても、load 後にソース＋fillレイヤが追加される', () => {
    detach = attachHeadingCone(map, control)
    // load 前: まだソースはない
    expect(map.getSource(HEADING_CONE_SOURCE_ID)).toBe(null)
    map.fire('load')
    const source = map.getSource(HEADING_CONE_SOURCE_ID)
    expect(source).not.toBe(null)
    expect(source._data).toEqual({ type: 'FeatureCollection', features: [] })
    const layer = map._layers.find((l) => l.id === HEADING_CONE_FILL_LAYER_ID)
    expect(layer).toBeDefined()
    expect(layer.type).toBe('fill')
    expect(layer.source).toBe(HEADING_CONE_SOURCE_ID)
  })

  it('ロード済みの地図には即追加される', () => {
    setup({ loaded: true })
    detach = attachHeadingCone(map, control)
    expect(map.getSource(HEADING_CONE_SOURCE_ID)).not.toBe(null)
  })
})

describe('attachHeadingCone — コーンの描画', () => {
  it("'geolocate' と向きイベントが揃った時点でコーンが描画される", () => {
    detach = attachHeadingCone(map, control)
    map.fire('load')
    control.fire('geolocate', { coords: { longitude: LON, latitude: LAT } })
    // 位置のみ: まだコーンは描画しない
    expect(coneData().features).toEqual([])

    // alpha 90 → 方位 270（西）
    fireOrientation('deviceorientation', { alpha: 90 })
    const data = coneData()
    expect(data.features).toHaveLength(1)
    const feature = data.features[0]
    expect(feature.type).toBe('Feature')
    expect(feature.geometry.type).toBe('Polygon')
    const ring = feature.geometry.coordinates[0]
    expect(ring[0]).toEqual([LON, LAT])
    expect(ring[ring.length - 1]).toEqual([LON, LAT])
    // 西向きのコーン: 弧の点はすべて基準点より西
    for (const [lon] of ring.slice(1, -1)) {
      expect(lon).toBeLessThan(LON)
    }
  })

  it('webkitCompassHeading（iOS）でも描画される', () => {
    detach = attachHeadingCone(map, control)
    map.fire('load')
    control.fire('geolocate', { coords: { longitude: LON, latitude: LAT } })
    // 方位0（北）
    fireOrientation('deviceorientation', { webkitCompassHeading: 0 })
    const data = coneData()
    expect(data.features).toHaveLength(1)
    const ring = data.features[0].geometry.coordinates[0]
    for (const [, lat] of ring.slice(1, -1)) {
      expect(lat).toBeGreaterThan(LAT)
    }
  })

  it("deviceorientationabsolute（Android の絶対方位）も受け付ける", () => {
    detach = attachHeadingCone(map, control)
    map.fire('load')
    control.fire('geolocate', { coords: { longitude: LON, latitude: LAT } })
    // alpha 180 → 方位 180（南）
    fireOrientation('deviceorientationabsolute', { absolute: true, alpha: 180 })
    const data = coneData()
    expect(data.features).toHaveLength(1)
    const ring = data.features[0].geometry.coordinates[0]
    for (const [, lat] of ring.slice(1, -1)) {
      expect(lat).toBeLessThan(LAT)
    }
  })

  it('向きが取得できないときは点のみ（コーンは描画されない）', () => {
    detach = attachHeadingCone(map, control)
    map.fire('load')
    control.fire('geolocate', { coords: { longitude: LON, latitude: LAT } })
    // 向きの情報がないイベント（非対応端末）
    fireOrientation('deviceorientation', {})
    expect(coneData().features).toEqual([])
    // イベントが何も飛ばない場合も同様
    control.fire('geolocate', { coords: { longitude: LON + 0.01, latitude: LAT + 0.01 } })
    expect(coneData().features).toEqual([])
  })

  it("'geolocate' が向きの取得より後でも描画される", () => {
    detach = attachHeadingCone(map, control)
    map.fire('load')
    fireOrientation('deviceorientation', { alpha: 270 }) // 方位90（東）
    control.fire('geolocate', { coords: { longitude: LON, latitude: LAT } })
    const data = coneData()
    expect(data.features).toHaveLength(1)
    const ring = data.features[0].geometry.coordinates[0]
    for (const [lon] of ring.slice(1, -1)) {
      expect(lon).toBeGreaterThan(LON)
    }
  })

  it('無効な座標の geolocate イベントは無視される', () => {
    detach = attachHeadingCone(map, control)
    map.fire('load')
    fireOrientation('deviceorientation', { alpha: 0 })
    control.fire('geolocate', {})
    control.fire('geolocate', { coords: null })
    control.fire('geolocate', { coords: { longitude: NaN, latitude: LAT } })
    expect(coneData().features).toEqual([])
    // 正しい座標が来れば描画される
    control.fire('geolocate', { coords: { longitude: LON, latitude: LAT } })
    expect(coneData().features).toHaveLength(1)
  })

  it("追従で 'geolocate' が繰り返し発火するとコーンの中心も追従する", () => {
    detach = attachHeadingCone(map, control)
    map.fire('load')
    fireOrientation('deviceorientation', { webkitCompassHeading: 0 })
    control.fire('geolocate', { coords: { longitude: LON, latitude: LAT } })
    expect(coneData().features[0].geometry.coordinates[0][0]).toEqual([LON, LAT])
    const LON2 = LON + 0.01
    const LAT2 = LAT + 0.02
    control.fire('geolocate', { coords: { longitude: LON2, latitude: LAT2 } })
    expect(coneData().features[0].geometry.coordinates[0][0]).toEqual([LON2, LAT2])
  })

  it('向きの更新も追従する', () => {
    detach = attachHeadingCone(map, control)
    map.fire('load')
    control.fire('geolocate', { coords: { longitude: LON, latitude: LAT } })
    // 北 → 東 へ向きの更新
    fireOrientation('deviceorientation', { webkitCompassHeading: 0 })
    let ring = coneData().features[0].geometry.coordinates[0]
    for (const [, lat] of ring.slice(1, -1)) expect(lat).toBeGreaterThan(LAT)
    fireOrientation('deviceorientation', { webkitCompassHeading: 90 })
    ring = coneData().features[0].geometry.coordinates[0]
    for (const [lon] of ring.slice(1, -1)) expect(lon).toBeGreaterThan(LON)
  })
})

describe('attachHeadingCone — iOS の許可要求（現在地ボタン押下時）', () => {
  function withLocateButton() {
    const button = document.createElement('button')
    map.getContainer = () => ({
      querySelector: (sel) => (sel === '.maplibregl-ctrl-geolocate' ? button : null),
    })
    return button
  }

  it('requestPermission 対応環境ではボタン1押下で1回だけ要求する', () => {
    const requestPermission = vi.fn().mockResolvedValue('granted')
    window.DeviceOrientationEvent = function DeviceOrientationEvent() {}
    window.DeviceOrientationEvent.requestPermission = requestPermission
    const button = withLocateButton()
    detach = attachHeadingCone(map, control)

    button.click()
    expect(requestPermission).toHaveBeenCalledTimes(1)
    // 2回目のクリックでは重複要求しない
    button.click()
    expect(requestPermission).toHaveBeenCalledTimes(1)
  })

  it('requestPermission 非対応環境（Androidなど）では何もしない', () => {
    delete window.DeviceOrientationEvent
    const button = withLocateButton()
    detach = attachHeadingCone(map, control)
    expect(() => button.click()).not.toThrow()
  })

  it('requestPermission が reject しても例外にならない（点のみ表示にフォールバック）', async () => {
    const requestPermission = vi.fn().mockRejectedValue(new Error('denied'))
    window.DeviceOrientationEvent = function DeviceOrientationEvent() {}
    window.DeviceOrientationEvent.requestPermission = requestPermission
    const button = withLocateButton()
    detach = attachHeadingCone(map, control)
    map.fire('load')

    button.click()
    // 非同期の拒否が未処理例外にならないことを確認（マイクロタスクをフラッシュ）
    await Promise.resolve()
    await Promise.resolve()
    expect(requestPermission).toHaveBeenCalledTimes(1)
    // 地図は通常どおり動作する
    control.fire('geolocate', { coords: { longitude: LON, latitude: LAT } })
    expect(coneData().features).toEqual([])
  })

  it('ボタンがない環境（モック既定）でも attach できる', () => {
    // getContainer の既定 querySelector は null を返す
    detach = attachHeadingCone(map, control)
    expect(() => map.fire('load')).not.toThrow()
  })
})

describe('attachHeadingCone — デタッチ（解放）', () => {
  it('ソースとレイヤを削除し、リスナーを解除する', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    detach = attachHeadingCone(map, control)
    map.fire('load')
    detach()
    detach = null

    expect(map.getSource(HEADING_CONE_SOURCE_ID)).toBe(null)
    expect(map._layers.find((l) => l.id === HEADING_CONE_FILL_LAYER_ID)).toBeUndefined()
    // window リスナーが解除されている
    const removedTypes = removeSpy.mock.calls.map((c) => c[0])
    expect(removedTypes).toContain('deviceorientation')
    expect(removedTypes).toContain('deviceorientationabsolute')

    // デタッチ後のイベントは無効（例外にもならない）
    expect(() => {
      control.fire('geolocate', { coords: { longitude: LON, latitude: LAT } })
      fireOrientation('deviceorientation', { alpha: 90 })
    }).not.toThrow()
  })

  it('デタッチは冪等（二重呼び出ししても安全）', () => {
    const d = attachHeadingCone(map, control)
    detach = d
    map.fire('load')
    d()
    expect(() => d()).not.toThrow()
  })

  it('ロード前のデタッチではソースは追加されない', () => {
    detach = attachHeadingCone(map, control)
    detach()
    detach = null
    // load が来ても追加されない（on('load') が解除されている）
    map.fire('load')
    expect(map.getSource(HEADING_CONE_SOURCE_ID)).toBe(null)
  })

  it('デタッチ後の現在地ボタンクリックで許可要求してもコーンは描画されない', () => {
    const requestPermission = vi.fn().mockResolvedValue('granted')
    window.DeviceOrientationEvent = function DeviceOrientationEvent() {}
    window.DeviceOrientationEvent.requestPermission = requestPermission
    const button = document.createElement('button')
    map.getContainer = () => ({
      querySelector: (sel) => (sel === '.maplibregl-ctrl-geolocate' ? button : null),
    })
    detach = attachHeadingCone(map, control)
    map.fire('load')
    detach()
    detach = null

    // ボタンの click リスナーも解除されている
    button.click()
    expect(requestPermission).not.toHaveBeenCalled()
    control.fire('geolocate', { coords: { longitude: LON, latitude: LAT } })
    expect(coneData()).toBe(null)
  })
})