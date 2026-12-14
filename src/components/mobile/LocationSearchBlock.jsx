import React from 'react'
import MunicipalitySearch from '../MunicipalitySearch'
import MapView from '../MapView'
import { QuickTopPlaceInput, QuickTopTiles } from './MobileQuickTop'
import BarrierFreeLegend from '../BarrierFreeLegend'
import PoiDescription from '../PoiDescription'
import { getPurposeOfCategory } from '../../data/categories'
import { isValidBbox } from '../../utils/searchBbox'
import { checkBboxSize } from '../../utils/geo'

/**
 * (#59) モバイル「場所の指定」ブロック（共通コンポーネント）。
 *
 * 検索タブ（MobileSearchTab）とその他タブ（MobileOtherTab）の両方で使う。
 * ブロックの範囲:
 *   - 「場所の指定」セクション: 3つのタブ（地名・施設から探す／都道府県から探す／地図で検索）とそのパネル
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
 * @param {Function|null} [props.onMarkerClick] 地図上のマーカーのクリック（詳細シート開く）
 * @param {boolean} [props.registerAsShared=true] 地図を共有インスタンスに登録するか
 * @param {boolean} [props.fetchAllMode=false] その他タブ用（2026-12-08）: 種別タイルと
 *   「指定した場所と種別で検索」ボタンを撤去し、「この場所の施設を取得」ボタンを
 *   1つ出す（確定場所のbbox内全施設を種別で絞らずに appState.results へ入れる。
 *   検索タブ側は未指定（既定）で従来表示のまま）
 */
export default function LocationSearchBlock({ loc, onMarkerClick = null, registerAsShared = true, idPrefix = 'search', fetchAllMode = false }) {
  const {
    state, dispatch,
    // 地図
    mapRef, mapBbox, mapHeight,
    // 「場所の指定」セクション
    topAreaTab, setTopAreaTab,
    placeQuery, handlePlaceQueryChange, handleGeocodePlace, handlePlaceFocus, handlePlaceBlur,
    geocoding, searchError, stationError, placeAreaSet, showHistory, unifiedSuggest, candidatesHeading, onPlaceSelect,
    handleUseCurrentLocation, locating, locationFlash,
    selectedTemplate, muniCriteria, handleMuniSectionSearch,
    // POI説明
    tappedPoi, setTappedPoi,
    // タイル・検索
    handleTileSelect, handleTopSearch, handleMapAreaSearch, handleFetchAll, selectedTile,
  } = loc

  // 地図ブロック（位置・表示範囲を保持するためマウントは維持）。
  // 表示条件: 「地図で検索」タブ（topAreaTab === 'mapArea'）が選択されている間だけ
  // 表示し、他タブ選択時は非表示。
  const mapBlock = (
    <div hidden={topAreaTab !== 'mapArea'} data-testid="map-block" className="rounded-xl overflow-hidden border border-slate-200">
      <div className="relative h-[240px]" style={mapHeight.containerStyle}>
        <MapView
          onMarkerClick={onMarkerClick}
          onMarkerTap={(result) => {
            setTappedPoi(result)
            dispatch({ type: 'SET_ACTIVE_RESULT', payload: `${result.type}/${result.id}` })
          }}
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
  )

  return (
    <>
      <section className="bg-white rounded-xl shadow-sm relative z-30" aria-label="場所の指定">
        <div role="tablist" aria-label="検索エリアの指定" className="flex gap-1">
          <button
            type="button"
            role="tab"
            id={`top-area-tab-${idPrefix}-place`}
            aria-selected={topAreaTab === 'place'}
            aria-controls={`top-area-panel-${idPrefix}-place`}
            onClick={() => setTopAreaTab('place')}
            className={`min-h-[44px] flex-1 text-[13px] rounded-lg transition-colors ${
              topAreaTab === 'place'
                ? 'bg-primary-600 text-white font-bold shadow-sm border-b-2 border-primary-800'
                : 'text-slate-500 border-b-2 border-slate-200 hover:text-slate-700'
            }`}
          >
            地名・施設から探す
          </button>
          <button
            type="button"
            role="tab"
            id={`top-area-tab-${idPrefix}-municipality`}
            aria-selected={topAreaTab === 'municipality'}
            aria-controls={`top-area-panel-${idPrefix}-municipality`}
            onClick={() => setTopAreaTab('municipality')}
            className={`min-h-[44px] flex-1 text-[13px] rounded-lg transition-colors ${
              topAreaTab === 'municipality'
                ? 'bg-primary-600 text-white font-bold shadow-sm border-b-2 border-primary-800'
                : 'text-slate-500 border-b-2 border-slate-200 hover:text-slate-700'
            }`}
          >
            都道府県から探す
          </button>
          <button
            type="button"
            role="tab"
            id={`top-area-tab-${idPrefix}-maparea`}
            aria-selected={topAreaTab === 'mapArea'}
            aria-controls={`top-area-panel-${idPrefix}-maparea`}
            onClick={() => setTopAreaTab('mapArea')}
            className={`min-h-[44px] flex-1 text-[13px] rounded-lg transition-colors ${
              topAreaTab === 'mapArea'
                ? 'bg-primary-600 text-white font-bold shadow-sm border-b-2 border-primary-800'
                : 'text-slate-500 border-b-2 border-slate-200 hover:text-slate-700'
            }`}
          >
            地図で検索
          </button>
        </div>
        {topAreaTab === 'place' && (
          <div role="tabpanel" id={`top-area-panel-${idPrefix}-place`} aria-labelledby={`top-area-tab-${idPrefix}-place`} className="p-3 space-y-3 border-t border-slate-100">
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
              floatCandidates={showHistory}
              candidatesHeading={candidatesHeading}
              onCandidateSelect={onPlaceSelect}
              onUseCurrentLocation={handleUseCurrentLocation}
              locating={locating}
              highlight={locationFlash}
            />
          </div>
        )}
        {topAreaTab === 'municipality' && (
          <div role="tabpanel" id={`top-area-panel-${idPrefix}-municipality`} aria-labelledby={`top-area-tab-${idPrefix}-municipality`} className="p-3 space-y-3 border-t border-slate-100">
            {/* 従来フォームと同一の MunicipalitySearch（モバイル変種）を内嵌 */}
            <MunicipalitySearch variant="mobile" locationOnly={Boolean(selectedTemplate)} />
            <button
              type="button"
              onClick={handleMuniSectionSearch}
              disabled={state.status === 'loading' || muniCriteria.ok !== true}
              className="w-full min-h-[44px] text-sm font-medium bg-primary-600 text-white rounded-lg disabled:opacity-50"
            >
              検索する
            </button>
          </div>
        )}
        {topAreaTab === 'mapArea' && areaCardHasContent(state, mapBbox) && (
          <div role="tabpanel" id={`top-area-panel-${idPrefix}-maparea`} aria-labelledby={`top-area-tab-${idPrefix}-maparea`} className="p-3 space-y-3 border-t border-slate-100">
            {/* フォーム側と同一の AreaCard: 確定場所・範囲警告の表示。
                ここでは検索ボタンを出さない（タイル下の「この範囲で検索」が検索実行入口） */}
            <AreaCard state={state} liveBounds={mapBbox} />
          </div>
        )}
      </section>

      {mapBlock}

      {/* POI説明枠（地図のPOIをタップしたときの詳細）。地図の下に表示する */}
      {tappedPoi && <PoiDescription tappedPoi={tappedPoi} />}

      {fetchAllMode ? (
        // (#xx) その他タブ用（2026-12-08）: 種別タイル・種別検索ボタンは出さず、
        // 「この場所の施設を取得」ボタンを1つだけ出す。確定した場所のbbox内全施設を
        // 種別で絞らず（全種別詳細対象）に appState.results に入れる（店名→座標の
        // 照合プール）。取得中/完了（件数）/失敗の表示は既存の検索ボタンと同じ流儀
        // （取得中「取得中…」・成功は StatusBanner の件数トースト・失敗はエラー表示）。
        // 場所未確定時は handleFetchAll が既存の場所未設定バリデーションで場所指定を促す
        <section className="bg-white rounded-xl p-3 shadow-sm" aria-label="施設の取得">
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
        >
        </QuickTopTiles>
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
    </>
  )
}

/**
 * AreaCard が何かを描画するか（確定場所の表示、または範囲の警告）。
 * 「地図で検索」タブのパネルはこれに基づいて描画し、空のパネル帯を残さない。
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
