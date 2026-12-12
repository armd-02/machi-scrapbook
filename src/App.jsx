import React, { useEffect, useRef } from 'react'
import { AppContext } from './context/AppContext'
import { decodeURLToState, normalizeScreen } from './utils/urlState'
import { useIsMobile } from './hooks/useIsMobile'
import MobileShell from './components/mobile/MobileShell'
import PcShell from './components/mobile/PcShell'
import { BatchMatchProvider } from './context/BatchMatchContext.jsx'
import { appReducer, createInitialState } from './state/appReducer'
import { sweepUnsentLocalFacilities } from './utils/guildIntake'
import { sweepGuildResolutions } from './utils/guildResolve'
import { runMemochoPresenceCheck } from './utils/memochoPresence'
import { deriveAchievements } from './utils/achievements'
import { getMemochoStoreItems } from './hooks/useMemocho'
import { loadScrapbooks } from './utils/scrapbooks'

/**
 * (#72) レイアウト切替: ビューポート幅ベース（useIsMobile = matchMedia）
 *
 * - モバイル（<1024px）: MobileShellがビューポート全体を占有する。
 *   従来どおり（4タブ: 検索/一覧/メモ帳/その他）。
 * - PC（>=1024px）: 専用シェル（PcShell）で2ペインレイアウト。
 *   画面いっぱいにヘッダー・ステータス・下フッターを表示し、中央 main
 *   領域は左ペイン（幅600px）＝「検索」、右ペイン（残り幅）＝「一覧」
 *   または「メモ帳」。下フッターの選択で右ペインの内容が切替し、
 *   「その他」選択時は左ペインが消えて「その他」が全幅になる。
 *   旧PCの並列レイアウト（検索フォーム+結果リスト）は廃止のままで、
 *   その構成は「左ペイン=検索 / 右ペイン=一覧」として復活した。
 *
 * PCでもモバイルと同一のコンポーネント・ロジック（MobileSearchTab・
 * MobileListTab・MemochoSection・MobileOtherTab 等）を再利用するため:
 * - 初期表示は左ペインが一般トップ（QuickTop）、右ペインがメモ帳。
 *   検索が成功すると右ペインが自動的に「一覧」へ切替される。
 * - バリアフリー検索・CSV一括照合・CSVダウンロードは「その他」からアクセスできる。
 *
 * 幅が1024pxをまたぐと matchMedia のイベントで再レンダされ、
 * レイアウトが追従する。
 */
function App() {
  const [state, dispatch] = React.useReducer(appReducer, createInitialState())
  const isMobile = useIsMobile()

  // URLから状態を復元
  const restoredRef = useRef(false)
  useEffect(() => {
    if (restoredRef.current) return
    restoredRef.current = true
    const urlState = decodeURLToState(window.location.search)
    if (urlState) {
      // (#80) 画面（view パラメータ）を復元。
      // 検索条件は共有URL専用だったため復元しない（共有機能撤去）。
      if (urlState.screen) dispatch({ type: 'SET_SCREEN', payload: urlState.screen })
    }
  }, [dispatch])

  // (Issue #77) ローカル施設のギルド送信（匿名受付・無言）: 起動時（メモ帳データ読み込み後）に
  // 送信記録のないローカル施設をまとめて送信を試みる。失敗は未送信のまま次回の起動で再試行する
  const intakeSweptRef = useRef(false)
  useEffect(() => {
    if (intakeSweptRef.current) return
    intakeSweptRef.current = true
    void sweepUnsentLocalFacilities()
  }, [])

  // (Issue #77 第3段階-1) ギルド結果照会: 起動時に1回、確定済みの「UUID → OSM ID」
  // 対応をローカル施設の付け替え（移行）に使う。送信スイープとは独立。
  // 失敗してもアプリの起動を妨げない（catch で握りつぶす）
  const resolveSweptRef = useRef(false)
  useEffect(() => {
    if (resolveSweptRef.current) return
    resolveSweptRef.current = true
    void sweepGuildResolutions().catch(() => {})
  }, [])

  // 実績の遡及判定: 起動時に一度、既存のメモ・冊子データから解放済みの実績を
  // 補完する（変更操作側の共通経路でも判定されるが、操作を挟まない既存データの
  // 遡及はここで一度走る。失敗してもアプリの起動を妨げない）
  const achievementsSweptRef = useRef(false)
  useEffect(() => {
    if (achievementsSweptRef.current) return
    achievementsSweptRef.current = true
    try {
      deriveAchievements({ memoItems: getMemochoStoreItems(), books: loadScrapbooks() })
    } catch {
      // 実績判定の失敗は無視
    }
  }, [])

  // OSM側で消えた施設の検知: 起動時に一度、メモ帳のOSM施設（node/way/relation）が
  // まだ存在するか Overpass（armd-01）の ID 一括クエリでまとめて確認する。
  // 確認間隔（1日）と件数上限（200件）は memochoPresence 側で制御し、
  // 失敗時は静かに諦める（チェック時刻を記録しないため次回起動で再試行）
  const presenceSweptRef = useRef(false)
  useEffect(() => {
    if (presenceSweptRef.current) return
    presenceSweptRef.current = true
    void runMemochoPresenceCheck().catch(() => {})
  }, [])

  // (#80) 画面 ↔ URL同期（ブックマーク・戻る／進む対応）
  //
  // state.screen が変更されると、現在URLの view パラメータを更新して
  // pushState する（履歴エントリが追加され、戻る／進むで画面を行き来できる）。
  // URLの検索条件パラメータはセッション中に書き換えられないため、view だけを更新してその他はそのまま残す。
  //
  // 例外: 現在URLの view が state.screen と既に見合っている場合は push しない。
  // 戻る／進む（popstate）で画面が変わった場合はURLが既に正しい位置にある
  // ため、ここで push すると履歴が汚染される（forward が壊れる）。
  const lastScreenRef = useRef(null)
  const firstRunRef = useRef(true)
  useEffect(() => {
    // マウント時の初回実行は push しない。復元エフェクト（上方・先に実行される）が
    // dispatch した画面への再レンダリングで state.screen が更新され、このエフェクトが
    // 再実行される。初回に push すると復元前の古い state（'top'）をURLに書き戻し、
    // 履歴に重複エントリが混入するため、初回は状態の記録だけで済ます。
    if (firstRunRef.current) {
      firstRunRef.current = false
      lastScreenRef.current = state.screen
      return
    }
    const params = new URLSearchParams(window.location.search)
    const current = normalizeScreen(params.get('view')) || 'top'
    // URLとstateが既に見合っていれば push しない（popstate 由来の変更では
    // URLが既に正しい位置にあり、ここで push すると履歴が汚染される）
    if (lastScreenRef.current === state.screen || current === state.screen) {
      lastScreenRef.current = state.screen
      return
    }
    lastScreenRef.current = state.screen
    if (state.screen === 'top') params.delete('view')
    else params.set('view', state.screen)
    const qs = params.toString()
    const url = window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash
    window.history.pushState({ screen: state.screen }, '', url)
  }, [state.screen])

  // (#80) 戻る／進む（popstate）: URLの view パラメータから画面を復元する。
  // 検索条件パラメータはエントリ間で共通（セッション中にURLへ書き込まない）
  // なので、ここでは画面のみを適用する。
  useEffect(() => {
    const onPop = () => {
      // view パラメータの省略＝既定のトップ画面
      const s = normalizeScreen(new URLSearchParams(window.location.search).get('view')) || 'top'
      if (s !== state.screen) dispatch({ type: 'SET_SCREEN', payload: s })
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [state.screen, dispatch])

  const contextValue = { state, dispatch }
  if (isMobile) {
    // モバイル: 従来どおり MobileShell がビューポート全体を占有
    return (
      <AppContext.Provider value={contextValue}>
        <BatchMatchProvider>
          <MobileShell />
        </BatchMatchProvider>
      </AppContext.Provider>
    )
  }
  // PC（幅 >= 1024px）: 2ペインレイアウト（左:検索 / 右:一覧・メモ帳）
  return (
    <AppContext.Provider value={contextValue}>
      <BatchMatchProvider>
        <PcShell />
      </BatchMatchProvider>
    </AppContext.Provider>
  )
}

export default App
