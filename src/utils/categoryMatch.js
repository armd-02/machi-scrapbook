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
  // 正条件（key=values のいずれか。values 空配列はキーの存在）
  const valueOk = (key, values) =>
    !values || values.length === 0 ? Object.hasOwn(tags, key) : values.includes(tags[key])
  const matches = ({ key, values, and, exclude, require }) => {
    if (!valueOk(key, values ?? [])) return false
    // AND追加条件（categoryToQueryFilter の and と同じ意味）:
    // 同じ要素条件として AND 結合する正条件（parking-split: amenity=parking
    // かつ access=yes 等）。values の空配列は「キーの存在」
    if (Array.isArray(and)) {
      for (const a of and) {
        if (!valueOk(a.key, a.values ?? [])) return false
      }
    }
    // 要求条件（categoryToQueryFilter の require と同じ意味）:
    // 指定キーが存在することを要求する（entrance-gate-category の
    // 入口・門は name 必須）。absent: true のときは逆転して
    // 「キーが存在しないこと」を要求する（parking-split: 月極・専用は name 無し）
    if (require && require.key) {
      if (require.absent) {
        if (Object.hasOwn(tags, require.key)) return false
      } else if (!Object.hasOwn(tags, require.key)) {
        return false
      }
    }
    // 除外条件（categoryToQueryFilter の exclude と同じ意味）:
    // 除外値のキーが実際に付いていて、その値が除外リストにある場合は不整合。
    // キーが未設定の要素は残す（shelter_type 無しは避難場所として残す）。
    // { key, values } の配列も可（parking-split: 月極・専用は fee と access を
    // 両方除外。Overpass の否定正規表現と同じく未設定キーは残す）
    if (exclude) {
      const excludes = Array.isArray(exclude) ? exclude : [exclude]
      for (const ex of excludes) {
        if (Array.isArray(ex.values) && Object.hasOwn(tags, ex.key)) {
          if (ex.values.includes(tags[ex.key])) return false
        }
      }
    }
    return true
  }
  return cat.logic === 'and' ? cat.tags.every(matches) : cat.tags.some(matches)
}
