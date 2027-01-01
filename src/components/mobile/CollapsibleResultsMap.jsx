import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import MobileResultsMap from './MobileResultsMap'
import MemoIcon from './MemoIcon'
import { boundsToBbox } from '../../utils/searchBbox'

/**
 * (抽出) 折りたたみ式の結果マップ（検索結果画面・まちメモ帳一覧画面で共用）
 *
 * MobileListTab のローカルコンポーネントとして実装していたものを、
 * まちメモ帳の一覧画面でも同じ地図（MobileResultsMap）を使えるように
 * 共有コンポーネントとして抽出した。
 *
 * 初期状態は initiallyOpen で決める（既定は折りたたみ・地図非表示。
 * バリアフリー側は initiallyOpen を true にして初期「開く」）。
 * 見出しボタン「地図を表示／地図を隠す」で開閉する。ただし
 * showWindowControls のときは、開いている間の閉じる操作は ✕ ボタンに
 * 集約する（見出しはボタンにせず、「地図を隠す」は出さない）。折りたたんでいる間は
 * MobileResultsMap をマウントしない（地図を生成しない）。展開すると地図が
 * 新規マウントされ、ピン範囲にfitBoundsされる（地図の高さ設定は
 * MobileResultsMap 内で従来どおり維持される）。
 *
 * - 地図上のピンや線を選ぶと onMarkerClick(result) を呼び出し、対応するカードへ移動する。
 *   最大化中はまず最大化を解除してから呼ぶ（ピンタップで最大化が解除され、
 *   カードが選択・表示される。検索結果・メモ帳マップの共通挙動・2026-12-17）。
 *
 * - title: 見出しテキスト（折りたたみトグルボタンに使用）。表示中のパネルの
 *   見出し（🗺️ タイトル）はユーザー依頼（2026-12-17）により削除済み。
 *   showWindowControls のパネルにも見出しは出ない。
 * - results / bbox: 検索結果の絞り込み後のデータやメモ帳のデータを渡せる。
 * - onResearchArea: 任意のコールバック（bbox を引数で受け取る）。渡されている場合
 *   だけ、地図が開いている間に地図エリアの上部中央に「このエリアで再検索」ボタンを
 *   表示する。クリック時は地図の表示範囲（map.getBounds()）を boundsToBbox() で
 *   {south, west, north, east} に変換して onResearchArea(bbox) を呼ぶ（変換結果が
 *   null＝縮退範囲の場合は何もしない）。渡されていなければ何も表示しない
 *   （メモ帳マップ・公開マップの利用箇所は従来どおり）。
 *
 * 折りたたみ状態はこのコンポーネントのローカルstateに置く。親のフック構成
 * （早期returnとuseMemoの順序）を変えずに済むため、切替によるフック数の
 * 変化で React がエラーを出すのを避ける。
 */
// (修正) keyOf の既定はモジュールレベルの安定した関数にする。デフォルト引数で
// 毎レンダー新しい関数を作ると、MobileResultsMap の applyData（useCallback の
// 依存に keyOf を含む）の同一性が変わり、選択変更などの再レンダーたびに applyData が
// 再実行されて結果範囲への fitBounds が走り直す（ピンタップのカメラ固定ガードを
// すり抜けてズームが戻る不具合の原因）。MobileResultsMap 側の DEFAULT_KEY_OF と同一。
const DEFAULT_KEY_OF = (r) => `${r.type}/${r.id}`

export default function CollapsibleResultsMap({
  kind = 'poi',
  initiallyOpen = false,
  // false のときは折りたたみ不可（常時表示・「地図を隠す」を出さない）
  collapsible = true,
  onMarkerClick = null,
  selection = null,
  title = '検索結果マップ',
  onRequestClose = null,
  panelClassName = 'bg-white border border-slate-200 rounded-xl',
  results = null,
  fitPoiDensity,
  bbox = null,
  heightStorageKey = null,
  showWindowControls = false,
  overlayWindowControls = false,
  mapOverlay = null,
  headerStart = null,
  // (Issue #76) 選択用キーの関数。複数冊子で同一施設を登録した場合、
  // bookId を含む複合キー（例: 'default/node/123'）を渡すことで選択を区別する
  keyOf = DEFAULT_KEY_OF,
  // (このエリアで再検索) 地図の表示範囲の bbox を受け取るコールバック
  onResearchArea = null,
  // 地図の初期表示時と moveend 時に [経度, 緯度] を通知する。
  onViewportChange = null,
  // (検索の中心マーカー) 距離計算の基準点 {lat, lon}。props で明示的に渡す（グローバル
  // state の bbox から暗黙に読まない）。null ならマーカーを出さない。メモ帳マップ・
  // 公開マップは渡さないのでマーカーが表示されない。
  center = null,
  searchArea = null,
  // (公開マップ重ね表示A) true のときパネルを高さ100%の flex column にし、
  // 地図がパネル全体を満たすようにする（重ね表示用のコンテナで使う）
  fillHeight = false,
  // (公開マップ重ね表示B) true のとき、選択されたピンが地図範囲内なら
  // カメラを動かさない（範囲外なら中心へパンする）
  panSelectionOnlyWhenOffscreen = false,
  // (bf-way-bundle) 選択と合わせて強調する feature キーの配列（束ねカードの
  // 構成ウェイ）。MobileResultsMap の highlightKeys としてそのまま渡す。
  highlightKeys = null,
  // (公開マップ初期表示) MobileResultsMap の初期カメラの切り替え。true のとき
  // マップ生成時に results のデータ範囲へフィットし、範囲が取れない間は
  // 日本全体（[138, 36] zoom 4）を表示する。false（既定）は従来の大阪初期表示
  // （DEFAULT_CENTER）。公開スクラップマップだけで true を渡し、大阪の一瞬の
  // 表示を防ぐ（ユーザー依頼 2026-12-18）。検索結果・メモ帳等は従来どおり。
  fitInitialResults = false,
}) {
  const [visible, setVisible] = useState(collapsible ? initiallyOpen : true)
  const [maximized, setMaximized] = useState(false)
  // (このエリアで再検索) 地図インスタンス（onMapReady 経由で保持。地図が作り
  // 直されたら ref も更新される: 生成時に map、破棄時に null）
  const mapRef = useRef(null)
  const viewportCallbackRef = useRef(onViewportChange)
  viewportCallbackRef.current = onViewportChange
  const viewportCleanupRef = useRef(null)
  const handleMapReady = useCallback((map) => {
    viewportCleanupRef.current?.()
    viewportCleanupRef.current = null
    mapRef.current = map
    if (!map) return
    const notifyCenter = () => {
      const center = map.getCenter()
      // 第2引数に現在のズームも渡す（引き継げる呼び出し側は使う。後方互換のため省略可）
      viewportCallbackRef.current?.([center.lng, center.lat], map.getZoom())
    }
    map.on('moveend', notifyCenter)
    viewportCleanupRef.current = () => map.off('moveend', notifyCenter)
    notifyCenter()
  }, [])
  // (ピンタップで最大化解除) 最大化中はピンタップしても背面のカードが
  // ポータル（fixed inset-0）に覆れて見えないため、まず最大化を解除してから
  // 親のコールバック（カードの選択・スクロール）を呼ぶ。検索結果・メモ帳マップ
  // など showWindowControls の画面すべてに共通の部品で提供する（画面ごとに
  // 別実装にしない）。最大化していないときは setMaximized(false) は no-op。
  const markerClickRef = useRef(onMarkerClick)
  markerClickRef.current = onMarkerClick
  const handleMarkerClick = useCallback((result) => {
    setMaximized(false)
    markerClickRef.current?.(result)
  }, [])
  const handleResearchArea = () => {
    const map = mapRef.current
    if (!map || !onResearchArea) return
    // 地図の表示範囲を {south, west, north, east} に変換（縮退範囲なら null）
    const bbox = boundsToBbox(map.getBounds())
    if (!bbox) return
    onResearchArea(bbox)
  }
  useEffect(() => {
    if (!maximized) return
    const onKey = (e) => { if (e.key === 'Escape') setMaximized(false) }
    window.addEventListener('keydown', onKey)
    // 最大化中は背面のスクロールを止める
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
    }
  }, [maximized])
  useEffect(() => {
    if (selection?.geometry || (Number.isFinite(selection?.lon) && Number.isFinite(selection?.lat))) {
      setVisible(true)
    }
  }, [selection])
  const windowControls = showWindowControls && visible && (
          <>
            <button
              type="button"
              onClick={() => setMaximized((m) => !m)}
              aria-label={maximized ? '地図を元の大きさに戻す' : '地図を最大化'}
              title={maximized ? '元の大きさに戻す' : '最大化'}
              className="grid h-11 w-11 shrink-0 place-items-center text-slate-600 hover:bg-slate-100"
            >
              {maximized ? (
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <rect x="8" y="8" width="12" height="12" />
                  <path d="M4 16V6a2 2 0 0 1 2-2h10" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <rect x="5" y="5" width="14" height="14" />
                </svg>
              )}
            </button>
            <button
              type="button"
              onClick={() => { setMaximized(false); if (onRequestClose) onRequestClose(); else setVisible(false) }}
              aria-label="地図を閉じる"
              title="閉じる"
              className="grid h-11 w-11 shrink-0 place-items-center text-slate-600 hover:bg-red-500 hover:text-white"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </>
  )
  const panel = (
    <div className={maximized
      ? 'results-map-panel bg-white border border-slate-200 overflow-hidden fixed inset-0 z-50 flex flex-col'
      : `results-map-panel ${panelClassName} overflow-hidden${fillHeight ? ' h-full flex flex-col' : ''}`}>
      {(!overlayWindowControls || headerStart || (collapsible && !visible)) && <div className="flex items-center justify-end shrink-0">
        {headerStart ?? ((!collapsible || showWindowControls) && visible ? (
          // (見出し削除) 最大化中などの「🗺️ タイトル」見出しは不要なため
          // 削除した（ユーザー依頼 2026-12-17）。右端のボタン配置を維持する
          // ための空スペーサーだけを残す。公開マップの見出し行は従来どおり
          // CSS（publicMapLayout.css）で非表示。
          <div className="flex-1 min-h-[44px]" aria-hidden="true" />
        ) : (
          <button
            type="button"
            onClick={() => { setVisible((v) => !v); setMaximized(false) }}
            aria-expanded={visible}
            className="flex-1 min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-sm font-medium text-slate-700"
          >
            <span className="flex items-center gap-1.5"><MemoIcon name="map" />{title}</span>
            <span className="shrink-0 text-xs text-slate-500">{visible ? '地図を隠す' : '地図を表示'}</span>
          </button>
        ))}
        {!overlayWindowControls && windowControls}
      </div>}
      {visible && (
        <div className={`results-map-body relative ${maximized || fillHeight ? 'flex-1 min-h-0' : undefined}`}>
          <MobileResultsMap
            kind={kind}
            onMarkerClick={handleMarkerClick}
            selection={selection}
            results={results}
            fitPoiDensity={fitPoiDensity}
            bbox={bbox}
            heightStorageKey={heightStorageKey}
            fillHeight={maximized || fillHeight}
            keyOf={keyOf}
            // (公開マップ重ね表示B) 選択追随のカメラ移動方針
            panSelectionOnlyWhenOffscreen={panSelectionOnlyWhenOffscreen}
            // (bf-way-bundle) 束ねウェイの線強調（選択と併せてハイライト）
            highlightKeys={highlightKeys}
            // (公開マップ初期表示) 初期カメラをデータ範囲／日本全体にする
            fitInitialResults={fitInitialResults}
            // (このエリアで再検索) ボタン用の地図インスタンスを保持
            onMapReady={handleMapReady}
            // (検索の中心マーカー) 距離計算の基準点を渡す（渡さないとマーカーは出ない）
            center={center}
            searchArea={searchArea}
          />
          {mapOverlay}
          {overlayWindowControls && showWindowControls && (
            <div className="absolute right-2 top-2 z-10 flex overflow-hidden rounded-lg border border-slate-200 bg-white shadow-md">
              {windowControls}
            </div>
          )}
          {onResearchArea && (
            <button
              type="button"
              onClick={handleResearchArea}
              className="absolute left-1/2 top-2 -translate-x-1/2 bg-white border border-slate-200 shadow rounded-md px-4 py-2 text-sm"
            >
              このエリアで再検索
            </button>
          )}
        </div>
      )}
    </div>
  )
  // 最大化時は body 直下へポータルする。祖先の container-type: size が作る
  // レイアウト包含に fixed が閉じ込められると、ページのスクロール位置に
  // よって見出し（戻す・閉じるボタン）が画面外に出て戻れなくなるため。
  return maximized ? createPortal(panel, document.body) : panel
}
