import React, { useState, useEffect, useRef } from 'react'
import { useApp } from '../../context/AppContext'
import { getMapInstance } from '../../hooks/useMapRef'
import StatusBanner from '../StatusBanner'
import MobileBottomNav from './MobileBottomNav'
import MobileSearchTab from './MobileSearchTab'
import MobileListTab from './MobileListTab'
import MobileOtherTab from './MobileOtherTab'
import MemochoSection from './MemochoSection'
import MobileFacilityDetail from './MobileFacilityDetail'
import AppHeader from '../AppHeader'

/**
 * (#59) モバイルシェル
 *
 * - 上部: ヘッダー + StatusBanner（検索/一覧/その他タブで共通表示。
 *   まちメモ帳タブ表示中は出さない。状態は保持されるため、他のタブへ
 *   戻ると再び表示される）
 * - 中央: 4タブ（検索/一覧/メモ帳/その他）。非活性タブは hidden で
 *   アンマウントしないため、検索条件・フィルタ状態がタブ切替をまたいで保持される。
 *   (#60) MapLibre マップは検索タブ内に常設（地図モード時に表示、
 *   (#63) 自治体モードでは hidden で非表示。トップ⇄フォーム切替では再マウントしない）
 * - 下部: 下部ナビゲーション（4タブ）
 * - 施設詳細: ボトムシート（オーバーレイ。主ナビのタブではない）
 *
 * 検索完了時は結果（一覧）タブへ、エラー時は検索タブへ自動切替する。
 *
 * ごみ箱（memochoView='trash'）: ヘッダーメニューの「ごみ箱」で reducer の
 * memochoView が 'trash' になるとメモ帳タブへ自動切替し、MemochoSection が
 * ごみ箱ビューを表示する。メモ帳タブを離れると 'list' にリセットされる。
 */
export default function MobileShell() {
  const { state, dispatch } = useApp()
  const [tab, setTab] = useState('search')
  const [detail, setDetail] = useState(null) // { result, origin }

  // (#80) 画面 ↔ state.screen 同期（ブックマーク・URL連動）
  // ローカル（tab）の射影と state.screen を一致させる。
  // 双方向を別々の effect で行うと、片方の変更が相手に届く前の古い値で
  // 逆向きの同期が走り、値が往復して無限ループになる（screenUrl テストの
  // ハングで判明）。単一の effect で「直前に一致していた値」
  // （lastScreenRef）と比べ、変わった側に合わせて片方向だけ同期する。
  const lastScreenRef = useRef(state.screen)
  useEffect(() => {
    const s = tab === 'search' ? 'top'
      : tab === 'list' ? 'list'
      : tab === 'memo' ? 'memo'
      : 'other'
    if (s === state.screen) {
      lastScreenRef.current = s
      return
    }
    if (state.screen !== lastScreenRef.current) {
      // 外部の画面変更（URL復元・戻る／進む）→ ローカルへ反映
      lastScreenRef.current = state.screen
      if (state.screen === 'top') {
        if (tab !== 'search') setTab('search')
      } else if (tab !== state.screen) {
        // 'list' | 'memo' | 'other' はタブIDと同名
        setTab(state.screen)
      }
    } else {
      // ローカルの画面変更 → state.screen へ反映
      lastScreenRef.current = s
      dispatch({ type: 'SET_SCREEN', payload: s })
    }
  }, [tab, state.screen, dispatch])

  // 検索完了（loading → success/error）でタブを自動切替。
  // 検索の種類によらず、成功時は常に「一覧」タブ、エラー時は「検索」タブへ。
  const prevStatusRef = useRef(state.status)
  useEffect(() => {
    const prev = prevStatusRef.current
    prevStatusRef.current = state.status
    if (prev !== 'loading' || state.status === prev) return
    setTab(state.status === 'success' ? 'list' : 'search')
  }, [state.status])

  // 検索タブに戻ったとき: 地図の表示領域が0だったMapLibreを resize() で修正
  // （検索タブは hidden のままアンマウントされないため、戻った瞬間にサイズが古い）
  // (#60) MapLibreのresize()（旧LeafletのinvalidateSize()相当）
  useEffect(() => {
    if (tab !== 'search') return
    const map = getMapInstance()
    if (map && typeof map.resize === 'function') map.resize()
  }, [tab])

  // ごみ箱ビュー（memochoView='trash'）が設定されるとメモ帳タブへ自動切替する
  useEffect(() => {
    if (state.memochoView === 'trash') setTab('memo')
  }, [state.memochoView])

  // メモ帳タブを離れたらごみ箱ビューを通常一覧（'list'）にリセットする。
  // 次にもも帳タブを開いたとき、前回のごみ箱ビューを引き継がないようにするため
  useEffect(() => {
    if (tab !== 'memo' && state.memochoView === 'trash') {
      dispatch({ type: 'SET_MEMOCHO_VIEW', payload: 'list' })
    }
  }, [tab, state.memochoView, dispatch])

  const openDetail = (result, origin) => setDetail({ result, origin })
  const closeDetail = () => setDetail(null)

  // (スクラップブックの＋ 追加2択) MemochoSection の「検索して追加」:
  // 検索タブへ切り替え、検索マップ（共有インスタンス）をスクラップブック地図の
  // 現在中心へ移動する（ズームはそのまま）。検索は自動実行しない。
  // 表示領域が0の間の easeTo でも中心は更新され、検索タブ復帰時の resize
  // エフェクト（上の tab === 'search' の effect）でサイズが追従する。
  const handleAddBySearch = (context) => {
    setTab('search')
    const center = context?.center
    if (!Array.isArray(center) || center.length !== 2) return
    const map = getMapInstance()
    if (map && typeof map.easeTo === 'function') map.easeTo({ center })
  }

  const selectTab = (id) => {
    if (detail) setDetail(null)
    // 未検索（status='idle'）で「一覧」を開こうとしたら、行き止まりの
    // 空画面ではなく検索タブへ転送する。検索済み（0件を含む）は通常どおり
    // 一覧タブを表示する（0件は検索結果そのもののため）。
    setTab(id === 'list' && state.status === 'idle' ? 'search' : id)
  }

  // URL復元・戻る/進む等で外部から一覧タブが指定された場合も、未検索なら
  // 検索タブへ戻す（selectTab を通らない経路の担保）。
  useEffect(() => {
    if (tab === 'list' && state.status === 'idle') setTab('search')
  }, [tab, state.status])

  // ヘッダーのタイトルボタン: どこから押しても一般向けトップ（searchタブ）へ戻す。
  // 詳細シートが開いていれば閉じる（selectTab と同じ挙動）
  const goTop = () => {
    selectTab('search')
  }

  // 非活性タブは hidden 属性で隠す（アンマウントしない＝状態保持）。
  // Tailwindの hidden クラスではなく HTML hidden 属性を使うことで、
  // アクセシビリティツリー（およびテストクエリ）からも除外される。
  const panelProps = (id) => (tab === id ? {} : { hidden: true })

  return (
    <div className="flex flex-col h-dvh scrapbook-bg text-slate-800 relative">
      {/* (#76) 共通ヘッダー: アイコン＋タイトル（押下でトップへ）＋ハンバーガーメニュー */}
      <AppHeader onGoTop={goTop} menuMode={tab === 'other' ? null : tab === 'memo' ? 'memo' : 'search'} />

      {/* まちメモ帳タブ表示中は StatusBanner を出さない */}
      {tab !== 'memo' && <StatusBanner />}

      <main className="flex-1 min-h-0 relative">
        <div className="absolute inset-0" {...panelProps('search')}>
          <MobileSearchTab
            onViewResults={() => setTab('list')}
            onMarkerClick={(r) => openDetail(r, 'map')}
          />
        </div>
        <div className="absolute inset-0" {...panelProps('list')}>
          <MobileListTab onOpenDetail={openDetail} />
        </div>
        <div className="absolute inset-0" {...panelProps('memo')}>
          {/* まちメモ帳: 独立タブ。
              view/onViewChange: ヘッダーメニューの「ごみ箱」と連動したサブビュー */}
          <div className="h-full overflow-y-auto">
            <MemochoSection
              view={state.memochoView}
              onViewChange={(v) => dispatch({ type: 'SET_MEMOCHO_VIEW', payload: v })}
              onAddBySearch={handleAddBySearch}
            />
          </div>
        </div>
        <div className="absolute inset-0" {...panelProps('other')}>
          <MobileOtherTab onMarkerClick={(r) => openDetail(r, 'map')} />
        </div>
      </main>

      <MobileBottomNav active={tab} onSelect={selectTab} />

      {detail && (
        <MobileFacilityDetail detail={detail} onClose={closeDetail} />
      )}
    </div>
  )
}
