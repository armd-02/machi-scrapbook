import { bookThemeAccent } from './bookThemes.js'

/**
 * 冊子ポリゴン（公開マップ・冊子モード、2026-12-17 ユーザー依頼）。
 * 各冊子の全登録施設の座標から凸包を求め、地図に描く GeoJSON を作る。
 * 収載施設が1件なら点（Point）、2件（または全部直線上）なら線（LineString）、
 * 3件以上ならPolygon（多角形）（Polygon）として扱う。色はその冊子のテーマ色
 * （冊子カード basic デザインのアクセント色 = --book-accent と同じ）。
 */

// Andrew の monotone chain による凸包。points: [[lon, lat], …]。
// 重複点と直線上の中間点は除いた反時計回りの頂点列を返す
// （終点は繰り返さない）。返り値が2点以下なら全部一直線上（または同一点）。
export function convexHull(points) {
  const unique = [...new Set(points.map((p) => `${p[0]},${p[1]}`))]
    .map((s) => s.split(',').map(Number))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (unique.length <= 2) return unique
  // cross が 0 以下（右回転または一直線上）なら popping。ほぼ一直線上の点も
  // 浮動小数誤差で弾かないよう微小な許容値を持つ（表示用の凸包なので十分）
  const EPS = 1e-12
  const cross = (o, a, b) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower = []
  for (const p of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= EPS) lower.pop()
    lower.push(p)
  }
  const upper = []
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= EPS) upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  return lower.concat(upper)
}

// 収載施設の座標リスト → 凸包の Geometry。
// 座標が0件（または全部不正）なら null、1件なら Point、2件（一直線）なら
// LineString、3件以上なら Polygon（リングは閉じる）を返す。
export function bookletHullGeometry(points) {
  if (!Array.isArray(points)) return null
  const valid = points.filter(
    (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])
  )
  if (valid.length === 0) return null
  const hull = convexHull(valid)
  if (hull.length === 1) return { type: 'Point', coordinates: hull[0] }
  if (hull.length === 2) return { type: 'LineString', coordinates: hull }
  return { type: 'Polygon', coordinates: [[...hull, hull[0]]] }
}

// 冊子グループの配列 → MobileResultsMap に渡す FeatureCollection。
// 各 feature の properties は { key, userid, color, booklet: true }。
// color はテーマのアクセント色（冊子カードと同じ色）。座標が無い冊子は
// ポリゴンは作らない（ピンも出ないため地図には何も出ない）。
export function bookletPolygonsGeoJSON(groups) {
  const features = []
  for (const group of groups ?? []) {
    const geometry = bookletHullGeometry(group.points)
    if (!geometry) continue
    features.push({
      type: 'Feature',
      geometry,
      properties: {
        key: group.key,
        userid: group.userid ?? null,
        color: bookThemeAccent(group.theme),
        booklet: true,
      },
    })
  }
  return { type: 'FeatureCollection', features }
}