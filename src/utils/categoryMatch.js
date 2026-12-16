import { getCategoryById } from '../data/categories'

/**
 * (#59) カテゴリ一致のクライアント側判定（モバイル一覧の絞り込み用）
 *
 * Overpass クエリ（categoryToQueryFilter）と同一のセマンティクスを使う:
 *  - logic 'or' : どのタグでも key=value が1つ以上一致すれば true
 *  - logic 'and': 全てのタグが key=value で一致してはじめて true
 */
export function categoryMatchesElement(categoryId, element) {
  if (!categoryId) return false
  const cat = getCategoryById(categoryId)
  if (!cat || !Array.isArray(cat.tags)) return false
  // (#62) バリアフリーカテゴリはOSMタグ条件を持たない（要素種別で検索）。
  // バリアフリー検索の結果として正規化された要素（bf フィールドを持つ）に一致させる。
  if (categoryId === 'barrier_free') {
    return !!(element && element.bf)
  }
  const tags = (element && element.tags) || {}
  const matches = ({ key, values, exclude, require }) => {
    const ok = values.length === 0 ? Object.hasOwn(tags, key) : values.includes(tags[key])
    if (!ok) return false
    // 要求条件（categoryToQueryFilter の require と同じ意味）:
    // 指定キーが存在することを要求する（entrance-gate-category の
    // 入口・門は name 必須）。既存カテゴリは require を持たないため影響なし。
    if (require && require.key && !Object.hasOwn(tags, require.key)) return false
    // 除外条件（categoryToQueryFilter の exclude と同じ意味）:
    // 除外値のキーが実際に付いていて、その値が除外リストにある場合は不整合。
    // キーが未設定の要素は残す（shelter_type 無しは避難場所として残す）。
    if (exclude && Array.isArray(exclude.values) && Object.hasOwn(tags, exclude.key)) {
      return !exclude.values.includes(tags[exclude.key])
    }
    return true
  }
  return cat.logic === 'and' ? cat.tags.every(matches) : cat.tags.some(matches)
}
