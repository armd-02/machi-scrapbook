/**
 * 検索結果のデフォルト並び（並び順プルダウンの「距離の近い順」＝
 * sortDir 'none' のときの表示順）
 *
 * 検索に使った bbox の中心から近い順に並べる。名前の有無は考慮しない
 * （2026-12-03 のユーザー決定で、以前の「名前あり優先＋近い順」を廃止し、
 * プルダウンの表示名「距離の近い順」と中身を一致させた）。
 * 座標を持たない結果は最後に置く。
 *
 * 適用タイミングは検索結果を格納する時点（useSearch.js で bbox 切り取り後・
 * SET_RESULTS の前）。フィルタ側（applyResultFilters）は元の順序を保持するので、
 * 格納時に並べておけば絞り込み後も順序が保たれる。並び順プルダウンで名前の
 * 昇順・降順を明示的に選んだ場合は、フィルタ側で名前順に再並び替えられ、
 * 明示選択が優先される。
 *
 * バリアフリー検索の結果も同じ経路（useSearch.js）を通るため同じ並びになる。
 * まちメモ帳の一覧は検索結果とは別の並びなので影響を受けない。
 */
import { haversineKm } from './nearbyCandidates'

/**
 * 検索結果をデフォルト並び（bbox 中心から近い順）に並べ直す。
 * 新しい配列を返す（元は変更しない）。
 *
 * - 全結果を bbox 中心からの距離（haversineKm）の近い順に並べる。
 *   距離が同じ（または座標なし同士）場合は元の順を維持する（安定ソート）
 * - 座標を持たない結果（lat/lon が数値でない）は距離が無効なので最後に置く
 * - bbox が無い・不正な場合は並びを変えず元の順を返す
 *
 * @param {Array} results - 検索結果（parseOverpassResponse / parseBarrierFreeResponse の形状）
 * @param {{ south: number, west: number, north: number, east: number }|null} bbox 検索に使った範囲
 * @returns {Array} 並び替えた結果（新しい配列）
 */
export function sortResultsDefault(results, bbox) {
  if (!Array.isArray(results) || results.length < 2) return results || []
  const hasCenter =
    bbox &&
    typeof bbox.south === 'number' &&
    typeof bbox.north === 'number' &&
    typeof bbox.west === 'number' &&
    typeof bbox.east === 'number'
  // 中心が求まらない（bbox 無し・不正）場合は並びを変えず元の順を返す
  if (!hasCenter) return results
  const center = {
    lat: (bbox.south + bbox.north) / 2,
    lon: (bbox.west + bbox.east) / 2
  }
  const dist = (r) =>
    typeof r.lat === 'number' && typeof r.lon === 'number'
      ? haversineKm(center.lat, center.lon, r.lat, r.lon)
      : Infinity
  return [...results].sort((a, b) => dist(a) - dist(b))
}
