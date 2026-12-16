/**
 * (まちメモ帳絞り込み) メモ帳アイテムの絞り込み。
 *
 * 絞り込みロジックは検索一覧と完全に統一する（#共通フィルタバー）。
 * 共通の判定関数（matchesKeyword / matchesWifi / matchesWheelchair /
 * matchesRating）と適用処理（applyResultFilters / hasActiveFilters）は
 * utils/resultFilters.js に集約されており、このモジュールでは
 * メモ帳側の既定値を補う。
 *
 * メモ帳のフィルタ状態は画面ローカル（useState）に置かれ、
 * アプリ全体の resultFilters（App reducer）とは混ぜない。
 *
 *   - nameFilter:    キーワード（name + name:ja + メモ本文の部分一致）
 *   - catFilter:     施設タイプラベル（facilityTypeLabel）。カードに現れる種別名で一致
 *   - cuisine:       共通の料理ジャンル条件
 *   - genres:        複数の OSM タグキーを横断するジャンル選択
 *   - wifi:          WiFi（all | yes | no。未登録はどちらにも含めない）
 *   - wiki:          Wikipedia記事の有無（all | yes。yes = tags.wikipedia が解釈できる。
 *     wikidata タグのみのものは対象外）
 *   - power:         電源（all | yes。「あり」= 3状態判定の 'yes' のみ）
 *   - wheelchair:    車椅子対応（しきい値型の単一選択）。'all' | 'gte_partial' | 'gte_yes'。
 *     'gte_partial' = 一部対応以上、'gte_yes' = 対応可のみ。未登録は絞り込み時に除外。
 *   - rating:        ★評価（all | gte1〜gte4 | eq5。0 = 未評価）
 *   - sortDir:       施設名で並び替え（none | asc | desc）。'none'（既定）は
 *     登録順のまま（applyResultFilters が施設名順にソートしない）
 *
 * 各条件は AND 結合（sortDir は並び順なので判定には関わらず、絞り込み結果をソートする）。
 */
import {
  applyResultFilters,
  hasActiveFilters,
  matchesKeyword,
  matchesWifi,
  matchesWiki,
  matchesWheelchair,
  matchesRating
} from './resultFilters'

// 共通ロジックの再エクスポート（既存の import 先を維持するためのブリッジ）
export { matchesKeyword, matchesWifi, matchesWiki, matchesWheelchair, matchesRating }

/** メモ帳フィルタの既定値（全キー明示） */
export const DEFAULT_MEMO_FILTERS = {
  nameFilter: '',
  catFilter: null, // null = 未設定（絞り込みなし）。[] は明示的な空選択（0件）
  cuisine: '',
  genres: null,
  wifi: 'all',
  wiki: 'all',
  power: 'all',
  wheelchair: 'all',
  rating: 'all',
  sortDir: 'none'
}

/**
 * メモ帳の絞り込みを適用した配列を返す（新しい配列を返す。元は変更しない）。
 * 共通の applyResultFilters に既定値をマージして委譲する（ロジックは重複しない）。
 * @param {Array} items - メモ帳アイテム配列
 * @param {object} filters - メモ帳フィルタ状態（部分指定可。欠落は既定値）
 * @returns {Array}
 */
export function applyMemochoFilters(items, filters) {
  const f = { ...DEFAULT_MEMO_FILTERS, ...(filters || {}) }
  return applyResultFilters(items || [], f)
}

/** いずれかの絞り込み条件が有効かどうか（共通の hasActiveFilters に委譲） */
export function isMemoFilterActive(filters) {
  return hasActiveFilters({ ...DEFAULT_MEMO_FILTERS, ...(filters || {}) })
}
