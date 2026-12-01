import React, { useState, useEffect, useRef } from 'react'
import { useApp } from '../../context/AppContext'
import StatusBanner from '../StatusBanner'
import MobileBottomNav, { PC_TABS } from './MobileBottomNav'
import MobileSearchTab from './MobileSearchTab'
import MobileListTab from './MobileListTab'
import MobileOtherTab from './MobileOtherTab'
import MemochoSection from './MemochoSection'
import MobileFacilityDetail from './MobileFacilityDetail'
import AppHeader from '../AppHeader'

/**
 * (#72) PC用シェル（ビューポート幅 >= 1024px）
 *
 * 画面いっぱいの 2 ペインレイアウト。ヘッダー・StatusBanner は全幅で常時表示。
 * フッター（MobileBottomNav）は左ペインの列の底部に収まる（左列は常時表示）。
 *
 * - 左ペイン（幅600px固定）: 縦 flex 列。上に「検索」（MobileSearchTab,
 *   flex-1 / min-h-0）、下に下フッター（「検索」「メモ帳」「その他」の3タブ）。
 *   常時マウントされ、入力状態・地図の状態は保持される。
 * - 右ペイン（残り幅、画面の高さいっぱい）: 「一覧」（MobileListTab）／
 *   「メモ帳」（MemochoSection）／「その他」（MobileOtherTab）の3種類。
 *   非表示側は hidden 属性で保持（アンマウントしない）。初期表示はメモ帳。
 *   検索が成功すると自動的に「一覧」へ切替（MobileShell と同じ機構）。
 * - フッターの各ボタンは右ペインを1つに決める:
 *   「検索」→ 右ペイン='list'（一覧）、「メモ帳」→ 'memo'、「その他」→ 'other'。
 *   フッターの active は右ペインの選択に従う（'list' は「検索」が active）。
 * - 「その他」は右ペインの中で表示される（左ペインはそのまま表示される）。
 *
 * 施設詳細シート（MobileFacilityDetail）は従来どおりオーバーレイで、
 * 左ペインの地図マーカーと右ペインの一覧・メモ帳カードの両方から開ける。
 *
 * ヘッダーのタイトルボタンは左ペインを一般トップへ戻す（右ペインは保持）。
 *
 * 左ペインは常時表示されるため、地図の表示領域は左右ペイン切替で変わらない。
 * MapLibre は ResizeObserver によるサイズ追従が働くため、タブ切替時の
 * map.resize() は不要（モバイルの hidden 復帰時の resize とは異なる）。
 */
export default function PcShell() {
  const { state, dispatch } = useApp()
  // 右ペインの内容: 'list' | 'memo' | 'other'（初期: メモ帳）
  const [rightTab, setRightTab] = useState('memo')
  // 施設詳細シートの状態 { result, origin }
  const [detail, setDetail] = useState(null)
  // MobileShell と同じく、検索タブの表示（'top' | 'form'）をシェル側が持つ。
  // 右ペイン切替で左ペインの状態は保持される
  const [searchView, setSearchView] = useState('top')

  // (#80) 画面 ↔ state.screen 同期（ブックマーク・URL連動）
  //
  // PC は2ペインのため、画面値はローカル状態の射影（完全な双射ではない）:
  //   other                    → 'other'
  //   searchView = form         → 'form'
  //   rightTab = memo           → 'top'   （PCの既定トップ表示）
  //   rightTab = list           → 'list'
  // 「メモ帳画面」は PC ではトップ画面と同一の外観（右ペイン=メモ帳）なので、
  // 'memo' は 'top' のエイリアスとして扱う。URLに view=memo があった場合は
  // state.screen は 'memo' のまま（URLを書き換えない）だが、同期比較では
  // 'top' として見合うようにしている（memo→top→memo のループを避ける）。
  // 同期は単一の effect で行う。双方向を別々の effect で行うと、片方の
  // 変更が相手に届く前の古い値で逆向きの同期が走り、値が往復して無限
  // ループになる（screenUrl テストのハングで判明）。「直前に一致していた
  // 値」（lastScreenRef）と比べ、変わった側に合わせて片方向だけ同期する。
  const lastScreenRef = useRef(state.screen === 'memo' ? 'top' : state.screen)
  useEffect(() => {
    const s = rightTab === 'other' ? 'other'
      : searchView === 'form' ? 'form'
      : rightTab === 'memo' ? 'top'
      : 'list'
    const current = state.screen === 'memo' ? 'top' : state.screen
    if (s === current) {
      lastScreenRef.current = s
      return
    }
    if (current !== lastScreenRef.current) {
      // 外部の画面変更（URL復元・戻る／進む）→ ローカルへ反映。
      // 'form' 復元時は右ペインを触らない（現状の内容を保持する）。
      lastScreenRef.current = current
      if (current === 'other') {
        if (rightTab !== 'other') setRightTab('other')
        return
      }
      if (current === 'form') {
        if (searchView !== 'form') setSearchView('form')
        return
      }
      if (searchView !== 'top') setSearchView('top')
      const rt = current === 'list' ? 'list' : 'memo'
      if (rightTab !== rt) setRightTab(rt)
    } else {
      // ローカルの画面変更 → state.screen へ反映
      lastScreenRef.current = s
      dispatch({ type: 'SET_SCREEN', payload: s })
    }
  }, [rightTab, searchView, state.screen, dispatch])

  // 検索完了（loading → success）で右ペインを自動的に「一覧」へ切替。
  // エラー時は切替しない（左ペイン検索のまま、エラーはStatusBannerで表示）。
  const prevStatusRef = useRef(state.status)
  useEffect(() => {
    const prev = prevStatusRef.current
    prevStatusRef.current = state.status
    if (prev !== 'loading' || state.status === prev) return
    if (state.status === 'success') setRightTab('list')
  }, [state.status])

  // ごみ箱ビュー（memochoView='trash'）が設定されると右ペインをメモ帳へ
  // 自動切替する（MobileShell と同機構）。
  useEffect(() => {
    if (state.memochoView === 'trash') {
      setRightTab('memo')
    }
  }, [state.memochoView])

  // メモ帳を表示していない（一覧・その他）状態になると、ごみ箱ビューを
  // 通常一覧（'list'）にリセットする（MobileShell と同機構）。
  useEffect(() => {
    if (rightTab !== 'memo' && state.memochoView === 'trash') {
      dispatch({ type: 'SET_MEMOCHO_VIEW', payload: 'list' })
    }
  }, [rightTab, state.memochoView, dispatch])

  const openDetail = (result, origin) => setDetail({ result, origin })
  const closeDetail = () => setDetail(null)

  // フッターの各ボタンは右ペインを1つに決める。
  // 「検索」は右ペインを一覧に（左ペインの検索ビューは変えない）。
  const selectTab = (id) => {
    if (detail) setDetail(null)
    if (id === 'search') setRightTab('list')
    else setRightTab(id)   // 'memo' | 'other'
  }

  // ヘッダーのタイトルボタン: 左ペインを一般トップへ戻す。
  // 右ペインの内容は保持する（pcLayout テストの仕様）。そのため
  // SET_SCREEN 'top' の dispatch ではなくローカル状態を操作し、画面値は
  // 同期エフェクトの射影に委ねる（右:メモ帳なら 'top'、右:一覧なら 'list'）。
  // 詳細シートが開いていれば閉じる。
  const goTop = () => {
    if (detail) setDetail(null)
    setSearchView('top')
  }

  // フッターの active 表示: 右ペインが 'other' → 「その他」、
  // 'memo' → 「メモ帳」、'list' → 「検索」
  const active = rightTab === 'other' ? 'other' : rightTab === 'memo' ? 'memo' : 'search'

  return (
    <div className="flex flex-col h-dvh bg-slate-50 text-slate-800 relative">
      {/* (#76) 共通ヘッダー: アイコン＋タイトル（押下でトップへ）＋ハンバーガーメニュー。全幅 */}
      <AppHeader onGoTop={goTop} />

      <StatusBanner />

      <main className="flex-1 min-h-0 flex">
        {/* 左ペイン: 検索（幅600px固定）。常時表示。縦 flex 列に下フッター */}
        <div
          data-testid="pc-left-pane"
          className="w-[600px] shrink-0 min-h-0 flex flex-col border-r border-slate-200"
        >
          <div className="flex-1 min-h-0">
            <MobileSearchTab
              view={searchView}
              onViewChange={setSearchView}
              onViewResults={() => setRightTab('list')}
              onMarkerClick={(r) => openDetail(r, 'map')}
            />
          </div>
          {/* フッターは左ペインの列内に収める（PCでは3タブ: 検索/メモ帳/その他） */}
          <MobileBottomNav active={active} onSelect={selectTab} tabs={PC_TABS} />
        </div>

        {/* 右ペイン: 一覧 / メモ帳 / その他（残り幅、画面の高さいっぱい）。hidden で切替 */}
        <div
          data-testid="pc-right-pane"
          className="flex-1 min-w-0 min-h-0 relative"
        >
          <div data-testid="pc-right-list" hidden={rightTab !== 'list'} className="absolute inset-0">
            <MobileListTab onOpenDetail={openDetail} />
          </div>
          <div data-testid="pc-right-memo" hidden={rightTab !== 'memo'} className="absolute inset-0">
            <div className="h-full overflow-y-auto">
              <MemochoSection
                view={state.memochoView}
                onViewChange={(v) => dispatch({ type: 'SET_MEMOCHO_VIEW', payload: v })}
              />
            </div>
          </div>
          <div data-testid="pc-right-other" hidden={rightTab !== 'other'} className="absolute inset-0">
            <MobileOtherTab />
          </div>
        </div>
      </main>

      {detail && (
        <MobileFacilityDetail detail={detail} onClose={closeDetail} />
      )}
    </div>
  )
}
