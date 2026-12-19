import React from 'react'
import MunicipalitySearch from '../MunicipalitySearch'
import MapView from '../MapView'
import OperationNotice from '../OperationNotice'
import { QuickTopPlaceInput, QuickTopTiles } from './MobileQuickTop'
import BarrierFreeLegend from '../BarrierFreeLegend'
import { getPurposeOfCategory } from '../../data/categories'
import { isValidBbox } from '../../utils/searchBbox'
import { checkBboxSize } from '../../utils/geo'

// エラー種別のラベル（その場のエラー表示の接頭辞）。内部用語（クエリ等）は使わない
const ERROR_LABELS = {
  timeout: 'タイムアウト',
  rate_limit: 'レート制限',
  server_error: 'サーバーエラー',
  network: '接続エラー',
  empty: '結果なし',
  invalid_query: '検索条件エラー'
}

/**
 * (#59) モバイル「場所の指定」ブロック（共通コンポーネント）。
 *
 * 検索タブ（MobileSearchTab）とその他タブ（MobileOtherTab）の両方で使う。
 * ブロックの範囲:
 *   - 「場所の指定」セクション: 3つのタブ（地名・施設で探す／都道府県で探す／地図で検索）とそのパネル
 *   - トップ地図（MapView）
 *   - 種別タイルと「指定した場所と種別で検索」ボタン（検証エラーの表示位置などの既存挙動を含む）
 *     ※ fetchAllMode（その他タブ）では種別タイル・種別検索ボタンの代わりに
 *       「この場所の施設を取得」ボタンを1つ出す（場所決め部分は両モード共通）
 *
 * 状態・ハンドラーは useLocationSearch フック（loc prop）から受け取る。検索タブと
 * その他タブは独立したフックインスタンス（useState がタブごとに別）で、検索実行時に
 * 共通の appState（bbox・results 等）に反映される。挙動は検索タブと完全に同一に保つ。
 *
 * 地図は MapView が生成する。registerAsShared が true の場合のみ共有インスタンス
 * （getMapInstance）に登録する（検索タブ側）。false の場合（その他タブ側）は独立した
 * mapRef で管理し、共有インスタンスを壊さない（単一共有マップ制約の維持）。
 *
 * @param {object} props
 * @param {object} props.loc useLocationSearch() の戻り値（状態・ハンドラー・派生値・mapRef）
 * @param {boolean} [props.registerAsShared=true] 地図を共有インスタンスに登録するか
 * @param {boolean} [props.fetchAllMode=false] その他タブ用（2026-12-08）: 種別タイルと
 *   「指定した場所と種別で検索」ボタンを撤去し、「この場所の施設を取得」ボタンを
 *   1つ出す（確定場所のbbox内全施設を種別で絞らずに appState.results へ入れる。
 *   検索タブ側は未指定（既定）で従来表示のまま）
 */
export default function LocationSearchBlock({ loc, registerAsShared = true, idPrefix = 'search', fetchAllMode = false }) {
  const {
    state,
    // 地図
    mapRef, mapBbox, mapHeight,
    // 「場所の指定」セクション
    topAreaTab, setTopAreaTab,
    placeQuery, handlePlaceQueryChange, handleGeocodePlace, handlePlaceFocus, handlePlaceBlur,
    geocoding, searchError, stationError, placeAreaSet, unifiedSuggest, candidatesHeading, onPlaceSelect, handleHistoryRemove, showHistory,
    handleUseCurrentLocation, locating, locationFlash,
    selectedTemplate, muniCriteria, handleMuniSectionSearch,
    // タイル・検索
    handleTileSelect, handleTopSearch, handleMapAreaSearch, handleFetchAll, selectedTile,
  } = loc

  return (
    <section className="scrap-paper location-search relative z-30" aria-label="場所の指定">
      <div role="tablist" aria-label="検索エリアの指定" className="memo-tool-tabs">
        {[
          { key: 'place', label: '地名・施設で探す' },
          { key: 'municipality', label: '都道府県で探す' },
          { key: 'mapArea', label: '地図で検索' },
        ].map(({ key, label }) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`top-area-tab-${idPrefix}-${key}`}
            aria-selected={topAreaTab === key}
            aria-controls={`top-area-panel-${idPrefix}-${key}`}
            onClick={() => setTopAreaTab(key)}
            className="memo-tool"
          >
            {label}
          </button>
        ))}
      </div>
      <div className="memo-tool-panel">
        {topAreaTab === 'place' && (
          <div role="tabpanel" id={`top-area-panel-${idPrefix}-place`} aria-labelledby={`top-area-tab-${idPrefix}-place`} className="p-3 space-y-3">
            {/* (#161) 場所指定（地名・駅名入力）。タブの外に出た説明・入力欄をここに配置 */}
            <QuickTopPlaceInput
              id={`quick-place-input-${idPrefix}`}
              compound={Boolean(loc.compoundChoices)}
              placeQuery={placeQuery}
              onPlaceQueryChange={handlePlaceQueryChange}
              onGeocode={handleGeocodePlace}
              onFocus={handlePlaceFocus}
              onPlaceBlur={handlePlaceBlur}
              geocodeDisabled={geocoding}
              searchError={searchError}
              locationError={state.errorKind === 'location' && !placeAreaSet ? state.error : null}
              stationError={stationError}
              areaSet={placeAreaSet}
              geocoding={geocoding}
              disabled={state.status === 'loading'}
              candidates={unifiedSuggest}
              candidatesHeading={candidatesHeading}
              onCandidateSelect={onPlaceSelect}
              onCandidateRemove={showHistory ? handleHistoryRemove : null}
              onUseCurrentLocation={handleUseCurrentLocation}
              locating={locating}
              highlight={locationFlash}
            />
          </div>
        )}
        {topAreaTab === 'municipality' && (
          <div role="tabpanel" id={`top-area-panel-${idPrefix}-municipality`} aria-labelledby={`top-area-tab-${idPrefix}-municipality`} className="p-3 space-y-3">
            {/* 従来フォームと同一の MunicipalitySearch（モバイル変種）を内嵌 */}
            <MunicipalitySearch variant="mobile" locationOnly={Boolean(selectedTemplate)} />
            <button
              type="button"
              onClick={handleMuniSectionSearch}
              disabled={state.status === 'loading' || muniCriteria.ok !== true}
              className="w-full min-h-[44px] text-sm font-medium bg-primary-600 text-white rounded-lg disabled:opacity-50"
            >
              {state.status === 'loading' ? '検索中…' : '検索する'}
            </button>
          </div>
        )}
        {/* 地図の位置と表示範囲を保持するため、タブを切り替えてもマウントは維持する。
            (#xx 2026-12-19) visible を MapView に渡し、タブ表示化
            （false→true）時に最後に検索した場所（検索中心）へ再センターさせる
            （ユーザー報告: 一度検索した後の「地図で検索」で地図が初期位置のままになる） */}
        <div
          role="tabpanel"
          id={`top-area-panel-${idPrefix}-mapArea`}
          aria-labelledby={`top-area-tab-${idPrefix}-mapArea`}
          hidden={topAreaTab !== 'mapArea'}
          data-testid="map-block"
          className="p-3 space-y-3"
        >
          {topAreaTab === 'mapArea' && <AreaCard state={state} liveBounds={mapBbox} />}
          <div className="overflow-hidden rounded border border-[#eadfc6]">
            <div className="relative h-[240px]" style={mapHeight.containerStyle}>
              <MapView
                visible={topAreaTab === 'mapArea'}
                registerAsShared={registerAsShared}
                onMapCreated={(map) => { mapRef.current = map }}
              />
            </div>
            {/* 凡例は地図ブロック側（固定領域）に置く。地図とセットで描画されるため、
                本文のスクロールで凡例が流れていかない。（バリアフリー検索で結果1件以上
                のときのみ表示。それ以外はnullで何も描画されない） */}
            <BarrierFreeLegend />
            {/* 高さドラッグハンドル（PC版と同一のフック） */}
            <div
              {...mapHeight.handleProps}
              className="h-7 bg-primary-50 border-t border-[#eadfc6] flex items-center justify-center"
            >
              {/* 見た目のバーは細く（4px）・茶系の薄色。タップ領域は外枠 h-7 のまま */}
              <span className="w-8 h-1 rounded-full bg-primary-300" />
            </div>
          </div>
        </div>
      </div>

      {fetchAllMode ? (
        // (#xx) その他タブ用（2026-12-08）: 種別タイル・種別検索ボタンは出さず、
        // 「この場所の施設を取得」ボタンを1つだけ出す。確定した場所のbbox内全施設を
        // 種別で絞らず（全種別詳細対象）に appState.results に入れる（店名→座標の
        // 照合プール）。取得中/完了（件数）/失敗の表示は既存の検索ボタンと同じ流儀
        // （取得中「取得中…」・成功は件数トースト・失敗は下のその場エラー表示）。
        // 場所未確定時は handleFetchAll が既存の場所未設定バリデーションで場所指定を促す
        <section className="border-t border-[#eadfc6] p-3" aria-label="施設の取得">
          <p className="text-xs text-slate-500 mb-2">
            確定した場所の範囲内にある施設を、種別で絞らずすべて取得します。取得した結果は「店名→座標」の照合に使われます。
          </p>
          <button
            type="button"
            onClick={handleFetchAll}
            disabled={state.status === 'loading'}
            className="w-full min-h-[44px] text-sm font-medium bg-primary-600 text-white rounded-lg disabled:opacity-50"
          >
            {state.status === 'loading' ? '取得中…' : 'この場所の施設を取得'}
          </button>
        </section>
      ) : (
        <QuickTopTiles
          onTileTap={handleTileSelect}
          onSearch={topAreaTab === 'mapArea' ? handleMapAreaSearch : handleTopSearch}
          selectedTileId={selectedTemplate ? getPurposeOfCategory(selectedTemplate.category) : selectedTile?.id}
          searching={state.status === 'loading'}
          disabled={state.status === 'loading'}
          searchLabel={topAreaTab === 'mapArea' ? 'この範囲で検索' : '指定した場所と種別で検索'}
        />
      )}
      {/* (#xx) 種別未選択のエラーは
          検索ボタンの直下にそのまま表示する（role="alert"）。改行は whitespace-pre-line で保持 */}
      {state.errorKind === 'category' && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 mt-2">
          <span className="text-red-600 text-sm font-medium whitespace-pre-line">
            ⚠️ {state.error}
          </span>
        </div>
      )}
      {/* 検索の失敗・検証エラー（場所未設定・種別未選択以外）もその場表示にする:
          検索ボタンの直下に常駐し、直らない限り残る（上部バナーは廃止）。
          場所未設定は上の QuickTopPlaceInput 内、種別未選択は上のcategoryエラーが担当 */}
      {state.status === 'error' && state.error &&
        state.errorKind !== 'location' && state.errorKind !== 'category' && (
        <OperationNotice kind="error" className="bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 mt-2">
          <span className="text-red-600 text-sm font-medium whitespace-pre-line">
            ⚠️ {state.errorType ? `${ERROR_LABELS[state.errorType] || state.errorType}: ` : ''}{state.error}
          </span>
          {state.errorSuggestion && (
            <p className="text-xs text-red-500 mt-1">
              → {state.errorSuggestion}
            </p>
          )}
        </OperationNotice>
      )}
    </section>
  )
}

/**
 * AreaCard が何かを描画するか（確定場所の表示、または範囲の警告）。
 */
function areaCardHasContent(state, liveBounds) {
  const { bbox, bboxSource } = state
  const confirmed = !!(bbox && isValidBbox(bbox) &&
    (bboxSource === 'geocode' || bboxSource === 'municipality'))
  const isLive = !!liveBounds
  const shown = confirmed ? bbox : (isLive ? liveBounds : bbox)
  const info = shown ? checkBboxSize(shown) : null
  return confirmed || Boolean(info && info.message)
}

/**
 * 検索範囲カード（「どの街・エリアで探す？」セクション内・地図モード）
 * - (#xx) 確定場所（bboxSource: geocode/municipality）が設定済みなら、
 *   確定場所の名前を「検索範囲」として表示（検索はこの範囲で実行される）
 * - 未確定なら地図の表示範囲そのままで、追加の座標・説明文は表示しない
 *   （地図自体が表示範囲を示し、タブ名で意図が伝わるため）
 * - 地図が未準備（非表示など）の場合は前回検索範囲にフォールバック
 * - 範囲が大きすぎる場合は警告
 * - 何も表示するものがない（未確定・警告なし）場合は null を返す（空のパネル帯を残さない）
 */
function AreaCard({ state, liveBounds = null, areaName = null }) {
  const { bbox, bboxSource } = state
  const confirmed = !!(bbox && isValidBbox(bbox) &&
    (bboxSource === 'geocode' || bboxSource === 'municipality'))
  const isLive = !!liveBounds
  const shown = confirmed ? bbox : (isLive ? liveBounds : bbox)
  const info = shown ? checkBboxSize(shown) : null
  if (!areaCardHasContent(state, liveBounds)) return null
  return (
    <div className="space-y-0.5">
      {confirmed && (
        <>
          <span className="text-sm text-slate-700">
            検索範囲{areaName ? `: ${areaName}` : ''}
          </span>
          <span className="block text-[11px] text-slate-500">
            確定した場所の範囲で検索されます。
          </span>
        </>
      )}
      {info && info.message && (
        <span className={`block text-[11px] ${info.tooLarge ? 'text-red-600' : 'text-amber-600'}`}>
          {info.message}
        </span>
      )}
    </div>
  )
}
