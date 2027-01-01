/**
 * (#44) Appの状態reducer
 *
 * App.jsx の useReducer から抽出し、単体テスト可能にする。
 *
 * 追加仕様（#44: データ取得後の目的選択で絞り込み）:
 *   検索結果がロード済み（results.length > 0）のとき、**アクティブな検索フォーム**
 *   （searchSource が map → simpleSearch / municipality → municipalitySearch）の
 *   purpose を resultFilters.purposeFilter にミラーする。
 *   これにより、取得後に検索フォームで目的を選択すると、
 *   再検索せずにクライアント側で表示結果が絞り込まれる。
 *
 *   - カテゴリ > 目的 の優先度を保つ: category が設定されていれば
 *     purposeFilter は空にする（クエリ生成の優先度と一致させる）。
 *   - catFilter は検索フォームのカテゴリIDをミラーしない。表示フィルタとして
 *     カードに現れる施設タイプラベル（日本語）を直接保持する。
 *   - ミラーは SET_SIMPLE_SEARCH / SET_MUNICIPALITY_SEARCH（アクティブモードのみ）、
 *     SET_RESULTS、SET_SEARCH_SOURCE、SET_SEARCH_MODE で再導出する。
 */
import { SCREENS } from '../utils/urlState'
import { normalizeCategoryFilter, initialCategoryFilterForPurpose, isStaleCategoryFilter } from '../utils/resultFilters'

export function createInitialState() {
  return {
    // (#80) 表示中の画面（トップ / 一覧 / メモ帳 / その他）。
    // URLの view パラメータと同期され、ブックマーク・戻る／進むに対応する。
    // シェルは state.screen とローカルなタブ／ビュー状態を双方向で同期する。
    screen: 'top',
    searchMode: 'simple',
    simpleSearch: { category: '', keyword: '', cuisine: '', purpose: '' },
    advancedSearch: { tags: [], keyword: '', useAnd: true },
    bbox: null,
    // (Task 2) bboxの来源: 'url'（URL復元）| 'search'（検索実行）| null
    // MapViewは 'url' の場合のみカメラfitを行う（検索後はカメラを動かさない）
    bboxSource: null,
    status: 'idle',
    results: [],
    resultSample: null, resultCompound: null, resultContext: null, resultSearchArea: null, resultSearchCriteria: null,
    // (#62) 直近検索の結果種別: 'poi'（施設系）| 'barrier_free' | null（未取得）
    // バリアフリー検索の結果一覧は専用レイアウトで表示する（ResultsPanel / MobileListTab）
    resultKind: null,
    error: null,
    errorType: null,
    errorSuggestion: null,
    // (#xx) 検証エラー（場所未設定・種別未選択）だけを表示先を「検索ボタンの直下」にする目印。
    // 'location' / 'category' の場合のみ StatusBanner に出さず MobileSearchTab が表示する。
    errorKind: null,
    fetchMeta: null,
    // (#xx) 初期値は 'map'（地図表示範囲ベースの検索が既定）。
    // 自治体検索はトップ画面の「都道府県から探す」セクションで実行される。
    searchSource: 'map',
    selectedMunicipality: null,
    municipalitySearch: { category: '', cuisine: '', purpose: '' },
    resultFilters: { nameFilter: '', typeFilter: 'all', catFilter: null, purposeFilter: '', sortDir: 'none', cuisine: '', genres: null, wifi: 'all', wiki: 'all', power: 'all', wheelchair: 'all', kerbHeight: 'any', bfOnly: false, tactile: 'all' },

    // まちメモ帳タブのサブビュー: 'list'（通常の一覧）| 'trash'（ごみ箱）。
    // ヘッダーメニューの「ごみ箱」で 'trash' に設定すると、シェルがメモ帳タブに
    // 自動切替し、MemochoSection がごみ箱ビューを表示する
    memochoView: 'list',
    memochoRegistration: null
  }
}

/**
 * アクティブな検索フォーム（mode依存）を返す
 */
export function activeSearchOf(state) {
  return state.searchSource === 'municipality'
    ? state.municipalitySearch
    : state.simpleSearch
}

/**
 * 結果ロード済みのとき、アクティブ検索フォームの category/purpose を
 * resultFilters にミラーする（クライアント側絞り込み用）。
 * 結果が空の場合は何もしない（no-op）。
 */
export function syncCategoryFilters(state) {
  if (!Array.isArray(state.results) || state.results.length === 0) return state
  const act = activeSearchOf(state) || {}
  const cat = act.category || ''
  return {
    ...state,
    resultFilters: {
      ...state.resultFilters,
      // catFilter は表示フィルタ（施設タイプラベル）であり、フォームのカテゴリIDを
      // ミラーしない。目的スコープのみミラーする。
      // カテゴリが選ばれている間は目的スコープのミラーは使わない（カテゴリ優先）
      purposeFilter: cat ? '' : (act.purpose || '')
    }
  }
}

export function appReducer(state, action) {
  switch (action.type) {
    case 'SET_SEARCH_MODE': {
      const next = { ...state, searchMode: action.payload }
      if (!Array.isArray(state.results) || state.results.length === 0) return next
      if (action.payload === 'advanced') {
        // 高度モードはカテゴリ選択UIがないため、カテゴリ系フィルタを解除
        return {
          ...next,
          resultFilters: { ...next.resultFilters, catFilter: null, purposeFilter: '' }
        }
      }
      return syncCategoryFilters(next)
    }
    case 'SET_SIMPLE_SEARCH': {
      const next = { ...state, simpleSearch: { ...state.simpleSearch, ...action.payload } }
      // アクティブモードが map のときのみミラーする（municipalityモードでは非アクティブ）
      return state.searchSource === 'map' ? syncCategoryFilters(next) : next
    }
    case 'SET_ADVANCED_SEARCH':
      return { ...state, advancedSearch: { ...state.advancedSearch, ...action.payload } }
    case 'SET_BBOX': {
      // payloadが {south,west,north,east,source:'url'} の場合、sourceを
      // bbox本体から切り離して bboxSource として保持する。
      // 素のBBOX（検索）の場合は bboxSource='search'。
      const payload = action.payload
      if (!payload || typeof payload !== 'object') {
        return { ...state, bbox: null, bboxSource: null }
      }
      const { source, ...bboxFields } = payload
      return {
        ...state,
        bbox: bboxFields.south !== undefined ? bboxFields : null,
        bboxSource: source || 'search'
      }
    }
    case 'SET_STATUS':
      return { ...state, status: action.payload }
    case 'SET_SCREEN': {
      // (#80) 表示中の画面を設定。無効な値は無視する。
      const s = action.payload
      return SCREENS.includes(s) ? { ...state, screen: s } : state
    }
    case 'SET_RESULTS': {
      const next = syncCategoryFilters({
        ...state, results: action.payload, resultSample: action.sample ?? null,
        resultCompound: action.compound ?? null, resultContext: action.resultContext ?? null,
        resultSearchArea: action.searchArea ?? null, resultSearchCriteria: action.searchCriteria ?? null,
        resultFilters: action.compound || action.sample?.resultCategory ? createInitialState().resultFilters : state.resultFilters
      })
      // (#xx) 古い種別フィルタのリセット: catFilter のラベルが新しい結果に1つも
      // 存在しない場合（別の検索の残値）、applyResultFilters は種別絞り込みを
      // 行わない（全件表示）のに UI は「選択なし」（全チェック外）を表示してしまう。
      // 表示と実際の絞り込みを一致させるため null（すべて）へ戻す。
      // リセット後、目的ごとの初期除外（例: 駐車場（月極・専用））が再適用される。
      if (isStaleCategoryFilter(next.resultFilters.catFilter, next.results)) {
        next.resultFilters = { ...next.resultFilters, catFilter: null }
      }
      // (#xx) 目的ごとの初期種別フィルタ（例: 「買う」は自販機を除く）。目的が除外
      // 対象にない・除外対象が結果に無い場合は null で、catFilter は変更しない。
      const initCatFilter = initialCategoryFilterForPurpose(next.resultFilters.purposeFilter, next.results)
      // 初期フィルタは「未設定（null）」の時だけ適用する。URL復元やユーザーの手動選択で
      // 既に設定されていたら上書きしない（URLを権威に）。
      if (initCatFilter !== null && next.resultFilters.catFilter === null) {
        return { ...next, resultFilters: { ...next.resultFilters, catFilter: initCatFilter } }
      }
      return next
    }
    case 'SET_RESULT_KIND':
      // (#62) 結果種別（'poi' | 'barrier_free'）を設定（useSearch が SET_RESULTS の後に送出）
      return { ...state, resultKind: action.payload }
    case 'SET_FETCH_META':
      return { ...state, fetchMeta: action.payload }
    case 'SET_ERROR':
      return { ...state, error: action.payload, errorType: action.errorType || null, errorSuggestion: action.errorSuggestion || null, errorKind: action.errorKind || null }
    case 'CLEAR_RESULTS':
      return { ...state, results: [], resultSample: null, resultCompound: null, resultContext: null, resultSearchArea: null, resultSearchCriteria: null, resultKind: null, error: null, errorType: null, errorSuggestion: null, errorKind: null, status: 'idle', fetchMeta: null }
    case 'SET_SEARCH_SOURCE': {
      // (#49 改訂) モード切替時のカテゴリ・条件引き継ぎ（last-wins）
      // 切り元の値を切り先に**常に**引き継ぐ。両モードのカテゴリは共有の
      // 単一値として振る舞い、「カテゴリを変えたのにモード切替で古い値に
      // 戻る（カテゴリが変わってない）」問題を解消する。
      // キーワードは地図モード（simpleSearch）専属のため引き継ぎ対象外。
      const src = action.payload
      const ms = state.municipalitySearch || { category: '', cuisine: '', purpose: '' }
      const ss = state.simpleSearch || { category: '', keyword: '', cuisine: '', purpose: '' }
      let next
      if (src === 'municipality') {
        next = {
          ...state,
          searchSource: src,
          municipalitySearch: {
            ...ms,
            category: ss.category,
            cuisine: ss.cuisine,
            purpose: ss.purpose || ''
          }
        }
      } else if (src === 'map') {
        next = {
          ...state,
          searchSource: src,
          simpleSearch: {
            ...ss,
            category: ms.category,
            cuisine: ms.cuisine,
            purpose: ms.purpose || ''
          }
        }
      } else {
        next = { ...state, searchSource: src }
      }
      return syncCategoryFilters(next)
    }
    case 'SET_MUNICIPALITY':
      return { ...state, selectedMunicipality: action.payload }
    case 'SET_MUNICIPALITY_SEARCH': {
      const next = { ...state, municipalitySearch: { ...state.municipalitySearch, ...action.payload } }
      // アクティブモードが municipality のときのみミラーする
      return state.searchSource === 'municipality' ? syncCategoryFilters(next) : next
    }
    case 'SET_RESULT_FILTERS': {
      const resultFilters = { ...state.resultFilters, ...action.payload }
      resultFilters.catFilter = normalizeCategoryFilter(resultFilters.catFilter)
      return { ...state, resultFilters }
    }

    case 'COMPLETE_MEMOCHO_REGISTRATION':
      return { ...state, screen: 'memo', memochoView: 'list', memochoRegistration: action.payload }
    case 'CLEAR_MEMOCHO_REGISTRATION':
      return { ...state, memochoRegistration: null }

    // まちメモ帳タブのサブビュー切替（'list' | 'trash'）
    case 'SET_MEMOCHO_VIEW':
      return { ...state, memochoView: action.payload === 'trash' ? 'trash' : 'list' }
    default:
      return state
  }
}
