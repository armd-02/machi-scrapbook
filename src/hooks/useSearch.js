import { haversineKm } from '../utils/nearbyCandidates'
import { useCallback, useRef, useEffect } from 'react'
import { useApp } from '../context/AppContext'
import {
  buildSimpleQuery,
  buildPoiQuery,
  buildAdvancedQuery,
  executeOverpassQuery,
  filterByKeyword,
  OverpassError
} from '../utils/overpass'
import { DEFAULT_ENDPOINT } from '../config'
import { buildBarrierFreeQuery } from '../utils/barrierFree'
import {
  parseBarrierFreeResponse,
  isBarrierFreeCriteria,
  filterByBbox
} from '../utils/barrierFreeResults'
import { checkBboxSize, searchAreaGeometry } from '../utils/geo'
import { isValidBbox } from '../utils/searchBbox'
import { getCategoryById } from '../data/categories'
import { sortResultsDefault } from '../utils/resultSort'

/**
 * 検索実行のフック
 * キャンセル・キャッシュ・エラー提案をサポート
 */
export function useSearch() {
  const { state, dispatch } = useApp()
  const abortRef = useRef(null)

  // (#47) 最新のstateを常に読むためのref（クローズドオーバーの旧stateを防ぐ）
  const stateRef = useRef(state)
  useEffect(() => {
    stateRef.current = state
  })

  /**
   * 検索実行
   * @param {object|null} criteria - 「検索する」押下時点の検索条件スナップショット。
   *   buildSearchCriteria() の戻り値（{ ok, bbox, searchSource, searchMode, query, keyword }）。
   *   query が含まれる場合、そのクエリをそのまま実行する（dispatch との競合を排除 #47）。
   *   後方互換: 裸のBBOXオブジェクト（{south,west,north,east}）を渡した場合、
   *   最新のstateからクエリを生成する（#41 方式のlegacy）。
   */
  const search = useCallback(async (criteria = null) => {
    // 前回のリクエストをキャンセル
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
    }

    // BBOXを確定
    // legacy（裸BBOX）の場合、bboxOverride とみなして最新のstate.bboxにフォールバック
    const isLegacyBbox = criteria && typeof criteria === 'object' && !criteria.query && criteria.south !== undefined
    const bbox = isLegacyBbox
      ? (criteria && Object.keys(criteria).length > 0 ? criteria : stateRef.current.bbox)
      : (criteria ? criteria.bbox : null)

    // 縮退・逆順BBOX（Overpassが"bbox order must be [south, west, north, east]"
    // で拒否する形状、例: 非表示地図コンテナからのgetBounds()）を検証する。
    // これは通信エラーではなく検証エラーなので、errorType は 'network' にせず
    // 'validation'（StatusBannerにラベルを付けない）とする。
    // 案内文は「検索する」ボタンの押下を前提にしない（一般向けトップでも通用する）
    if (!bbox || !isValidBbox(bbox)) {
      dispatch({ type: 'SET_STATUS', payload: 'error' })
      dispatch({
        type: 'SET_ERROR',
        payload: '検索範囲が設定されていません。',
        errorType: 'validation',
        errorSuggestion: '地図を移動・拡大して検索したい範囲を表示してください。'
      })
      return
    }

    // 範囲が大きすぎる場合のチェック（同様に検証エラーとして扱う）
    const sizeCheck = checkBboxSize(bbox)
    if (sizeCheck.areaKm2 > 40000) {
      dispatch({ type: 'SET_STATUS', payload: 'error' })
      dispatch({
        type: 'SET_ERROR',
        payload: sizeCheck.message,
        errorType: 'validation',
        errorSuggestion: '地図をズームインして範囲を狭めてください。'
      })
      return
    }

    dispatch({ type: 'SET_STATUS', payload: 'loading' })
    dispatch({ type: 'SET_ERROR', payload: null })

    // 使用したBBOXをstateに反映（共有URL・前回範囲表示用）
    // (#xx) 値が変わらない場合は bboxSource を維持する。地図モードで検索すると
    // source:'search' に落ち、次回検索で確定場所（geocode/municipality）の優先が
    // 失われて地図表示範囲に切り替わるのを防ぐ
    const prevBbox = stateRef.current.bbox
    const bboxUnchanged = !!prevBbox &&
      prevBbox.south === bbox.south && prevBbox.west === bbox.west &&
      prevBbox.north === bbox.north && prevBbox.east === bbox.east
    dispatch({
      type: 'SET_BBOX',
      payload: bboxUnchanged && !bbox.source ? { ...bbox, source: stateRef.current.bboxSource } : bbox
    })

    // キャンセルシグナル
    const controller = new AbortController()
    abortRef.current = controller

    try {
      let query, keyword, queryKind = 'poi'

      if (criteria && criteria.query) {
        // (#47) クリック時点のスナップショットのクエリをそのまま実行
        query = criteria.query
        keyword = criteria.keyword || ''
        // (#62) buildSearchCriteria が決定したクエリ種別（'poi' | 'barrier_free'）
        queryKind = criteria.queryKind === 'barrier_free' ? 'barrier_free' : 'poi'
      } else {
        // legacy: 最新のstateからクエリを生成
        const s = stateRef.current
        if (s.searchSource === 'municipality') {
          const ms = s.municipalitySearch || s.simpleSearch
          // (#62) バリアフリー（カテゴリまたは目的）: 専用のバリアフリークエリ
          if (isBarrierFreeCriteria(ms.category, ms.purpose)) {
            queryKind = 'barrier_free'
            query = buildBarrierFreeQuery(bbox)
            keyword = ''
          } else {
            ;({ query, keyword } = buildPoiQuery(bbox, ms.category, ''))
          }
        } else if (s.searchMode === 'simple') {
          const ss = s.simpleSearch
          // (#62) バリアフリー（カテゴリまたは目的）: 専用のバリアフリークエリ
          if (isBarrierFreeCriteria(ss.category, ss.purpose)) {
            queryKind = 'barrier_free'
            query = buildBarrierFreeQuery(bbox)
            keyword = ss.keyword || ''
          } else {
            ;({ query, keyword } = buildSimpleQuery(bbox, ss.category, ss.keyword))
          }
        } else {
          const { tags, keyword: kw, useAnd } = s.advancedSearch
          if (tags.length === 0 && !kw) {
            dispatch({ type: 'SET_STATUS', payload: 'error' })
            dispatch({
              type: 'SET_ERROR',
              payload: '検索条件を指定してください。',
              errorType: 'invalid_query',
              errorSuggestion: 'OpenStreetMapタグ条件を1つ以上追加するか、キーワードを入力してください。'
            })
            return
          }
          ;({ query, keyword } = buildAdvancedQuery(bbox, tags, kw, useAnd))
        }
      }

      const snapshot = stateRef.current
      const isMunicipality = (criteria?.searchSource ?? snapshot.searchSource) === 'municipality'
      const conditions = criteria?.query ? criteria
        : isMunicipality ? snapshot.municipalitySearch
          : snapshot.searchMode === 'advanced' ? snapshot.advancedSearch : snapshot.simpleSearch
      const resultContext = {
        place: criteria?.compound?.place || criteria?.placeLabel || criteria?.sample?.place ||
          (isMunicipality ? snapshot.selectedMunicipality?.name : null),
        subject: criteria?.compound?.term || conditions?.purpose ||
          getCategoryById(conditions?.category)?.label || conditions?.keyword,
      }

      const { results, meta } = await executeOverpassQuery(query, {
        signal: controller.signal,
        // 第一候補エンドポイントは常に既定値（DEFAULT_ENDPOINT = 'custom'）。
        // 失敗時は executeOverpassQuery 側のフォールバック（FALLBACK_ENDPOINT_ORDER）が働く。
        // 地名検索の名前検索補完（overpassNameSearch）も常に 'custom' 固定で無関係。
        endpoint: DEFAULT_ENDPOINT,
        // (#62) バリアフリー検索: 要素をバリアフリー形式→共通結果形状にパース
        ...(queryKind === 'barrier_free'
          ? {
              parse: parseBarrierFreeResponse,
              // (#63) バリアフリー検索のみ: クライアント側のタイムアウトを延長
              // 既定のOverpass接続先（armd-01）はキャッシュのため検索範囲をグリッド状に
              // 広げて返すため、範囲の大きい自治体（うるま市など）では応答が約12MBになり、
              // 既定の単体30秒/全体90秒では受け取りきれない。
              perAttemptTimeout: 60000,
              timeout: 150000
            }
          : {})
      })

      if (controller.signal.aborted) return

      // (#62) バリアフリー検索: キーワード絞り込みを適用しない
      // （歩道・縁石・音声案内ノードは name が無いことが多く、絞り込むと結果が消える）
      // 既定のOverpass接続先（armd-01）はキャッシュのため検索範囲をグリッド状に
      // 広げて返すため、範囲外の結果が混ざる。表示・集計は検索範囲内だけが正しい
      // ので、クエリ生成に使用した同一のbboxで切り取る。
      // 通常の施設検索も同じ理由で切り取る（当初はバリアフリー検索だけに
      // 適用されており、範囲外の結果がそのまま表示されていた）。
      const filtered = queryKind === 'barrier_free'
        ? filterByBbox(results, bbox)
        : filterByBbox(filterByKeyword(results, keyword), bbox)

      // デフォルト並び: bbox中心から近い順（並び順プルダウンの
      // 「距離の近い順」）。格納時に並べておけばフィルタ後も順序が保たれる。
      // 昇順・降順を明示選択した場合は表示側（applyResultFilters）で名前順に
      // 再並び替えられ、明示選択が優先される
      const target = criteria?.compound
      const withinRange = target?.radius
        ? filtered.filter(item => haversineKm(target.lat, target.lon, item.lat, item.lon) * 1000 <= target.radius)
        : filtered
      dispatch({
        type: 'SET_RESULTS', payload: sortResultsDefault(withinRange, bbox),
        sample: criteria?.sample, compound: target, resultContext,
        searchArea: criteria?.searchArea === undefined ? searchAreaGeometry(bbox) : criteria.searchArea
      })
      dispatch({ type: 'SET_RESULT_KIND', payload: queryKind })
      dispatch({ type: 'SET_FETCH_META', payload: meta })
      dispatch({ type: 'SET_STATUS', payload: 'success' })
    } catch (error) {
      // キャンセルの場合はエラー表示しない
      if (error.name === 'AbortError' || (error instanceof OverpassError && error.type === 'network' && error.message.includes('キャンセル'))) {
        dispatch({ type: 'SET_STATUS', payload: 'idle' })
        return
      }

      dispatch({ type: 'SET_STATUS', payload: 'error' })

      if (error instanceof OverpassError) {
        dispatch({
          type: 'SET_ERROR',
          payload: error.message,
          errorType: error.type,
          errorSuggestion: error.suggestion
        })
      } else {
        dispatch({
          type: 'SET_ERROR',
          payload: error.message || '不明なエラーが発生しました',
          errorType: 'network',
          errorSuggestion: '時間をおいて再試行してください。'
        })
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null
    }
  }, [dispatch])

  const cancel = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
    }
    dispatch({ type: 'SET_STATUS', payload: 'idle' })
  }, [dispatch])

  const reset = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
    }
    dispatch({ type: 'CLEAR_RESULTS' })
  }, [dispatch])

  return { search, cancel, reset }
}
