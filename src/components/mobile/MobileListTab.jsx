import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../../context/AppContext'
import { applyResultFilters, hasActiveFilters, cuisineFacetValues } from '../../utils/resultFilters'
import EditPanel from '../EditPanel'
import MobileFacilityCard from './MobileFacilityCard'
import CollapsibleResultsMap from './CollapsibleResultsMap'
import BarrierFreeLegend from '../BarrierFreeLegend'
import BarrierFreeSummary from './BarrierFreeSummary'
import ShareButton from '../ShareButton'
import {
  FilterInput, FilterSelect, WifiPowerRow, CategorySelect, CuisineChips,
  PairedFilterRow, KEYWORD_LABEL
} from '../ResultFilterBar'
import AttributeCompleteness from '../AttributeCompleteness'
import WorkspacePowerWifiSummary from '../WorkspacePowerWifiSummary'
import { ATTRIBUTE_LABELS } from '../../utils/statistics'
import { barrierFreeTypeLabel, tactileStatus, lengthLabel, signalLabels, barrierFreeGroup, isFootwayWay } from '../../utils/barrierFreeResults'
import { kerbDetailLabel } from '../../utils/barrierFree'
import { wheelchairState, wheelchairStateLabel, WHEELCHAIR_STATE_CLASSES } from '../../utils/accessibility'
import { barrierFreeToMapGeoJSON } from '../../utils/barrierFreeGeoJSON'
import { getFacilityIcon, facilityIconUrl, FALLBACK_ICON } from '../../utils/facilityIcon'
import { useFacilityMapSelection } from '../../hooks/useFacilityMapSelection'
import { useScrapbooks } from '../../hooks/useScrapbooks'
import LocalFacilityAddPanel from './LocalFacilityAddPanel'
import { isValidBbox } from '../../utils/searchBbox'
import { haversineKm } from '../../utils/nearbyCandidates'
import { useRegistrationBook } from '../../hooks/useRegistrationBook'
import { useSearch } from '../../hooks/useSearch'
import { buildSearchCriteria } from '../../utils/searchCriteria'
import { DEFAULT_BOOK_ID } from '../../utils/scrapbooks'

/**
 * (#59) モバイル「一覧」タブ
 *
 * - 結果をカード形式で表示（施設名で地図上のピンを選択）
 * - クライアント側フィルタ: 施設名 / カテゴリ / Webサイト有無 / 並び順
 * - フィルタは AppContext（resultFilters）に保存するため、
 *   タブを離れても選択が保持される
 * - 検索0件時は専用のガイダンス（EditPanel）を表示
 * - (#75) CSV/GeoJSON 保存はヘッダーのハンバーガーメニュー（HeaderMenu）へ集約
 */

const MAX_CARDS = 500

function scrollResultCard(list, cardId) {
  const card = list?.ownerDocument.getElementById(cardId)
  if (!card || !list.contains(card)) return
  const cardBounds = card.getBoundingClientRect()
  const listBounds = list.getBoundingClientRect()
  const top = list.scrollTop + cardBounds.top - listBounds.top - (list.clientHeight - cardBounds.height) / 2
  list.scrollTo?.({ top, behavior: 'smooth' })
}

// (このエリアで再検索) 地図の表示範囲（bboxOverride）で新しい検索を実行する。
// POI検索・バリアフリー検索の共通ハンドラ。
// status が 'loading' の間は何かをしない。criteria の検証が失敗した場合は
// MobileSearchTab と同じ形式でエラーを dispatch する（壊れた criteria を
// search() に渡さない）。
function useResearchArea(search) {
  const { state, dispatch } = useApp()
  return useCallback((bbox) => {
    if (state.status === 'loading') return
    const criteria = buildSearchCriteria(state, { bboxOverride: bbox })
    if (criteria.ok !== true) {
      dispatch({ type: 'SET_STATUS', payload: 'error' })
      dispatch({
        type: 'SET_ERROR',
        payload: criteria.message,
        errorType: 'validation',
        errorSuggestion: criteria.suggestion
      })
      return
    }
    search(criteria)
  }, [state, dispatch, search])
}

export default function MobileListTab({ onOpenDetail = null }) {
  const { state } = useApp()
  // (#70 Y4) バリアフリー一覧のカードから詳細を開く操作（シェル側の openDetail を渡す）。
  // POI 一覧・メモ帳一覧には渡さない（既存の選択動作のみ）。
  return state.resultKind === 'barrier_free' ? <BarrierFreeMobileList onOpenDetail={onOpenDetail} /> : <PoiMobileList />
}

function PoiMobileList() {
  const { state, dispatch } = useApp()
  const { results, status, resultFilters, searchSource, resultSample } = state
  const { nameFilter, sortDir } = resultFilters
  const { books } = useScrapbooks()
  // (#76 V3) 登録先冊子はモジュールストア＋localStorage に持ち、一覧タブと詳細シートで共有する
  const { registrationBookId, setRegistrationBookId } = useRegistrationBook()
  const [dismissedSample, setDismissedSample] = useState(null)
  const [summaryExpanded, setSummaryExpanded] = useState(false)
  const targetBookId = books.some((book) => book.id === registrationBookId)
    ? registrationBookId
    : DEFAULT_BOOK_ID

  // (#77 第1段階-2) ローカル施設追加フローの開閉状態。
  // 入口ボタン（一覧上部の固定領域）から開く。
  const [addLocalOpen, setAddLocalOpen] = useState(false)
  const [resultsMapCenter, setResultsMapCenter] = useState(null)
  // 結果マップの現在の中心を優先し、未取得なら検索範囲の中心を使う。
  // 未検索・無効bboxなら null（マップ側の既定中心を使う）。
  const initialCenter = useMemo(() => {
    if (resultsMapCenter) return resultsMapCenter
    if (state.bbox && isValidBbox(state.bbox)) {
      return [ (state.bbox.west + state.bbox.east) / 2, (state.bbox.south + state.bbox.north) / 2 ]
    }
    return null
  }, [resultsMapCenter, state.bbox])

  // カードの距離表示の基準点: 並び順（距離の近い順）と同じ検索範囲の中心。
  const searchCenter = state.bbox && isValidBbox(state.bbox)
    ? { lat: (state.bbox.south + state.bbox.north) / 2, lon: (state.bbox.west + state.bbox.east) / 2 }
    : null

  // (#73 U2) 保存フィードバックのトースト（約3秒で自動消滅）。
  // 取得バナーのトースト（StatusBanner）と同じ fixed＋自動消滅のパターンを倣う。
  const [memoToast, setMemoToast] = useState(null)
  useEffect(() => {
    if (!memoToast) return
    const t = setTimeout(() => setMemoToast(null), 3000)
    return () => clearTimeout(t)
  }, [memoToast])
  const handleMemoAdded = (bookName) =>
    setMemoToast({ kind: 'success', message: bookName ? `『${bookName}』に保存しました` : '保存しました' })
  const handleMemoFailed = () =>
    setMemoToast({ kind: 'failure', message: '保存できませんでした。容量不足の可能性があります' })

  // 縁石の高さ絞り込み（kerbHeight）はバリアフリー一覧専用なので、
  // 施設一覧では 'any' に固定して適用しない（旧BF検索の残値で全件が消えるのを防ぐ）
  const poiFilters = useMemo(() => ({ ...resultFilters, kerbHeight: 'any', wheelchairState: 'all' }), [resultFilters])

  // (#44) カテゴリ選択は表示フィルタ（resultFilters.catFilter）として扱う。
  // 選択肢はカードに現れる施設タイプラベル（日本語）で、検索フォームのカテゴリとは独立。
  const searchFormType = searchSource === 'municipality' ? 'SET_MUNICIPALITY_SEARCH' : 'SET_SIMPLE_SEARCH'

  const setFilters = (patch) => dispatch({ type: 'SET_RESULT_FILTERS', payload: patch })

  // (#44) PCのResultsPanelと共通のフィルタロジック（resultFilters.js）を使う
  const filtered = useMemo(
    () => applyResultFilters(results, poiFilters),
    [results, poiFilters]
  )
  const filtersActive = hasActiveFilters(poiFilters)

  // 料理ジャンルの件数は、同じジャンルでさらに絞る前の結果から集計する。
  const cuisineFacets = useMemo(() => cuisineFacetValues(
    applyResultFilters(results, { ...poiFilters, cuisine: '', sortDir: 'none' }),
    10,
    poiFilters.cuisine,
  ), [results, poiFilters])
  // 「フィルタ適用中」マーカーはフィルタが実際に件数を減らしているときだけ出す
  // （検索時にカテゴリを選択済みの場合は結果が既に絞り込まれているため不要）
  const narrowing = filtersActive && filtered.length < (results || []).length

  const hasResults = status === 'success' && (results || []).length > 0
  const visible = useMemo(() => filtered.slice(0, MAX_CARDS), [filtered])

  const { selection, selectedKey, selectFacility, selectPin } = useFacilityMapSelection(visible, results)
  const listRef = useRef(null)
  const { search } = useSearch()
  const handleResearchArea = useResearchArea(search)

  // 結果マップのピンタップ: カードが表示されているならスクロールして選択する。
  // カードが非表示（フィルタ除外・MAX_CARDS を超える分）なら何もしない。
  const handleMarkerSelect = useCallback((result) => {
    const key = selectPin(result)
    if (!key) return
    scrollResultCard(listRef.current, `facility-card-${key}`)
  }, [selectPin])

  const resetFilters = () => {
    // 検索フォームのカテゴリ・目的選択も一緒に解除する（状態の整合性）
    dispatch({ type: searchFormType, payload: { category: '', purpose: '' } })
    setFilters({ nameFilter: '', typeFilter: 'all', catFilter: '', purposeFilter: '', sortDir: 'none', cuisine: '', wifi: 'all', power: 'all', wheelchair: 'all', kerbHeight: 'any', wheelchairState: 'all' })
  }

  return (
    <div className="relative h-full flex flex-col bg-slate-100 [container-type:size]">
      {status === 'success' && resultSample && resultSample !== dismissedSample && (
        <aside aria-label="検索サンプルの案内" className="mx-3 mt-3 shrink-0 rounded-xl border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-slate-700">
          <div className="flex items-start justify-between gap-2">
            <div role="status">
              <p className="font-semibold text-primary-800">{resultSample.label}の検索結果</p>
              <p>検索した場所 <strong>{resultSample.place}</strong></p>
            </div>
            <button
              type="button"
              onClick={() => setDismissedSample(resultSample)}
              aria-label="検索サンプルの案内を閉じる"
              className="-my-1 -mr-1 grid size-11 shrink-0 place-items-center rounded-lg text-lg text-primary-800 hover:bg-primary-100"
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
          {hasResults && (
            <p className="mt-1">
              <span aria-hidden="true">↓ </span>検索結果マップで施設の位置を確認し、施設カードの「＋」でまちメモ帳に保存できます。
            </p>
          )}
        </aside>
      )}
      {hasResults && (
        <div className="shrink-0 px-3 pt-3 [--results-map-max-height:max(0px,calc(100cqh_-_12rem))]">
          <CollapsibleResultsMap
            onViewportChange={setResultsMapCenter}
            results={filtered}
            fitPoiDensity
            showWindowControls
            onMarkerClick={handleMarkerSelect}
            selection={selection}
            // (このエリアで再検索) 自治体モードの結果（表示範囲での再検索が
            // 意味を持たない）とサンプル検索の結果（サンプルの条件はフォーム
            // state に無い）にはボタンを出さない
            onResearchArea={searchSource === 'municipality' || resultSample != null ? null : handleResearchArea}
          />
        </div>
      )}
      {/* 下部に確保した余白内に配置し、スクロールする内容に重ねない。 */}
      <button
        type="button"
        onClick={() => setAddLocalOpen(true)}
        aria-label="施設を追加"
        title="施設を追加"
        className="absolute right-4 bottom-4 z-20 grid size-12 place-items-center rounded-full border border-slate-300 bg-slate-200 text-2xl text-slate-600 shadow-sm hover:bg-slate-300 focus-visible:outline-primary-500"
      >
        <span aria-hidden="true">＋</span>
      </button>
      <div ref={listRef} className="flex-1 overflow-y-auto overscroll-y-contain min-h-0 px-3 pt-3 pb-20 space-y-3">
        {status === 'idle' && (
          <p className="text-sm text-slate-500 text-center pt-8">
            検索を実行すると、結果がこの一覧に表示されます。
          </p>
        )}

        {status === 'success' && (results || []).length === 0 && <EditPanel />}

        {hasResults && (
          <>
            {/* (ピースN) 検索条件の共有ボタン: 件数表示の右側に横並びで配置 */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                aria-expanded={summaryExpanded}
                onClick={() => setSummaryExpanded((expanded) => !expanded)}
                className="flex min-h-[44px] items-center gap-1 text-left text-xs text-slate-600 rounded focus-visible:outline-primary-500"
              >
                <span aria-hidden="true">{summaryExpanded ? '▾' : '▸'}</span>
                <span>
                  {(results || []).length.toLocaleString()}件中、{filtered.length.toLocaleString()}件を表示
                  {narrowing ? '（フィルタ適用中）' : ''}
                </span>
              </button>
              <ShareButton />
            </div>

            {/* (B1) 属性の充足率: 表示中結果を追従 */}
            {summaryExpanded && <AttributeCompleteness results={filtered} className="my-1" />}

            {/* (作業スペース系 電源・Wi-Fi) 表示中の一覧（フィルタ適用後）の対象施設を母数とする
                電源・Wi-Fi 集計。対象施設が0件のときは表示されない */}
            <WorkspacePowerWifiSummary results={filtered} className="my-1" />

            {/* (共通フィルタバー) コントロール・選択肢・CSSクラス構成は ResultFilterBar に集約
                （まちメモ帳と共用。ロジックは utils/resultFilters.js） */}
            <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
              {/* キーワード行: 見出し文言「キーワード」は除去（プレースホルダで意味が
                  伝わるため）。右側はフィルタ全クリアシンボル（✕）の固定スロットを
                  常時確保し、表示・非表示でレイアウトがずれない */}
              <FilterInput
                label={KEYWORD_LABEL}
                value={nameFilter}
                onChange={(e) => setFilters({ nameFilter: e.target.value })}
                filter="keyword"
                heading={null}
                showClearAll={filtersActive}
                onClearAll={resetFilters}
              />
              <WifiPowerRow
                wifiValue={resultFilters.wifi}
                onWifiChange={(v) => setFilters({ wifi: v })}
                powerValue={resultFilters.power}
                onPowerChange={(v) => setFilters({ power: v })}
                wheelchairValue={resultFilters.wheelchair}
                onWheelchairChange={(v) => setFilters({ wheelchair: v })}
              />
              {/* 並び順と種別詳細は1行にまとめる（並び順だけで1行使わない。
                  幅が足りない画面では PairedFilterRow の flex-wrap で折り返す） */}
              <PairedFilterRow>
                <FilterSelect
                  label="並び順"
                  value={sortDir}
                  onChange={(e) => setFilters({ sortDir: e.target.value })}
                  className="flex-[1_1_9rem] min-w-0"
                  filter="sort"
                  heading={null}
                >
                  <option value="none">距離の近い順</option>
                  <option value="asc">名前あ行順</option>
                  <option value="desc">名前逆順</option>
                </FilterSelect>
                <CategorySelect
                  items={results}
                  value={resultFilters.catFilter || ''}
                  onChange={(e) => setFilters({ catFilter: e.target.value })}
                  className="flex-[1_1_12rem] min-w-0"
                  heading={null}
                />
              </PairedFilterRow>
              {/* 料理ジャンル: 結果にcuisineタグがあるときだけチップ行を表示
                  （単一選択トグル。再クリックで解除） */}
              <CuisineChips
                facets={cuisineFacets}
                value={resultFilters.cuisine || ''}
                onChange={(v) => setFilters({ cuisine: v })}
              />
            </div>
          </>
        )}

        {hasResults && filtered.length === 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-center space-y-2">
            <p className="text-sm text-amber-800">現在の絞り込み条件に一致する施設はありません。</p>
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-[44px] px-4 bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium rounded-lg"
            >
              フィルタをリセット
            </button>
          </div>
        )}

        {visible.length > 0 && (
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <span className="shrink-0">メモ帳の登録先：</span>
            <select
              value={targetBookId}
              onChange={(event) => setRegistrationBookId(event.target.value)}
              className="min-h-[44px] min-w-0 max-w-full rounded-lg border border-slate-200 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              {books.map((book) => <option key={book.id} value={book.id}>{book.name}</option>)}
            </select>
          </label>
        )}
        <div className="card-grid">
          {visible.map((r) => (
            <MobileFacilityCard
              key={`${r.type}/${r.id}`}
              result={r}
              distanceKm={searchCenter && typeof r.lat === 'number' && typeof r.lon === 'number' ? haversineKm(searchCenter.lat, searchCenter.lon, r.lat, r.lon) : null}
              cardId={`facility-card-${r.type}/${r.id}`}
              registrationBookId={targetBookId}
              selected={selectedKey === `${r.type}/${r.id}`}
              showMapThumb
              onSelect={selectFacility}
              onMemoAdded={handleMemoAdded}
              onMemoFailed={handleMemoFailed}
            />
          ))}
        </div>

        {filtered.length > MAX_CARDS && (
          <p className="text-xs text-slate-500 text-center">
            最初の{MAX_CARDS.toLocaleString()}件を表示しています（全{filtered.length.toLocaleString()}件）。
            絞り込みで対象を減らすと、ほかの施設を表示できます。
          </p>
        )}
      </div>
      {/* (#73 U2) 保存フィードバックのトースト（画面下部・約3秒で消滅） */}
      {memoToast && (
        <div className="fixed inset-x-0 bottom-0 z-30 px-3 pointer-events-none pb-3">
          <div className={`mx-auto max-w-xl border rounded-lg shadow-md px-4 py-2 ${memoToast.kind === 'success' ? 'bg-green-50 border-green-200' : 'bg-red-50 border-red-200'}`}>
            <span className={`text-sm ${memoToast.kind === 'success' ? 'text-green-800' : 'text-red-800'}`}>
              {memoToast.message}
            </span>
          </div>
        </div>
      )}
      {/* (#77 第1段階-2) ローカル施設追加パネル（入口ボタンで開く） */}
      {addLocalOpen && (
        <LocalFacilityAddPanel
          initialCenter={initialCenter}
          defaultBookId={targetBookId}
          onClose={() => setAddLocalOpen(false)}
          onSaved={(name, bookId) => {
            const bookName = books.find((b) => b.id === bookId)?.name
            handleMemoAdded(bookName)
          }}
        />
      )}
    </div>
  )
}


/**
 * (#62) バリアフリー検索の結果一覧（モバイル）
 *
 * 対象要素: 歩道・歩行者用通路（way）/ 縁石・音声案内信号・振動案内信号（node）。
 * 名称は name タグがなければ barrierFreeLabel（タグから生成した表示名）を表示する。
 * フィルタは名称・要素種別のみに絞る（カテゴリ・Webサイト・属性欠落は対象外）。
 */
function BarrierFreeMobileList({ onOpenDetail = null }) {
  const { state, dispatch } = useApp()
  const { results, status, resultFilters, searchSource, resultSample } = state

  // バリアフリー要素には意味のないフィルタ（料理ジャンル・
  // WiFi・電源・車椅子）は適用しない（旧POI検索の残値で全件が消えるのを防ぐ）
  const bfFilters = { ...resultFilters, cuisine: '', wifi: 'all', power: 'all', wheelchair: 'all' }
  const filtered = useMemo(
    () => applyResultFilters(results || [], bfFilters),
    [results, resultFilters]
  )

  // キーワード行のクリアシンボル表示条件: この画面で resetFilters が解除できる絞り込み
  // 条件のみ集計する（カテゴリ・目的は検索条件そのものなので集計しない）
  const filtersActive = hasActiveFilters({ ...bfFilters, catFilter: '', purposeFilter: '' })

  const setFilters = (patch) => dispatch({ type: 'SET_RESULT_FILTERS', payload: patch })
  // バリアフリー検索ではフォームのカテゴリ（barrier_free）は検索条件そのものなので、
  // リセットは表示フィルタのみに限る
  const resetFilters = () => {
    setFilters({ nameFilter: '', typeFilter: 'all', sortDir: 'none', cuisine: '', wifi: 'all', power: 'all', wheelchair: 'all', kerbHeight: 'any', wheelchairState: 'all' })
  }

  const hasResults = status === 'success' && (results || []).length > 0
  const visible = useMemo(() => filtered.slice(0, MAX_CARDS), [filtered])
  const narrowing = filtered.length < (results || []).length
  // (#70) 対応施設 / 設備 / 移動時の参考・注意箇所 の3グループに分ける。
  // グループ内は既存の並び順（filtered の順）を維持する。
  const groups = useMemo(() => {
    const g = { facility: [], equipment: [], reference: [] }
    for (const r of visible) g[barrierFreeGroup(r)].push(r)
    return g
  }, [visible])
  const { selection, selectedKey, selectFacility, selectPin } = useFacilityMapSelection(visible, results)
  const listRef = useRef(null)
  const { search } = useSearch()
  const handleResearchArea = useResearchArea(search)

  const selectFeature = (result) => {
    const feature = barrierFreeToMapGeoJSON([result]).features[0]
    if (feature) selectFacility(result, feature.geometry)
  }
  const handleMarkerSelect = useCallback((result) => {
    const key = selectPin(result)
    if (key) scrollResultCard(listRef.current, `barrier-free-card-${key}`)
  }, [selectPin])

  return (
    <div className="h-full flex flex-col bg-slate-100 [container-type:size]">
      {hasResults && (
        <div className="shrink-0 px-3 pt-3 [--results-map-max-height:max(0px,calc(100cqh_-_12rem))]">
          <CollapsibleResultsMap
            kind="barrier_free"
            results={filtered}
            initiallyOpen
            showWindowControls
            selection={selection}
            onMarkerClick={handleMarkerSelect}
            // (このエリアで再検索) 自治体モードの結果（表示範囲での再検索が
            // 意味を持たない）とサンプル検索の結果（サンプルの条件はフォーム
            // state に無い）にはボタンを出さない
            onResearchArea={searchSource === 'municipality' || resultSample != null ? null : handleResearchArea}
          />
          {/* 凡例は地図ブロック側（固定領域）に置く。リストのスクロール領域から
              外すことで、リストをスクロールしても凡例が表示され続ける。 */}
          <BarrierFreeLegend twoColumns />
        </div>
      )}
      <div ref={listRef} className="flex-1 overflow-y-auto overscroll-y-contain min-h-0 px-3 pt-3 pb-20 space-y-3">
        {status === 'idle' && (
          <p className="text-sm text-slate-500 text-center pt-8">
            検索を実行すると、結果がこの一覧に表示されます。
          </p>
        )}

        {status === 'success' && (results || []).length === 0 && (
          <div className="bg-white border border-dashed border-slate-200 rounded-xl p-4 text-center space-y-1">
            <p className="text-sm text-slate-500">この地域ではバリアフリー関連の登録がありません。</p>
          </div>
        )}

        {hasResults && (
          <>
            <p className="text-xs text-slate-600">
              {(results || []).length.toLocaleString()}件中、{filtered.length.toLocaleString()}件を表示
              {narrowing ? '（フィルタ適用中）' : ''}
            </p>

            {/* データの充実度（参考）: 点字ブロック等の登録状況を可視化し充実を促す。
                集計対象はフィルタ適用前の results 全体。歩道が0件なら表示しない */}
            <BarrierFreeSummary results={results} />

            {/* (共通フィルタバー) コントロールは ResultFilterBar 共用 */}
            <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
              {/* キーワード行: 見出し文言は除去し、右側はフィルタ全クリアシンボル（✕）の
                  固定スロットを常時確保する（POI一覧と同様） */}
              <FilterInput
                label={KEYWORD_LABEL}
                value={resultFilters.nameFilter}
                onChange={(e) => setFilters({ nameFilter: e.target.value })}
                filter="keyword"
                heading={null}
                showClearAll={filtersActive}
                onClearAll={resetFilters}
              />
              <div className="flex gap-2">
                <FilterSelect
                  label="要素種別で絞り込む"
                  value={resultFilters.typeFilter}
                  onChange={(e) => setFilters({ typeFilter: e.target.value })}
                  className="flex-1 min-w-0"
                  filter="type"
                >
                  <option value="all">タイプ: すべて</option>
                  <option value="way">線</option>
                  <option value="node">点</option>
                </FilterSelect>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="shrink-0 min-h-[44px] px-3 text-sm text-slate-500 bg-slate-50 border border-slate-200 rounded-lg"
                >
                  リセット
                </button>
              </div>
              <p className="text-xs text-slate-400">
                OpenStreetMapに登録済みのデータのみ。点字ブロックは登録情報（tactile_paving）を表示します。
              </p>
              {/* 縁石の高さ（バリアフリー一覧専用）: bf を持つ結果のうち
                  kerbHeightClass が一致するものだけ残す */}
              <FilterSelect
                label="縁石の高さ"
                value={resultFilters.kerbHeight || 'any'}
                onChange={(e) => setFilters({ kerbHeight: e.target.value })}
                filter="kerb"
              >
                <option value="any">縁石の高さ: すべて</option>
                <option value="flat">縁石の高さ: 段差なし</option>
                <option value="low">縁石の高さ: 低め（3cm以下）</option>
                <option value="high">縁石の高さ: 高め（3cm超）</option>
                <option value="unknown">縁石の高さ: 未記録</option>
              </FilterSelect>
              {/* (#70) 車椅子の状況（バリアフリー一覧専用）: 「対応施設」グループのみを絞り、
                  設備・移動時の参考・注意箇所は常に残す */}
              <FilterSelect
                label="車椅子の状況"
                value={resultFilters.wheelchairState || 'all'}
                onChange={(e) => setFilters({ wheelchairState: e.target.value })}
                filter="wheelchair-state"
              >
                <option value="all">車椅子の状況: すべて</option>
                <option value="yes">対応</option>
                <option value="limited">条件付き</option>
                <option value="no">非対応</option>
                <option value="unknown">不明</option>
              </FilterSelect>
            </div>
          </>
        )}

        {hasResults && filtered.length === 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-center space-y-2">
            <p className="text-sm text-amber-800">現在の絞り込み条件に一致する要素はありません。</p>
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-[44px] px-4 bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium rounded-lg"
            >
              フィルタをリセット
            </button>
          </div>
        )}

        {/* (#70) 3グループで表示（対応施設 / 設備 / 移動時の参考・注意箇所）。
            グループが空の場合は見出しごと非表示。グループ内は既存の並び順を維持。 */}
        {groups.facility.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-700">施設</h2>
            <div className="card-grid">
              {groups.facility.map((r) => (
                <BarrierFreeCard
                  key={`${r.type}/${r.id}`}
                  result={r}
                  selected={selectedKey === `${r.type}/${r.id}`}
                  onSelect={selectFeature}
                  onOpen={onOpenDetail}
                />
              ))}
            </div>
          </section>
        )}
        {groups.equipment.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-700">設備</h2>
            <div className="card-grid">
              {groups.equipment.map((r) => (
                <BarrierFreeCard
                  key={`${r.type}/${r.id}`}
                  result={r}
                  selected={selectedKey === `${r.type}/${r.id}`}
                  onSelect={selectFeature}
                  onOpen={onOpenDetail}
                />
              ))}
            </div>
          </section>
        )}
        {groups.reference.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-700">移動時の参考・注意箇所</h2>
            <div className="card-grid">
              {groups.reference.map((r) => (
                <BarrierFreeCard
                  key={`${r.type}/${r.id}`}
                  result={r}
                  selected={selectedKey === `${r.type}/${r.id}`}
                  onSelect={selectFeature}
                  onOpen={onOpenDetail}
                />
              ))}
            </div>
          </section>
        )}

        {filtered.length > MAX_CARDS && (
          <p className="text-xs text-slate-500 text-center">
            最初の{MAX_CARDS.toLocaleString()}件を表示しています（全{filtered.length.toLocaleString()}件）。
            絞り込みで対象を減らすと、ほかの要素を表示できます。
          </p>
        )}
      </div>
    </div>
  )
}

/**
 * (#62) バリアフリー要素のカード（モバイル）
 *
 * タイトル: 名称（name タグ）があればそれを、なければ種別ラベル
 * （barrierFreeTypeLabel: 歩道 / 歩行者用通路 / 通路(値) / 案内信号 / 縁石 等）のみ。
 * 点字ブロックの状態はタイトルに含まず、バッジとして表示する。
 * barrierFreeLabel はこのカードでは使わない（地図ポップアップ・poiDescription 専用）。
 */
function BarrierFreeCard({ result, selected, onSelect, onOpen }) {
  const named = !!result.name
  const tags = result.tags || {}
  const tactile = tactileStatus(result)
  const signals = signalLabels(result)
  const kind = result.bf?.kind
  // (#70) 点字ブロックバッジ・延長表示は歩道・歩行者用通路（highway=footway / highway=path）の way のみ。
  // 他の way（階段・トイレ等）には出さない（barrierFreeSummary の歩道集計と同一の判定）。
  const isFootway = kind === 'way' && isFootwayWay(result)
  const length = isFootway ? lengthLabel(result) : null

  // タイトル: 名称があれば名称、なければ種別ラベルのみ
  const title = named ? result.name : barrierFreeTypeLabel(result)

  // (#70) 追加対象のアイコン: 対応表にあり（fallback 以外）のときは表示。
  // 歩道・縁石・案内信号等（fallback）はアイコンを出さない。
  const iconUrl = getFacilityIcon(tags) === FALLBACK_ICON ? null : facilityIconUrl(getFacilityIcon(tags))

  // 点字ブロックバッジ: 歩道・歩行者用通路の way では 有/無/未記録 のどれか必ず1つ出す。
  // ノードでは tactile が記録されている場合のみ 有/無 を出す。
  // 他の way（階段・トイレ等）には出さない (#70)。
  let tactileBadge = null
  let tactileClass = ''
  if (isFootway) {
    if (tactile === '有') {
      tactileBadge = '点字ブロック 有'
      tactileClass = 'bg-emerald-50 text-emerald-700'
    } else if (tactile === '無') {
      tactileBadge = '点字ブロック 無'
      tactileClass = 'bg-rose-50 text-rose-600'
    } else {
      tactileBadge = '点字ブロック 未記録'
      tactileClass = 'bg-rose-50 text-rose-400'
    }
  } else if (kind !== 'way' && tactile != null) {
    tactileBadge = `点字ブロック ${tactile}`
    tactileClass = tactile === '有' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'
  }

  const kerbValue = result.bf?.kerb ?? tags.kerb ?? null
  const isKerb = tags.barrier === 'kerb' || kerbValue != null
  const kerbDetail = isKerb ? kerbDetailLabel(kerbValue, tags['kerb:height']) : null
  const kerbBadge = isKerb ? (kerbDetail ? `縁石 ${kerbDetail}` : '縁石') : null

  // 種別バッジ: 名称がある場合に表示。縁石ノードは縁石バッジが種別を示すため
  // 重複を避け、種別バッジを出さない
  const showTypeBadge = named && !isKerb

  // 追加チップ: バリアフリー関連タグがある場合だけ出す
  const extraChips = []
  if (title !== '横断歩道' && (tags.footway === 'crossing' || tags.highway === 'crossing')) extraChips.push('横断歩道')
  if (tags.wheelchair) {
    const wc = tags.wheelchair
    extraChips.push(
      wc === 'yes' ? '車椅子 可'
        : wc === 'no' ? '車椅子 不可'
          : wc === 'limited' ? '車椅子 制限あり'
            : `車椅子 ${wc}`
    )
  }
  if (tags.width) {
    const w = tags.width
    extraChips.push(Number.isFinite(Number(w)) ? `幅 ${w} m` : `幅 ${w}`)
  }
  if (tags.surface) extraChips.push(`路面 ${tags.surface}`)

  // (#70) 対応施設グループのカードにだけ車椅子の4状態バッジを出す（色だけに頼らず文字で）。
  // wheelchair タグが未登録でも「不明」を表示する（対応施設は常に表示）。
  const group = barrierFreeGroup(result)
  const wheelchairStateBadge = group === 'facility'
    ? { text: wheelchairStateLabel(tags), cls: WHEELCHAIR_STATE_CLASSES[wheelchairState(tags)] }
    : null

  const hasBadges = showTypeBadge || tactileBadge != null || length != null ||
    signals.length > 0 || kerbBadge != null || extraChips.length > 0 ||
    wheelchairStateBadge != null

  return (
    <div
      id={`barrier-free-card-${result.type}/${result.id}`}
      role="button"
      tabIndex={0}
      aria-label={`${title}を地図で選択`}
      aria-pressed={selected}
      onClick={() => onSelect(result)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect(result)
        }
      }}
      className={`cursor-pointer bg-white border rounded-xl p-3 shadow-sm space-y-1.5 focus-visible:outline-primary-500 ${
        selected ? 'border-primary-400 ring-2 ring-primary-500' : 'border-slate-200'}`}
    >
      <div className="flex items-center gap-2">
        {iconUrl && (
          <img
            src={iconUrl}
            alt=""
            aria-hidden="true"
            className="h-6 w-6 shrink-0"
            loading="lazy"
          />
        )}
        {showTypeBadge && (
          <span className="inline-flex items-center rounded-full bg-sky-50 text-sky-700 px-2 py-0.5 text-xs shrink-0">
            {barrierFreeTypeLabel(result)}
          </span>
        )}
        <span className="text-sm font-medium text-slate-800 truncate">{title}</span>
        {/* (#70 Y4) 詳細を開く操作: カード本体のタップ（地図選択）と独立したボタン。
            カードの keydown/onSelect と干渉しないよう propagation を止める。 */}
        {onOpen && (
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); onOpen(result) }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
            }}
            aria-label={`${title}の詳細を表示`}
            className="shrink-0 min-h-[32px] px-2 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-primary-500"
          >
            🔎 詳細
          </button>
        )}
      </div>

      {hasBadges && (
        <div className="flex flex-wrap gap-1.5">
          {wheelchairStateBadge && (
            <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs ${wheelchairStateBadge.cls}`}>{wheelchairStateBadge.text}</span>
          )}
          {tactileBadge && (
            <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs ${tactileClass}`}>{tactileBadge}</span>
          )}
          {length && (
            <span className="inline-flex items-center rounded-full bg-slate-100 text-slate-600 px-2 py-0.5 text-xs">{length}</span>
          )}
          {signals.map((s) => (
            <span key={s} className="inline-flex items-center rounded-full bg-amber-50 text-amber-700 px-2 py-0.5 text-xs">{s}案内</span>
          ))}
          {kerbBadge && (
            <span className="inline-flex items-center rounded-full bg-violet-50 text-violet-700 px-2 py-0.5 text-xs">{kerbBadge}</span>
          )}
          {extraChips.map((c) => (
            <span key={c} className="inline-flex items-center rounded-full bg-slate-100 text-slate-600 px-2 py-0.5 text-xs">{c}</span>
          ))}
        </div>
      )}
    </div>
  )
}
