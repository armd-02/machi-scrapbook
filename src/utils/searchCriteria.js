/**
 * 検索条件のスナップショット生成（#47）
 *
 * 「検索する」押下時点で使用する条件を、純粋関数として一箇所で生成する。
 * dispatch の直後に旧 state を読む競合を防ぐため、ボタン側は常に
 * クリック時点の state でこの関数を呼び、その結果（criteria）を
 * useSearch.search() に明示的に渡す。
 *
 * 戻り値:
 *  成功: { ok: true, bbox, searchSource, searchMode, category?, keyword?, query }
 *  失敗: { ok: false, reason, message, suggestion }
 *    reason: 'no_bbox' | 'too_large' | 'municipality_not_selected' | 'no_conditions'
 */
import { buildSimpleQuery, buildPoiQuery, buildAdvancedQuery } from './overpass'
import { checkBboxSize } from './geo'
import { resolveSearchBbox, isValidBbox } from './searchBbox'
import { buildBarrierFreeQuery } from './barrierFree'
import { isBarrierFreeCriteria } from './barrierFreeResults'

// Overpass API の実用上の上限（useSearch と同じ基準）
const MAX_AREA_KM2 = 40000

function fail(reason, message, suggestion) {
  return { ok: false, reason, message, suggestion }
}

/**
 * 検索条件のスナップショットを生成
 * @param {object} state - AppContext の検索関連 state（その時点の値）
 * @param {object} [options]
 * @param {object|null} [options.mapBounds] - MapLibre LngLatBounds（地図表示範囲。Leaflet形式も後方互換で対応）
 * @param {object|null} [options.bboxOverride] - 地図モードで使用するBBOXを上書き
 * @param {boolean} [options.wheelchairOnly] 車いす対応（wheelchair=yes）の登録がある施設に絞る
 * @returns {object} criteria（上記の戻り値形式）
 */
export function buildSearchCriteria(state, { mapBounds = null, bboxOverride = null, wheelchairOnly = false } = {}) {
  const source = state.searchSource === 'municipality' ? 'municipality' : 'map'

  // ===== 自治体モード (#44/#47) =====
  if (source === 'municipality') {
    const mun = state.selectedMunicipality
    if (!mun || !mun.bbox) {
      return fail(
        'municipality_not_selected',
        '自治体が未選択です。',
        '都道府県と市区町村を選択してください。'
      )
    }

    const bbox = mun.bbox
    // 縮退・逆順BBOX（Overpassが"bbox order"エラーで拒否する形状）を防ぐ
    if (!isValidBbox(bbox)) {
      return fail(
        'no_bbox',
        '検索範囲が設定されていません。',
        '地図を移動・拡大して検索したい範囲を表示し、「検索する」を押してください。'
      )
    }
    const sizeCheck = checkBboxSize(bbox)
    if (sizeCheck.areaKm2 > MAX_AREA_KM2 && !bbox.municipalityCode) {
      return fail('too_large', sizeCheck.message, 'より小さい市区町村を選択してください。')
    }

    const ms = state.municipalitySearch || { category: '', cuisine: '', purpose: '' }
    // (#62) バリアフリー（カテゴリまたは目的）: 専用のバリアフリークエリ
    if (isBarrierFreeCriteria(ms.category, ms.purpose)) {
      return {
        ok: true,
        bbox,
        searchSource: 'municipality',
        searchMode: 'simple',
        category: ms.category,
        purpose: ms.purpose || '',
        keyword: '',
        cuisine: ms.cuisine || '',
        queryKind: 'barrier_free',
        query: buildBarrierFreeQuery(bbox),
        rebuildQuery: (area) => buildBarrierFreeQuery(area)
      }
    }
    const { query, keyword } = buildPoiQuery(bbox, ms.category, '', ms.cuisine, ms.purpose, wheelchairOnly)
    return {
      ok: true,
      bbox,
      searchSource: 'municipality',
      searchMode: 'simple',
      category: ms.category,
      purpose: ms.purpose || '',
      keyword,
      cuisine: ms.cuisine,
      queryKind: 'poi',
      query,
      rebuildQuery: (area) => buildPoiQuery(area, ms.category, '', ms.cuisine, ms.purpose, wheelchairOnly).query
    }
  }

  // ===== 地図モード (#41/#47) =====
  // bboxOverride も検証する（無効なら mapBounds / state.bbox へフォールバック）
  // (#xx) 確定場所由来（source: geocode/municipality）の state.bbox は、
  // 地図表示範囲より優先される（resolveSearchBbox 内の source 判定）
  const bbox =
    (bboxOverride && isValidBbox(bboxOverride) ? bboxOverride : null) ||
    resolveSearchBbox(state.bbox, state.bboxSource, mapBounds)
  if (!bbox) {
    return fail(
      'no_bbox',
      '検索範囲が設定されていません。',
      '地図を移動・拡大して検索したい範囲を表示してください。'
    )
  }

  const sizeCheck = checkBboxSize(bbox)
  if (sizeCheck.areaKm2 > MAX_AREA_KM2 && !bbox.municipalityCode) {
    return fail('too_large', sizeCheck.message, '地図をズームインして範囲を狭めてください。')
  }

  if (state.searchMode === 'advanced') {
    const adv = state.advancedSearch || { tags: [], keyword: '', useAnd: true }
    const tags = adv.tags || []
    const keyword = adv.keyword || ''
    const useAnd = adv.useAnd !== false
    if (tags.length === 0 && !keyword) {
      return fail(
        'no_conditions',
        '検索条件を指定してください。',
        'OpenStreetMapタグ条件を1つ以上追加するか、キーワードを入力してください。'
      )
    }
    const { query } = buildAdvancedQuery(bbox, tags, keyword, useAnd)
    return {
      ok: true,
      bbox,
      searchSource: 'map',
      searchMode: 'advanced',
      tags,
      keyword,
      useAnd,
      queryKind: 'poi',
      query,
      // (around 検索) 2段階検索用: 指定範囲でクエリを再生成する
      rebuildQuery: (area) => buildAdvancedQuery(area, tags, keyword, useAnd).query,
    }
  }

  // かんたん検索
  const ss = state.simpleSearch || { category: '', keyword: '', cuisine: '', purpose: '' }
  // (#62) バリアフリー（カテゴリまたは目的）: 専用のバリアフリークエリ
  if (isBarrierFreeCriteria(ss.category, ss.purpose)) {
    return {
      ok: true,
      bbox,
      searchSource: 'map',
      searchMode: 'simple',
      category: ss.category,
      purpose: ss.purpose || '',
      keyword: ss.keyword || '',
      cuisine: ss.cuisine || '',
      queryKind: 'barrier_free',
      query: buildBarrierFreeQuery(bbox),
      // (around 検索) 2段階検索用: 指定範囲でクエリを再生成する
      rebuildQuery: (area) => buildBarrierFreeQuery(area),
    }
  }
  const { query, keyword } = buildSimpleQuery(bbox, ss.category, ss.keyword, ss.cuisine, ss.purpose, wheelchairOnly)
  return {
    ok: true,
    bbox,
    searchSource: 'map',
    searchMode: 'simple',
    category: ss.category,
    purpose: ss.purpose || '',
    keyword,
    cuisine: ss.cuisine,
    queryKind: 'poi',
    query,
    // (around 検索) 2段階検索用: 指定範囲でクエリを再生成する
    rebuildQuery: (area) => buildSimpleQuery(area, ss.category, ss.keyword, ss.cuisine, ss.purpose, wheelchairOnly).query,
  }
}
