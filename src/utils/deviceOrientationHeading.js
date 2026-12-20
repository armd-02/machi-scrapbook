/**
 * デバイスの向き（コンパス方位）の取得と、現在地マーカー用コーン（扇形）
 * ジオメトリの純関数群。DOM・地図ライブラリへの依存なし。
 *
 * 方位の規約: 0＝北、時計回り（北東＝45、東＝90…）の角度（度）。
 */

// 地球半径（メートル・WGS84平均半径）
const EARTH_RADIUS_M = 6371008.8

// コーン（扇形）の既定値
export const CONE_RADIUS_M = 90 // 半径（メートル）
export const CONE_SPREAD_DEG = 45 // 開き角（度・合計）

/**
 * 角度を [0, 360) に正規化する。有限数でなければ null。
 * @param {number} deg
 * @returns {number|null}
 */
export function normalizeHeadingDeg(deg) {
  if (!Number.isFinite(deg)) return null
  return ((deg % 360) + 360) % 360
}

/**
 * DeviceOrientationEvent（またはその風合のオブジェクト）から方位を求める。
 * - iOS Safari: webkitCompassHeading（北からの時計回し角をそのまま使う）
 * - Android 他: alpha（北から反時計回りの角 → 360 - alpha で時計回し角に変換）
 * どちらもない・非数値なら null（＝向き不明。点のみの表示にフォールバックする）。
 * @param {{ webkitCompassHeading?: number, alpha?: number }|null|undefined} orientation
 * @returns {number|null} 方位（度・[0, 360)）。不明なら null
 */
export function toHeadingFromOrientation(orientation) {
  if (!orientation) return null
  const compass = orientation.webkitCompassHeading
  if (Number.isFinite(compass)) return normalizeHeadingDeg(compass)
  const alpha = orientation.alpha
  if (Number.isFinite(alpha)) return normalizeHeadingDeg(360 - alpha)
  return null
}

/**
 * 始点から方角と距離を進めた終点（球面近似・forward bearing 公式）。
 * @param {[number, number]} lonLat [経度, 緯度]
 * @param {number} bearingDeg 方角（度・0＝北・時計回り）
 * @param {number} distanceM 距離（メートル）
 * @returns {[number, number]} [経度, 緯度]
 */
export function destinationPoint(lonLat, bearingDeg, distanceM) {
  const [lon1, lat1] = lonLat
  const phi1 = (lat1 * Math.PI) / 180
  const lambda1 = (lon1 * Math.PI) / 180
  const theta = (bearingDeg * Math.PI) / 180
  const delta = distanceM / EARTH_RADIUS_M
  const sinPhi2 =
    Math.sin(phi1) * Math.cos(delta) +
    Math.cos(phi1) * Math.sin(delta) * Math.cos(theta)
  const phi2 = Math.asin(Math.min(1, Math.max(-1, sinPhi2)))
  const lambda2 =
    lambda1 +
    Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(phi1),
      Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2),
    )
  return [(lambda2 * 180) / Math.PI, (phi2 * 180) / Math.PI]
}

/**
 * 現在地を頂点とするコーン（扇形）の Polygon 外周座標 rings を返す。
 * 頂点 → 方角 ± spreadDeg/2 の弧上の点列 → 頂点（閉リング）の順。
 * 不正入力（座標・角度・半径・開き角が非数値、半径または開き角が0以下）の
 * 場合は空配列。
 * @param {number} lon 経度
 * @param {number} lat 緯度
 * @param {number} headingDeg 方位（度・0＝北・時計回り）
 * @param {{ radiusMeters?: number, spreadDeg?: number }} [options]
 * @returns {Array<[number, number]>} 閉じた外周リング（不正時空配列）
 */
export function headingConeCoords(lon, lat, headingDeg, options = {}) {
  const { radiusMeters = CONE_RADIUS_M, spreadDeg = CONE_SPREAD_DEG } = options
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return []
  const heading = normalizeHeadingDeg(headingDeg)
  if (heading == null) return []
  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) return []
  if (!Number.isFinite(spreadDeg) || spreadDeg <= 0) return []
  // 弧を滑らかに描写する分割数（開き角が広いほど many にする）
  const segments = Math.min(36, Math.max(2, Math.ceil(spreadDeg / 10)))
  const startDeg = heading - spreadDeg / 2
  const ring = [[lon, lat]]
  for (let i = 0; i <= segments; i += 1) {
    const bearing = startDeg + (spreadDeg * i) / segments
    ring.push(destinationPoint([lon, lat], bearing, radiusMeters))
  }
  ring.push([lon, lat]) // リングを閉じる
  return ring
}

/**
 * コーン（扇形）の GeoJSON Feature を返す。ジオメトリが不正（空リング）の
 * 場合は null。
 * @param {number} lon 経度
 * @param {number} lat 緯度
 * @param {number} headingDeg 方位（度・0＝北・時計回り）
 * @param {{ radiusMeters?: number, spreadDeg?: number }} [options]
 * @returns {{ type: 'Feature', properties: object, geometry: object }|null}
 */
export function headingConeFeature(lon, lat, headingDeg, options = {}) {
  const ring = headingConeCoords(lon, lat, headingDeg, options)
  if (ring.length === 0) return null
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Polygon', coordinates: [ring] },
  }
}