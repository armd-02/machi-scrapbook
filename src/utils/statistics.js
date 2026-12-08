/**
 * 検索結果の集計・分類・属性欠損分析
 */
import { safeWebsite, formatAddress } from './facilityLabels'

/**
 * (B1) 結果画面で表示する主要属性の定義
 * 一覧・カードで実際に表示される値（facilityLabels の同一ロジック）と揃えている。
 */
export const DISPLAY_ATTRIBUTES = [
  { key: 'phone', label: '電話', icon: '📞',
    has: (tags) => !!(tags?.phone || tags?.['contact:phone']) },
  { key: 'opening_hours', label: '営業時間', icon: '🕒',
    has: (tags) => !!tags?.opening_hours },
  { key: 'website', label: 'Webサイト', icon: '🌐',
    has: (tags) => !!safeWebsite(tags) },
  { key: 'address', label: '住所', icon: '📍',
    has: (tags) => !!formatAddress(tags) }
]

/**
 * (B1) 属性の充足率を計算（#9 の属性欠損分析の同一方式）
 * @param {Array} results 対象とする結果（表示中の結果を渡すと絞り込み後に追従する）
 * @param {Array} attributes 判定定義（既定: DISPLAY_ATTRIBUTES）
 * @returns {Object} { [key]: { present, total } }
 */
/**
 * (B2) 属性キー → 日本語ラベル の対応表
 */
export const ATTRIBUTE_LABELS = Object.fromEntries(
  DISPLAY_ATTRIBUTES.map((a) => [a.key, a.label])
)

/**
 * (B2) 1つの結果が欠けている属性のキー配列を返す
 * @param {object} result - Overpass result
 * @returns {string[]} 例: ['opening_hours', 'website']
 */
export function missingAttributesOf(result) {
  const tags = result?.tags
  return DISPLAY_ATTRIBUTES.filter((a) => !a.has(tags)).map((a) => a.key)
}

export function computeAttributeCompleteness(results, attributes = DISPLAY_ATTRIBUTES) {
  const list = results || []
  const total = list.length
  const out = {}
  for (const attr of attributes) {
    let present = 0
    for (const r of list) {
      if (attr.has(r?.tags)) present++
    }
    out[attr.key] = { present, total }
  }
  return out
}

