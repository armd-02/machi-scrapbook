import { CATEGORIES, getCategoryById } from '../data/categories'

const PRIMARY_TAG_OVERRIDES = new Map([
  ['food_drink', { key: 'amenity', value: 'restaurant' }],
  ['craft', { key: 'craft', value: 'yes' }],
  ['retail', { key: 'shop', value: 'yes' }],
  ['transport', { key: 'railway', value: 'station' }],
  ['convenience', { key: 'shop', value: 'convenience' }],
  ['company_office', { key: 'office', value: 'company' }],
  // school は施設を表す代表キーの対象外なので、定義内の amenity を使う。
  ['primary_school', { key: 'amenity', value: 'primary_school' }]
])

/**
 * 代表タグを持たない種別（primaryTagForCategory は null を返す）。
 * - barrier_free: 検索専用の概念
 * - entrance_gate（entrance-gate-category）: 検索結果の名前のある入口・門の
 *   分類の受け皿。代表になる barrier=gate は施設キーではなく、
 *   地域施設の登録（LocalFacilityAddPanel）の対象外という前提。
 */
const NO_PRIMARY_TAG_CATEGORIES = new Set(['barrier_free', 'entrance_gate'])

/** 種別詳細から、施設を表す OSM タグを1組返す。対象外・未知の種別は null。 */
export function primaryTagForCategory(categoryId) {
  const category = getCategoryById(categoryId)
  if (!category || NO_PRIMARY_TAG_CATEGORIES.has(categoryId) || category.logic === 'and') return null

  const override = PRIMARY_TAG_OVERRIDES.get(categoryId)
  if (override) return { ...override }

  const tag = category.tags[0]
  if (!tag?.key || !tag.values?.[0]) return null
  return { key: tag.key, value: tag.values[0] }
}

/**
 * 施設の tags から、代表タグ（`primaryTagForCategory` の結果）と一致する種別詳細の
 * ID を返す。一致するものが無ければ null。
 *
 * 編集フォームで現在の種別を初期選択するために使う。複数の種別が同じ代表タグを
 * 持つ場合は CATEGORIES の順序で最初に一致したものを返す。
 * @param {object|null} tags
 * @returns {string|null}
 */
export function categoryIdForPrimaryTag(tags) {
  if (tags == null || typeof tags !== 'object' || Array.isArray(tags)) return null
  for (const category of CATEGORIES) {
    const tag = primaryTagForCategory(category.id)
    if (tag && tags[tag.key] === tag.value) return category.id
  }
  return null
}
