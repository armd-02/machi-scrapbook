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
import { checkBboxSize, searchAreaGeometry, squareBboxAround, dataRadiusM, AROUND_EXPAND_MAX_RESULTS } from '../utils/geo'
import { isValidBbox } from '../utils/searchBbox'
import { getCategoryById } from '../data/categories'
import { sortResultsDefault } from '../utils/resultSort'
import { loadMunicipalityBoundary, filterByMunicipality, municipalityBoundaryGeometry, municipalityBoundaryBboxes } from '../utils/municipalityBoundary'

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
    if (sizeCheck.areaKm2 > 40000 && !bbox.municipalityCode) {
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

      let boundary = null
      let boundaryUnavailable = false
      if (Object.hasOwn(bbox, 'municipalityCode')) {
        try {
          boundary = await loadMunicipalityBoundary(bbox.municipalityCode, controller.signal)
        } catch (error) {
          if (controller.signal.aborted || error.name === 'AbortError') throw error
          boundaryUnavailable = true
        }
      }
      if (sizeCheck.areaKm2 > 40000 && (!boundary || typeof criteria?.rebuildQuery !== 'function')) {
        throw new Error('自治体の境界を取得できないため、広い範囲を分けて検索できません。')
      }
      const areas = sizeCheck.areaKm2 > 40000 ? municipalityBoundaryBboxes(boundary) : [bbox]
      if (areas.length > 100 || areas.some(area => !isValidBbox(area) || checkBboxSize(area).areaKm2 > 40000)) {
        throw new Error('自治体の一部が広すぎるため検索できません。地図で範囲を指定してください。')
      }
      const queryOptions = {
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
      }
      const combined = new Map()
      const metadata = []
      for (const area of areas) {
        const response = await executeOverpassQuery(areas.length > 1 || area !== bbox ? criteria.rebuildQuery(area) : query, queryOptions)
        metadata.push(response.meta)
        for (const item of filterByBbox(response.results, area)) combined.set(`${item.type}/${item.id}`, item)
      }
      const results = [...combined.values()]
      const meta = { ...metadata[0], elementCount: results.length, cached: metadata.every(m => m.cached), fallback: metadata.some(m => m.fallback), attempts: metadata.flatMap(m => m.attempts || []) }

      if (controller.signal.aborted) return

      // (#62) バリアフリー検索: キーワード絞り込みを適用しない
      // （歩道・縁石・音声案内ノードは name が無いことが多く、絞り込むと結果が消える）
      // 既定のOverpass接続先（armd-01）はキャッシュのため検索範囲をグリッド状に
      // 広げて返すため、範囲外の結果が混ざる。表示・集計は検索範囲内だけが正しい
      // ので、クエリ生成に使用した同一のbboxで切り取る。
      // 通常の施設検索も同じ理由で切り取る（当初はバリアフリー検索だけに
      // 適用されており、範囲外の結果がそのまま表示されていた）。
      // (around 検索) bbox.around があるときは半径でクリップする（bbox の
      // 正方形より範囲が狭く、グリッド展開の余分な要素も除く）
      const aroundClip = bbox.around && Number.isFinite(bbox.around.radiusM) ? bbox.around : null
      const filtered = queryKind === 'barrier_free'
        ? filterByBbox(results, bbox, aroundClip)
        : filterByBbox(filterByKeyword(results, keyword), bbox, aroundClip)

      // (around 検索) 2段階検索: 結果が上限（AROUND_EXPAND_MAX_RESULTS）以下なら
      // 半径を最大（maxRadiusM）に広げて再検索し、その結果を最終結果とする。
      // 上限を超えたら最初の半径（1.0km）の結果をそのまま使う。追加検索中も
      // 検索中表示（loading）を維持し、失敗したら最初の結果を保持する
      let finalResults = boundary ? filterByMunicipality(filtered, boundary) : filtered
      let finalBbox = bbox
      let finalMeta = meta
      if (aroundClip && aroundClip.maxRadiusM && aroundClip.radiusM < aroundClip.maxRadiusM &&
          filtered.length <= AROUND_EXPAND_MAX_RESULTS && typeof criteria?.rebuildQuery === 'function') {
        const radius2 = aroundClip.maxRadiusM
        const area2 = {
          ...bbox,
          ...squareBboxAround({ lat: aroundClip.lat, lon: aroundClip.lon }, (2 * radius2) / 1000),
          around: { ...aroundClip, radiusM: radius2 }
        }
        try {
          const { results: results2, meta: meta2 } = await executeOverpassQuery(
            criteria.rebuildQuery(area2),
            {
              signal: controller.signal,
              endpoint: DEFAULT_ENDPOINT,
              ...(queryKind === 'barrier_free'
                ? {
                    parse: parseBarrierFreeResponse,
                    perAttemptTimeout: 60000,
                    timeout: 150000
                  }
                : {})
            }
          )
          if (controller.signal.aborted) return
          finalResults = queryKind === 'barrier_free'
            ? filterByBbox(results2, area2, area2.around)
            : filterByBbox(filterByKeyword(results2, keyword), area2, area2.around)
          finalBbox = area2
          finalMeta = meta2
        } catch {
          // 追加検索の失敗: 最初の（1.0km）検索結果を保持する
        }
      }
      // 2kmでも10件以下なら、地方の施設を探せるよう5kmまで広げる。
      if (finalBbox.around?.radiusM === 2000 && finalResults.length <= 10 &&
          typeof criteria?.rebuildQuery === 'function' && !controller.signal.aborted) {
        const area5 = {
          ...finalBbox,
          ...squareBboxAround({ lat: aroundClip.lat, lon: aroundClip.lon }, 10),
          around: { ...aroundClip, radiusM: 5000 }
        }
        try {
          const response = await executeOverpassQuery(criteria.rebuildQuery(area5), queryOptions)
          if (controller.signal.aborted) return
          finalResults = queryKind === 'barrier_free'
            ? filterByBbox(response.results, area5, area5.around)
            : filterByBbox(filterByKeyword(response.results, keyword), area5, area5.around)
          finalBbox = area5
          finalMeta = response.meta
        } catch {
          // 5kmの取得に失敗した場合は、成功済みの2kmの結果を保持する。
        }
      }
      if (controller.signal.aborted) return

      // デフォルト並び: bbox中心から近い順（並び順プルダウンの
      // 「距離の近い順」）。格納時に並べておけばフィルタ後も順序が保たれる。
      // 昇順・降順を明示選択した場合は表示側（applyResultFilters）で名前順に
      // 再並び替えられ、明示選択が優先される
      const target = criteria?.compound
      const withinRange = target?.radius
        ? finalResults.filter(item => haversineKm(target.lat, target.lon, item.lat, item.lon) * 1000 <= target.radius)
        : finalResults
      // (around 検索) 検索エリアは半径の円として描画する（searchAreaGeometry の
      // around 引数）。広げた場合はその範囲が地図に見える
      // (#xx 2026-12-20) 円はデータ取得半径に合わせる: 描画半径は中心から
      // 表示中結果点までの最大距離。表示上限で切れてデータが中心付近にしか
      // 無いときは円も小さくなる。データが検索範囲全体に及ぶ場合は元の半径
      // （従来どおり）。クエリ（検索範囲そのもの）は変えない。描画だけ変更。
      const areaGeom = finalBbox.around && Number.isFinite(finalBbox.around.radiusM)
        ? {
            lat: finalBbox.around.lat,
            lon: finalBbox.around.lon,
            radius: dataRadiusM(
              { lat: finalBbox.around.lat, lon: finalBbox.around.lon },
              withinRange,
              finalBbox.around.radiusM
            )
          }
        : undefined
      dispatch({
        type: 'SET_RESULTS', payload: sortResultsDefault(withinRange, finalBbox),
        sample: criteria?.sample, compound: target, resultContext,
        searchCriteria: finalBbox.around && criteria?.rebuildQuery ? { ...criteria, bbox: finalBbox } : null,
        searchArea: boundary ? municipalityBoundaryGeometry(boundary) : areaGeom || criteria?.searchArea === undefined
          ? searchAreaGeometry(finalBbox, areaGeom)
          : criteria.searchArea
      })
      dispatch({ type: 'SET_RESULT_KIND', payload: queryKind })
      dispatch({ type: 'SET_FETCH_META', payload: { ...finalMeta, ...(finalBbox.around ? { searchRadiusM: finalBbox.around.radiusM } : {}), ...(boundaryUnavailable ? { boundaryUnavailable: true } : {}) } })
      // (around 検索) 半径を広げたときは確定範囲も更新する（地図の
      // 範囲表示・オーバーレイが広がった範囲を示すように）
      if (finalBbox !== bbox) {
        dispatch({
          type: 'SET_BBOX',
          payload: { ...finalBbox, source: bbox.source ?? stateRef.current.bboxSource ?? 'search' }
        })
      }
      dispatch({ type: 'SET_STATUS', payload: 'success' })
    } catch (error) {
      // キャンセルの場合はエラー表示しない
      // (research-area-reload) ここで SET_STATUS('idle') をディスパッチしない。
      // キャンセルが発生する経路はほぼ唯一「新しい検索が始まった」という状況（search冒頭で
      // abortRef を交代させて前の検索を abort する）で、その時点の新しい検索は
      // loading を所有している。idle を流すと新しい検索の loading を一瞬上書きし、
      // 結果マップパネルのアンマウントやタブの検索画面への差し戻し
      // （画面が再読み込みされたように見える）の原因になる。status の所有権は
      // 交代後の新しい検索側にあり、cancel()/reset() 側が自身の status 遷移を担う
      // （cancel は自身で idle をディスパッチする）。
      if (error.name === 'AbortError' || (error instanceof OverpassError && error.type === 'network' && error.message.includes('キャンセル'))) {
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
