/**
 * 検索履歴（地名履歴）ユーティリティ。
 *
 * 履歴には検索範囲（bbox）を保存しない。名前と座標（と自治体かどうか）
 * だけを保存し、復元時に範囲を作り直す（ユーザー指示 2026-12-19）。
 *
 * - 保存形式: { query, displayName, center: {lat, lon}, municipality: boolean, kind?: string }
 *   kind（候補の種別表示・「駅」等）は任意フィールド。旧履歴には無く、
 *   履歴選択時の種別表示は kind → municipalityフラグの順でフォールバックする
 * - 復元（historyEntryToBbox）:
 *   - 非自治体: 保存座標からの around 半径1.0km
 *   - 自治体: municipalities.json を名前で引き直して自治体のbboxを復元。
 *     引けない場合は代表点中心の around 半径1.0km にフォールバック
 * - 旧履歴（bbox付き）は読み込み時（loadPlaceHistory）に座標へ変換して
 *   移行する。移行があった場合はlocalStorageに保存し直し、履歴自体も更新する
 */

import { searchCenterOf, aroundSearchArea, searchAreaFromGeocode, AROUND_INITIAL_RADIUS_M } from './geo'
import { exactMatchMunicipalities, municipalityToCandidate, attachMunicipalityCenter } from './municipalities'
import { haversineKm } from './nearbyCandidates'

export const PLACE_HISTORY_KEY = 'machi-place-history-v1'
const MAX_PLACES = 10

/** 座標 { lat, lon } が妥当か */
function validCenter(c) {
  return !!c && Number.isFinite(c.lat) && Number.isFinite(c.lon)
}

/**
 * 履歴エントリの妥当性検証（新形式: 名前＋座標＋自治体フラグ）。
 * @param {object} entry 検証対象のエントリ
 * @returns {boolean} 保存・表示してよいエントリならtrue
 */
function validPlace(entry) {
  return (
    typeof entry?.query === 'string' && entry.query.trim() !== '' &&
    typeof entry.displayName === 'string' && entry.displayName.trim() !== '' &&
    validCenter(entry.center) &&
    typeof entry.municipality === 'boolean'
  )
}

/**
 * 旧形式（bbox付き）のエントリを新形式（座標のみ）へ変換する。
 * 既に新形式のものは同じ参照でそのまま返す。bboxが不正で変換できない場合も
 * そのまま返す（validPlaceで除外される）。
 * 自治体判定は旧bboxのsource（'municipality'）で行う。
 * @param {object} entry 保存されているエントリ
 * @returns {object} 新形式のエントリ（変換不要なら同じ参照）
 */
function migratePlace(entry) {
  if (!entry || typeof entry !== 'object') return entry
  if (entry.center !== undefined || entry.bbox === undefined) return entry
  const center = searchCenterOf(entry.bbox)
  if (!center) return entry
  return {
    query: entry.query,
    displayName: entry.displayName,
    center,
    municipality: entry.bbox.source === 'municipality'
  }
}

/**
 * 履歴を読み込む。旧履歴（bbox付き）は座標へ変換して移行し、移行が
 * 起きた場合は保存し直して履歴自体も更新する（次回以降は変換済みデータが
 * 読まれる）。保存を拒否されても変換後の一覧は返す。
 * @returns {Array} 履歴エントリ { query, displayName, center, municipality } の配列
 */
export function loadPlaceHistory() {
  try {
    const stored = JSON.parse(localStorage.getItem(PLACE_HISTORY_KEY))
    if (!Array.isArray(stored)) return []
    const migrated = stored.map(migratePlace)
    const places = migrated.filter(validPlace).slice(0, MAX_PLACES)
    // 旧形式エントリを変換した場合だけ保存し直す（書き込み回数を増やさない）
    if (migrated.some((entry, i) => entry !== stored[i])) {
      try {
        localStorage.setItem(PLACE_HISTORY_KEY, JSON.stringify(places))
      } catch {
        // 保存を拒否されても、変換後の履歴での復元は続ける
      }
    }
    return places
  } catch {
    return []
  }
}

/**
 * 確定した場所を履歴に記録する（先頭へ）。同一 displayName・同一座標の
 * エントリは重複とみなして置き換える。保存形式は新形式（座標のみ）で、
 * 検索範囲（bbox）は保存しない。municipality はbboxのsource由来。
 * @param {Array} history 現在の履歴
 * @param {{ query: string, displayName: string, bbox: object }} entry 確定した場所
 *   （bboxは座標・自治体判定の導出にだけ使う。保存されない）
 * @returns {Array} 更新後の履歴
 */
export function rememberPlace(history, entry) {
  const center = entry?.bbox ? searchCenterOf(entry.bbox) : null
  const place = {
    query: entry?.query,
    displayName: entry?.displayName,
    center,
    municipality: entry?.bbox?.source === 'municipality'
  }
  // 種別表示用（任意）: 文字列のときだけ保存する（履歴からの再選択時に入力欄
  // 近くに種別を出せるように。ユーザー指摘 2026-12-19）
  if (typeof entry?.kind === 'string' && entry.kind.trim() !== '') {
    place.kind = entry.kind.trim()
  }
  if (!validPlace(place)) return history
  const samePlace = (p) =>
    p.displayName === place.displayName &&
    p.center.lat === place.center.lat &&
    p.center.lon === place.center.lon
  const next = [place, ...history.filter((p) => !samePlace(p))].slice(0, MAX_PLACES)
  try {
    localStorage.setItem(PLACE_HISTORY_KEY, JSON.stringify(next))
  } catch {
    // 保存を拒否されてもメモリ上の履歴は維持する
  }
  return next
}

/**
 * 履歴から1エントリを削除する（最近使った地名の×ボタン用・ユーザー提案 2026-12-19）。
 * エントリの同一判定は rememberPlace と同じ（displayName＋座標の完全一致）。
 * 削除後に localStorage へ保存し直す（保存拒否されてもメモリ上の履歴は更新する）。
 * @param {Array} history 現在の履歴
 * @param {object} target 削除するエントリ
 * @returns {Array} 更新後の履歴（該当なしなら同じ配列）
 */
export function removePlaceHistory(history, target) {
  const next = history.filter((p) => !(
    p.displayName === target?.displayName &&
    validCenter(p.center) && p.center.lat === target?.center?.lat &&
    p.center.lon === target?.center?.lon
  ))
  if (next.length === history.length) return history
  try {
    localStorage.setItem(PLACE_HISTORY_KEY, JSON.stringify(next))
  } catch {
    // 保存を拒否されてもメモリ上の履歴は維持する
  }
  return next
}

/**
 * 履歴エントリから復元時の検索範囲（bbox）を作り直す。
 *
 * - 自治体（municipality: true）: municipalities.json を名前で引き直す
 *   （query → displayName の順で完全一致）。同名が複数ある場合は保存座標に
 *   近いものを選ぶ。引けない場合は代表点中心の around 半径1.0km へ
 *   フォールバック（ユーザー指示 2026-12-19）
 * - 非自治体: 保存座標からの around 半径1.0km
 *
 * @param {object} entry 履歴エントリ { query, displayName, center, municipality }
 * @param {Array} [municipalities] municipalities.json の自治体配列（未読込なら空）
 * @returns {object|null} 検索用bbox（source付き。自治体はcenterも付与）。
 *   座標が無効ならnull
 */
export function historyEntryToBbox(entry, municipalities = []) {
  if (!validCenter(entry?.center)) return null
  if (entry.municipality) {
    let exact = exactMatchMunicipalities(municipalities, entry.query)
    if (exact.length === 0) exact = exactMatchMunicipalities(municipalities, entry.displayName)
    if (exact.length > 0) {
      // 同名自治体（例: 伊達市×2）は保存座標に最も近いものを選ぶ
      const candidates = exact
        .map(municipalityToCandidate)
        .filter((c) => validCenter(c))
        .sort((a, b) =>
          haversineKm(entry.center.lat, entry.center.lon, a.lat, a.lon) -
          haversineKm(entry.center.lat, entry.center.lon, b.lat, b.lon))
      const candidate = candidates[0]
      if (candidate) {
        return attachMunicipalityCenter({ ...searchAreaFromGeocode(candidate), source: 'municipality' }, candidate)
      }
    }
  }
  // 非自治体・自治体でも引けなかった場合のフォールバック: around 半径1.0km
  const bbox = aroundSearchArea(entry.center, { radiusM: AROUND_INITIAL_RADIUS_M })
  return bbox ? { ...bbox, source: 'geocode' } : null
}