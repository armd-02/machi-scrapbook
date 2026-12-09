/**
 * ローカル施設（手動追加）と地図上の施設（検索結果）の照合（Issue #77 第3段階-2）
 *
 * ギルド側に対応が残らない「先に OSM へ登録された施設」を検出するための純粋関数。
 * 検出の提示・送信前チェックの両方から使う。
 */
import { haversineKm } from './nearbyCandidates'

// 照合のしきい値距離（km）。150m 以内の候補だけを見る
export const MATCH_RADIUS_KM = 0.15

// 主タグとみなすタグキー（先頭に見つかったものがその施設の「種別」）。
// 手動追加ローカル施設の tags は実質1タグなので、優先順位は
// facilityLabels.js の TAG_KEY_PRIORITY と同じ考え方で固定する
const PRIMARY_TAG_KEYS = [
  'amenity',
  'shop',
  'tourism',
  'leisure',
  'office',
  'craft',
  'historic',
  'man_made',
  'railway',
  'aeroway',
  'highway',
  'healthcare',
  'sport',
  'public_transport',
  'emergency',
]

/** 名前を正規化する（前後空白の除去・連続空白の圧縮）。取得できなければ '' */
function nameOf(facility) {
  if (!facility) return ''
  const raw = facility.name ?? facility.tags?.name ?? facility.tags?.['name:ja'] ?? ''
  if (typeof raw !== 'string') return ''
  return raw.trim().replace(/\s+/g, ' ')
}

/** 主タグ値（amenity/shop 等の最初のもの）。無ければ null */
function primaryTypeOf(facility) {
  const tags = facility?.tags
  if (!tags) return null
  for (const key of PRIMARY_TAG_KEYS) {
    const value = tags[key]
    if (typeof value === 'string' && value !== '') return value
  }
  return null
}

/** 名前の一致: 完全一致、またはどちらかが他方を含む（部分一致） */
function nameMatches(localName, candidateName) {
  if (localName === candidateName) return true
  return localName.includes(candidateName) || candidateName.includes(localName)
}

/**
 * ローカル施設に一致する地図上の施設を1件返す。無ければ null。
 *
 * 条件（すべて満たす候補のみ）:
 *  - 距離 150m 以内（haversine 概算）
 *  - 名前が正規化のうえで完全一致、または部分一致（空名は候補にならない。
 *    ローカル施設側の名前が空なら照合しない）
 *  - 種別（主タグ値）が両方に付いていて食い違わない（片方が未設定なら
 *    名前と距離だけで判定する）
 *
 * 候補が複数あれば最も近いものを返す。
 *
 * @param {{lat: number, lon: number, name?: string, tags?: object}} localFacility
 * @param {Array<{lat: number, lon: number, name?: string, tags?: object}>} facilities
 * @returns {object|null} 一致した施設（facilities の要素そのもの）
 */
export function findOsmMatchForLocal(localFacility, facilities) {
  if (!localFacility || !Array.isArray(facilities)) return null
  const lat = localFacility.lat
  const lon = localFacility.lon
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const localName = nameOf(localFacility)
  if (localName === '') return null
  const localType = primaryTypeOf(localFacility)

  let best = null
  let bestDist = Infinity
  for (const facility of facilities) {
    if (!facility || !Number.isFinite(facility.lat) || !Number.isFinite(facility.lon)) continue
    const distanceKm = haversineKm(lat, lon, facility.lat, facility.lon)
    if (distanceKm > MATCH_RADIUS_KM) continue
    const name = nameOf(facility)
    if (name === '') continue
    if (!nameMatches(localName, name)) continue
    const type = primaryTypeOf(facility)
    if (localType != null && type != null && localType !== type) continue
    if (distanceKm < bestDist) {
      best = facility
      bestDist = distanceKm
    }
  }
  return best
}