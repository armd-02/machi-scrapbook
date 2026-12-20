/**
 * デバイスの向き（コンパス方位）を現在地マーカーにコーン（扇形）で表示する
 * 取り付けヘルパー。
 *
 * - GeolocateControl の 'geolocate' イベントで現在地を取得し、
 *   window の deviceorientation / deviceorientationabsolute イベントから
 *   方位を取得して、両方が揃った時点でコーンを GeoJSON ソースに描画する。
 * - iOS は DeviceOrientation の許可（requestPermission）が必要。許可要求は
 *   ユーザーアクション必須のため、現在地ボタン（.maplibregl-ctrl-geolocate）
 *   押下時に行う。許可が無い・非対応でも従来どおり点のみ（コーンは描画しない）。
 *
 * 戻りのデタッチ関数で全てのリソース（リスナー・ソース・レイヤ）を解放する。
 */
import {
  toHeadingFromOrientation,
  headingConeFeature,
  CONE_RADIUS_M,
  CONE_SPREAD_DEG,
} from './deviceOrientationHeading'

export const HEADING_CONE_SOURCE_ID = 'heading-cone'
export const HEADING_CONE_FILL_LAYER_ID = 'heading-cone-fill'

const EMPTY_FC = { type: 'FeatureCollection', features: [] }
const LOCATE_BUTTON_SELECTOR = '.maplibregl-ctrl-geolocate'

// コーンの塗り（GeolocateControl の青い点より濃く・半透明）
const CONE_FILL_PAINT = { 'fill-color': '#2563eb', 'fill-opacity': 0.35 }

/**
 * 地図と GeolocateControl にコーン表示の取り付けを行う。
 * @param {object} map MapLibre の Map インスタンス（モック可）
 * @param {object} geolocateControl GeolocateControl インスタンス（'geolocate' イベント発火）
 * @param {object} [options]
 * @param {number} [options.radiusMeters] コーン半径（メートル）
 * @param {number} [options.spreadDeg] コーン開き角（度）
 * @param {object} [options.win] 向きイベントを購読する window（テスト差し替え用）
 * @returns {() => void} デタッチ関数（冪等）
 */
export function attachHeadingCone(map, geolocateControl, options = {}) {
  const {
    radiusMeters = CONE_RADIUS_M,
    spreadDeg = CONE_SPREAD_DEG,
    win = globalThis.window,
  } = options

  let position = null // [経度, 緯度]
  let heading = null // 方位（度・0＝北・時計回り）
  let attached = false // ソース/レイヤ追加済みか
  let disposed = false
  let permissionRequested = false
  let button = null

  const render = () => {
    if (!attached) return
    const source = map.getSource(HEADING_CONE_SOURCE_ID)
    if (!source) return
    if (!position || heading == null) {
      source.setData(EMPTY_FC)
      return
    }
    const feature = headingConeFeature(position[0], position[1], heading, {
      radiusMeters,
      spreadDeg,
    })
    source.setData(feature ? { type: 'FeatureCollection', features: [feature] } : EMPTY_FC)
  }

  // ソース＋レイヤの追加（MapLibre はスタイル読込完了後に必要）。
  // 呼び出し時点で作成直後の地図が中心なので 'load' を待つ。
  const addConeLayers = () => {
    if (attached || disposed) return
    attached = true
    map.addSource(HEADING_CONE_SOURCE_ID, { type: 'geojson', data: EMPTY_FC })
    map.addLayer({
      id: HEADING_CONE_FILL_LAYER_ID,
      type: 'fill',
      source: HEADING_CONE_SOURCE_ID,
      paint: CONE_FILL_PAINT,
    })
    render()
  }

  const onLoad = () => addConeLayers()

  const onGeolocate = (result) => {
    const coords = result && result.coords
    if (!coords || !Number.isFinite(coords.longitude) || !Number.isFinite(coords.latitude)) return
    position = [coords.longitude, coords.latitude]
    render()
  }

  const onOrientation = (event) => {
    const next = toHeadingFromOrientation(event)
    if (next == null) return
    heading = next
    render()
  }

  // iOS は DeviceOrientation の許可要求がユーザーアクション内が必要。
  // 現在地ボタン押下時に一度だけ要求する。非対応環境（requestPermission
  // 未定義）は何もしない＝従来どおり点のみ。拒否されても例外にしない。
  const requestOrientationPermission = () => {
    const ctor = win && win.DeviceOrientationEvent
    if (!ctor || typeof ctor.requestPermission !== 'function') return
    if (permissionRequested) return
    permissionRequested = true
    try {
      const result = ctor.requestPermission()
      if (result && typeof result.catch === 'function') result.catch(() => {})
    } catch {
      // 要求に失敗しても点のみ表示を継続する
    }
  }

  if (geolocateControl && typeof geolocateControl.on === 'function') {
    geolocateControl.on('geolocate', onGeolocate)
  }
  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('deviceorientation', onOrientation)
    win.addEventListener('deviceorientationabsolute', onOrientation)
  }
  const container = typeof map.getContainer === 'function' ? map.getContainer() : null
  if (container && typeof container.querySelector === 'function') {
    button = container.querySelector(LOCATE_BUTTON_SELECTOR)
  }
  if (button && typeof button.addEventListener === 'function') {
    button.addEventListener('click', requestOrientationPermission)
  }

  if (typeof map.loaded === 'function' && map.loaded()) {
    addConeLayers()
  } else {
    map.on('load', onLoad)
  }

  return function detach() {
    if (disposed) return
    disposed = true
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('deviceorientation', onOrientation)
      win.removeEventListener('deviceorientationabsolute', onOrientation)
    }
    if (geolocateControl && typeof geolocateControl.off === 'function') {
      geolocateControl.off('geolocate', onGeolocate)
    }
    if (button && typeof button.removeEventListener === 'function') {
      button.removeEventListener('click', requestOrientationPermission)
    }
    try {
      map.off('load', onLoad)
      if (attached) {
        map.removeLayer(HEADING_CONE_FILL_LAYER_ID)
        map.removeSource(HEADING_CONE_SOURCE_ID)
        attached = false
      }
    } catch {
      // 地図破棄後などの多重解放では無視する
    }
  }
}