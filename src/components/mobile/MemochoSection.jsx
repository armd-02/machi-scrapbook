import BookOptions from './BookOptions'
import { queueDeletedBookKey } from '../../utils/deletedBookKeys'
import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { BookThemePicker, NewBookDialog } from './BookThemePicker'
import { bookTheme } from '../../utils/bookThemes'
import MemoIcon from './MemoIcon'
import { createPortal } from 'react-dom'
import MobileFacilityCard from './MobileFacilityCard'
import OperationNotice, { copyPublicUrlNotice, useOperationNotice } from '../OperationNotice'
import MemochoTrash from './MemochoTrash'
import CollapsibleResultsMap from './CollapsibleResultsMap'
import LocalFacilityAddPanel from './LocalFacilityAddPanel'
import { useMemocho } from '../../hooks/useMemocho'
import { useFacilityMapSelection } from '../../hooks/useFacilityMapSelection'
import { memochoKeyOf, activeItems, MEMOCHO_BOOK_FILTER_KEY } from '../../utils/memocho'
import { captureMapImage } from '../../utils/mapCapture'
import { linkifySegments } from '../../utils/linkify'
import { cuisineFacetValues, cuisineLabelOf, normalizeCategoryFilter } from '../../utils/resultFilters'
import { DEFAULT_MEMO_FILTERS, applyMemochoFilters, isMemoFilterActive } from '../../utils/memochoFilters'
import {
  FilterInput, WifiPowerRow, CategorySelect, CuisineChips,
  RatingStarsRow, PairedFilterRow, FilterSelect, KEYWORD_LABEL
} from '../ResultFilterBar'
import { useScrapbooks } from '../../hooks/useScrapbooks'
import { normalizeBookId, DEFAULT_BOOK_ID, MAX_BOOKS } from '../../utils/scrapbooks'
import { useCmmSync } from '../../hooks/useCmmSync'
import { useCmmRestore } from '../../hooks/useCmmRestore'
import { cmmToMs, isSyncableMemo } from '../../utils/cmmSync'
import { getCmmOsmSession, startCmmOsmLogin, takeCmmOsmReturn } from '../../utils/cmmOsmSession'
import { publicMapUrl } from '../../utils/publicMapUrl'
import { loadMigrationNotices, dismissMigrationNotices } from '../../utils/migrationNotices'
import CmmSyncResultPanel from '../CmmSyncResultPanel'

/**
 * (スクラップブック 第3ピース) スクラップブックセクション
 *
 * 保存済みの施設を検索結果と同じ MobileFacilityCard で表示する。
 * 施設情報やサムネイルのタップでメモマップのピンを選択する。
 *
 * - 各カードに複数行メモ欄: 未編集中は表示モード（改行を保持して描画し、http(s)://
 *   URL を target=_blank のリンク化）、タップで編集モード（複数行 textarea）に切替、
 *   フォーカスを外すと setMemo で保存される
 * - 各カードに星5つの評価行（メモ欄の上）: 星をタップして 1〜5 を設定できる。
 *   現在の値と同じ星をタップすると 0（未評価）に解除される
 * - カードごみ箱ボタンボタンは2段階確認（1回目で「削除しますか？（ごみ箱へ移動します）」
 *   の確認_stripが出、2回目で実行）。実行すると論理削除（deletedAt を付け
 *   ごみ箱へ移動）され、通常の一覧からは消える（自動で期限切れ削除されない）
 * - ごみ箱ビュー（view='trash'）: ヘッダーメニューの「ごみ箱」から入ると
 *   MemochoTrash を代わりに描画する（復元・完全削除・ごみ箱を空にする・
 *   一覧に戻る）。view/onViewChange は App reducer の memochoView と連動する
 * - 書き出し（JSON/CSV）・読み込み・全消去は、#79 でヘッダー右端の
 *   ハンバーガーメニュー（HeaderMenu）に統一されたため、本コンポーネントには
 *   メニューボタン・ファイル入力は持たない
 *
 * - フィルタバー（スクラップブック絞り込み）: スクロール領域の先頭に初期閉のフィルタUIを置く。状態は
 *   スクラップブックローカル（本コンポーネントの useState）で、アプリ全体の
 *   resultFilters（App reducer）とは混ぜないため、検索一覧や書き出しには
 *   影響しない。絞り込みロジックは検索一覧と完全に統一されており
 *   （(共通フィルタバー) utils/resultFilters.js の applyResultFilters 等を
 *    utils/memochoFilters.js が薄いアダプタとして再利用）、以下の条件は
 *   すべて AND 結合:
 *   - キーワード（nameFilter）: 名前（name / name:ja）とメモ本文の対象にした部分一致
 *   - カテゴリ（catFilter）: 一覧と同じ facilityTypeLabel（カードに現れる施設種別ラベル）
 *   - 料理の種別（cuisine）: アイテムの tags.cuisine を cuisineFacetValues で集計
 *   - WiFi（wifi）: internet_access タグの3状態判定（wifiStatus）。あり＝'yes'、
 *     なし＝'no'。未登録（unknown）はどちらにも含めない
 *   - 電源（power）: powerSupply タグの3状態判定（powerStatus）。「あり」＝'yes' のみ
 *   - 車椅子対応（wheelchair）: しきい値型の単一選択（all / gte_partial / gte_yes）。
 *     一部対応以上＝yes/designated/limited、対応可のみ＝yes/designated。未登録は絞り込み時に除外
 *   - ★評価（rating）: rating フィールド（0＝未評価）ベース。★N以上＝rating >= N、
 *     ★5のみ＝rating === 5。未評価（0）は「すべて」にのみ該当。UIは星ボタン5つ
 *     （カードの★評価行と同じ見た目・操作: 星nを押すと★N以上、同じ星を再タップで解除）
 *   - 並び順（sortDir）: 施設名で並び替え（none | asc | desc）。既定 'none' は
 *     登録順のまま。絞り込み結果（リストとメモマップのピン）に効く
 *   - 絞り込み中は見出しの件数が「全n件中 m件を表示」になり、キーワード行の入力欄の
 *     右側に全条件を一括解除するシンボル（✕・aria-label「フィルタをクリア」）が出る
 *     （右側の固定幅スロットは常時確保されるため、表示・非表示でレイアウトがずれない）
 *
 * - スクラップブックバー（(スクラップブック) ピース2）: メモマップの上（スクロールしない
 *   固定領域）にブックの切り替え・管理バー（ScrapbookBar）を置く。
 *   - セレクトボックス「すべて」＋各ブック（デフォルト先頭）で単一選択。選択中のブックの
 *     メモだけリスト・マップに表示される（「すべて」なら全部）。従来のフィルタ条件と
 *     AND 結合して適用される。選択は localStorage（machi-memocho-book-filter）に
 *     保存され次回も維持される（stale な選択は「すべて」にフォールバック）
 *   - 本＋ボタンで冊子を作成すると自動選択する。管理フォームのテーマ・名前変更・説明文・公開設定・削除は
 *     選択中のブックが対象で「すべて」選択中は出さない。削除は2段階確認・
 *     そのブックのメモはすべて「デフォルト」へ移動。「デフォルト」は削除不可。
 *   - ごみ箱ビュー（view='trash'）にはバーを出さない
 *
 * - 「選択」でカードのごみ箱ボタンをチェックボックスに切り替える。
 *   1件以上選ぶと、一覧の上に移動先と「移動する」「削除」が表示される。
 *
 * - コンテキストメニュー＋最大化表示（(ピースO)）: カードを右クリック（PC）または
 *   長押し（モバイル、約550ms。iOS Safari は contextmenu が発火しないため）すると、
 *   その地点（画面端ではビューポート内に収まるようクランプ）に fixed ポップアップ
 *   が出る。項目は「最大化」と「登録削除」の2つ。カード内の対話要素（a, button,
 *   textarea, input, select, [role="button"]）から始まった操作では開かない。
 *   長押しで開いた直後のクリックはカードの選択処理に伝播しない。メニューの外を
 *   タップ・Escキー・スクロールで閉じる。「最大化」を選ぶとリスト画面内の
 *   オーバーレイ（fixed inset-0、背景はリスト画面と同じ slate-100、内容はスクロール
 *   可）でそのカードを大きく表示する（メモ欄の textarea は rows=12・文字サイズは
 *   大きめ。評価の星・削除の2段階確認はそのまま使える）。Escキーでも閉じる。
 *   「登録削除」を選ぶとカードの既存の2段階確認帯（ごみ箱へ移動）を表示する。
 *   最大化中にそのメモが削除されるとオーバーレイは閉じる。ごみ箱ビューでは
 *   メニューは出さない（通常の一覧のみ有効）
 */

// メモのリンクを押してもメモの編集モードに切り替えない。
const stopMemoLink = (e) => e.stopPropagation()

// (Issue #76 多冊子登録) アイテムの「選択用キー」。同一施設が複数冊子に登録
// できるため、bookId と memochoKeyOf（type/id）の複合（例: 'default/node/123'）
// で一意にする。カードの DOM id・選択状態・最大化対象・コンテキストメニュー
// すべてがこのキーで区別される。bookId 無いアイテムは normalizeBookId で
// 'default' として扱う。
const memochoItemKey = (item) => `${normalizeBookId(item.bookId)}/${memochoKeyOf(item)}`

/**
 * 表示モード用のメモ描画: 文字列を linkifySegments で分割し、
 * http:// / https:// で始まる URL を <a>（target=_blank・rel=noopener）に変換する。
 * 改行はコンテナの whitespace-pre-wrap で保持される。
 */
function renderMemoWithLinks(memo) {
  return linkifySegments(memo).map((seg, i) =>
    seg.type === 'url' ? (
      <a
        key={i}
        href={seg.value}
        target="_blank"
        rel="noopener noreferrer"
        onClick={stopMemoLink}
        className="text-primary-600 underline"
      >
        {seg.value}
      </a>
    ) : (
      <React.Fragment key={i}>{seg.value}</React.Fragment>
    )
  )
}

const EMPTY_TEXT = 'まだ登録がありません。施設のカードや詳細の「スクラップブックに追加」から登録できます。'

// (CMM同期) 最終同期時刻（RFC3339）を「2026/01/18 14:32」のようなローカル表示に変換する。
// 不正な値は null
function formatLastSyncAt(rfc) {
  const ts = cmmToMs(rfc)
  if (ts == null) return null
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

// (スクラップブックバー) 選択中のブックを localStorage に保存するキー
// (Issue #76 第2段階) 選択中のブックは localStorage（MEMOCHO_BOOK_FILTER_KEY）に
// 保存され、公開マップページの「複製する」からこのキーに直接書き込むことで、
// スクラップブック画面に指定ブックを表示して誘導する。
const BOOK_FILTER_STORAGE_KEY = MEMOCHO_BOOK_FILTER_KEY

// 地図サムネイルの生成を試行済みのキー（セッション内のみ。失敗の再試行防止）
const attemptedMapKeys = new Set()

export default function MemochoSection({ view = 'list', onViewChange }) {
  // items = 全件（アクティブ＋ごみ箱）/ active = アクティブ（deletedAt 無し）のみ
  const {
    items, active, trashItems: trashList,
    remove, trash: trashItem, trashMany, restore, emptyTrash,
    setMemo, setMapImage, setRating, moveBook, setBook,
  } = useMemocho()

  const [memoDrafts, setMemoDrafts] = useState({}) // { [key]: 編集途中のメモ }
  // (#77 第3段階-3) OSM 登録通知: 未表示の付け替え記録。開いた時に読み込み、
  // 閉じたらストアから破棄して再表示しない
  const [migrationNotices, setMigrationNotices] = useState(() => loadMigrationNotices())
  const dismissMigrationBanner = useCallback(() => {
    dismissMigrationNotices()
    setMigrationNotices([])
  }, [])
  // (スクラップブック絞り込み) フィルタ状態はスクラップブックローカル。
  // アプリ全体の resultFilters（App reducer）とは混ぜない（検索一覧・書き出しに影響しない）
  const [memoFilters, setMemoFilters] = useState(DEFAULT_MEMO_FILTERS)
  const listRef = useRef(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const selectedCategoryLabels = normalizeCategoryFilter(memoFilters.catFilter) || []
  const filterSummary = [
    memoFilters.nameFilter && `キーワード「${memoFilters.nameFilter}」`,
    memoFilters.wifi !== 'all' && 'Wi-Fi',
    memoFilters.power !== 'all' && '電源',
    memoFilters.wheelchair !== 'all' && '車椅子',
    /^(gte[1-4]|eq5)$/.test(memoFilters.rating) && `★${memoFilters.rating.slice(-1)}以上`,
    selectedCategoryLabels.length > 0 && `種別: ${selectedCategoryLabels.join('、')}`,
    memoFilters.cuisine && `料理: ${cuisineLabelOf(memoFilters.cuisine)}`,
  ].filter(Boolean).join('・')

  // (#77 第1段階-2) ローカル施設追加フローの開閉状態
  const [addLocalOpen, setAddLocalOpen] = useState(false)
  // (#77 第1段階-2) 「追加しました」通知（約3秒で自動消滅。一覧タブのトーストと同パターン）
  const [addToast, setAddToast] = useOperationNotice()

  // (スクラップブック) ブック管理（モジュールレベルストア・他コンポーネントと共有）
  const { books, create: createBook, rename: renameBook, remove: removeBook, setPublic: setBookPublic, setDescription: setBookDescription, setTheme: setBookTheme } = useScrapbooks()

  const cmmSync = useCmmSync()
  // (Issue #75) 公開冊子の復元（読み取り専用）。認証復帰時、種別が 'restore' なら
  // 通常同期（runSync）をせず復元だけを実行する
  const cmmRestore = useCmmRestore()
  const [loginError, setLoginError] = useState(null)
  const [completingLogin, setCompletingLogin] = useState(false)
  // (U4) 「公開地図へ反映」前の確認パネルを表示するか
  const [showSyncConfirm, setShowSyncConfirm] = useState(false)
  // (V5) 「公開を取り下げる」前の確認パネルを表示するか
  const [showTakedownConfirm, setShowTakedownConfirm] = useState(false)
  // (U5) 非公開への切り替えで、その冊子に cmmId を持つメモ（同期済み）が1件以上あるとき
  // 取り下げの確認ダイアログを出す（{ bookName, count }）。出さないときは null
  const [privateTakedownPrompt, setPrivateTakedownPrompt] = useState(null)
  // (U5 逆向き) 公開への切り替えで、その冊子にメモが1件以上あるとき
  // サーバーへ反映（同期）するかの確認ダイアログを出す（{ bookName, count }）。出さないときは null
  const [publicSyncPrompt, setPublicSyncPrompt] = useState(null)

  useEffect(() => {
    const returned = takeCmmOsmReturn()
    if (!returned) return
    setCompletingLogin(true)
    returned.then(async ({ session, error, purpose }) => {
      if (error) {
        setLoginError(error.message)
      } else if (purpose === 'restore') {
        // (Issue #75) 復元だけを実行（通常同期は行わない。CMM への書き込みなし）
        await cmmRestore.runRestore(session)
      } else {
        await cmmSync.runSync(session)
      }
    }).finally(() => setCompletingLogin(false))
  }, [cmmSync.runSync, cmmRestore.runRestore])

  // (バックグラウンド同期) 初回マウント時（アプリ起動時）に、ログイン済み
  // （保存された認証トークン＝セッションがある）なら、既存の同期経路
  // （syncMemos）で静かに1回同期する。成功しても結果パネルを出さず、失敗しても
  // エラーを表示しない（次回手動同期で分かる）。最終同期時刻は更新される。
  // 未ログイン時は何もしない（ログイン画面へは飛ばさない）。実行中の重複は
  // useCmmSync 側で防ぐ（手動同期中はここが呼ばれても無視される）。
  const backgroundSyncStartedRef = useRef(false)
  useEffect(() => {
    if (backgroundSyncStartedRef.current) return
    backgroundSyncStartedRef.current = true
    const session = getCmmOsmSession()
    if (!session) return
    cmmSync.runSync(session, { silent: true })
  }, [cmmSync.runSync])

  // (U4) 実際の同期実行（従来どおりの認証→同期フロー）。確認パネルの「反映する」から呼ばれる。
  // セッションの有無で分岐: 有効なら即同期、無ければ OSM 認証へ（認証後に効果で同期実行）
  async function runSyncFlow() {
    setLoginError(null)
    const session = getCmmOsmSession()
    if (session) {
      await cmmSync.runSync(session)
      return
    }
    setCompletingLogin(true)
    try {
      await startCmmOsmLogin()
    } catch (error) {
      setLoginError(error.message)
    } finally {
      setCompletingLogin(false)
    }
  }

  // (U4) 「公開地図へ反映」を押したときの入口: 同期を即実行せず、確認パネルを出す
  function handleSyncClick() {
    if (showSyncConfirm) return
    setShowSyncConfirm(true)
  }

  // (U4) 確認パネルの「反映する」: パネルを閉じて同期を実行（認証→同期）
  function handleSyncConfirm() {
    setShowSyncConfirm(false)
    runSyncFlow()
  }

  // (U4) 確認パネルの「キャンセル」: パネルを閉じる（何もしない）
  function handleSyncCancel() {
    setShowSyncConfirm(false)
  }

  // (V5) 「公開を取り下げる」を押したときの入口: 確認パネルを出す
  function handleTakedownClick() {
    if (showTakedownConfirm) return
    setShowTakedownConfirm(true)
  }

  // (V5) 確認パネルの「取り下げる」: パネルを閉じて同期を実行（認証→同期）。
  // 公開冊子がゼロなので新規作成・更新は行われず、削除のみになる（cmmSync.js の設計）。
  function handleTakedownConfirm() {
    setShowTakedownConfirm(false)
    runSyncFlow()
  }

  // (V5) 確認パネルの「キャンセル」: パネルを閉じる（何もしない）
  function handleTakedownCancel() {
    setShowTakedownConfirm(false)
  }

  // (U5) 公開設定の切替（ScrapbookBar が onSetPublic として呼ぶ）。設定変更自体は
  // 従来どおり即実行。非公開への切り替えで、その冊子に cmmId を持つメモ（同期済み）が
  // 1件以上あれば取り下げの確認ダイアログを出す。公開への切り替えで、その冊子にメモが
  // 1件以上あればサーバーへ反映するかの確認ダイアログを出す（U5 逆向き）。
  function handleSetPublic(id, isPublic) {
    const ok = setBookPublic(id, isPublic)
    if (ok && !isPublic) {
      const count = active.filter(
        (it) => (it.bookId ?? 'default') === id && it.cmmId != null && it.cmmId !== ''
      ).length
      if (count > 0) {
        const bookName = books.find((b) => b.id === id)?.name ?? ''
        setPrivateTakedownPrompt({ bookName, count })
      }
    } else if (ok && isPublic) {
      // (U5 逆向き) 公開へ: その冊子に同期対象のメモが1件以上あればサーバーへ
      // 反映するかの確認。件数は同期される件数（手動追加施設も同步対象のため含む。
      // local-facilities-public で方針変更）
      const count = active.filter((it) => (it.bookId ?? 'default') === id && isSyncableMemo(it)).length
      if (count > 0) {
        const bookName = books.find((b) => b.id === id)?.name ?? ''
        setPublicSyncPrompt({ bookName, count })
      }
    }
    return ok
  }

  // (U5) 確認ダイアログの「取り下げる」: ダイアログを閉じて同期を実行（認証→同期）。
  // 結果表示は既存の CmmSyncResultPanel を使う。
  function handlePrivateTakedownConfirm() {
    setPrivateTakedownPrompt(null)
    runSyncFlow()
  }

  // (U5) 確認ダイアログの「あとで」: ダイアログを閉じる（設定変更のみで終わる）
  function handlePrivateTakedownLater() {
    setPrivateTakedownPrompt(null)
  }

  // (U5 逆向き) 確認ダイアログの「反映する」: ダイアログを閉じて同期を実行（認証→同期）。
  // 結果表示は既存の CmmSyncResultPanel を使う。
  function handlePublicSyncConfirm() {
    setPublicSyncPrompt(null)
    runSyncFlow()
  }

  // (U5 逆向き) 確認ダイアログの「あとで」: ダイアログを閉じる（設定変更のみで終わる）
  function handlePublicSyncLater() {
    setPublicSyncPrompt(null)
  }

  // (スクラップブックバー) 選択中のブック（'all' ＝ すべて）。localStorage に保存され、
  // 次回開いたときも維持される
  const [bookFilter, setBookFilter] = useState(() => {
    try {
      const raw = localStorage.getItem(BOOK_FILTER_STORAGE_KEY)
      if (raw == null) return 'all'
      return raw === 'all' ? 'all' : normalizeBookId(raw)
    } catch {
      return 'all'
    }
  })
  // 選択中のブックが削除済み（stale な選択）の場合は「すべて」にフォールバックする
  const effectiveBookFilter =
    bookFilter === 'all' ? 'all' : books.some((b) => b.id === bookFilter) ? bookFilter : 'all'

  // ブック選択を localStorage に保存する（保存失敗は無視・表示中の状態は維持）
  const selectBook = (id) => {
    setBookFilter(id)
    try {
      localStorage.setItem(BOOK_FILTER_STORAGE_KEY, id)
    } catch {
      // 無視（表示中の状態は維持される）
    }
  }

  // カード一覧で冊子編集を開始・終了する。
  const [categoryEdit, setCategoryEdit] = useState(false)

  // (スクラップブックバー) ブックを削除する: そのブックのメモ（ごみ箱含む）をすべて
  // 「デフォルト」へ移してからブックを削除する
  const handleDeleteBook = (bookId) => {
    const book = books.find((entry) => entry.id === bookId)
    if (!book || bookId === DEFAULT_BOOK_ID || cmmSync.syncing) return false
    if (!queueDeletedBookKey(book.bookKey)) return false
    moveBook(bookId, DEFAULT_BOOK_ID)
    if (!removeBook(bookId)) return false
    const session = getCmmOsmSession()
    if (session) cmmSync.runSync(session, { silent: true })
    return true
  }

  // (Issue #76) 冊子編集モード中のカード側ブック変更。setBook は衝突（指定ブックに
  // 同じキーが既に登録済み）時に false を返すので、その場合はカードのすぐ横に
  // メッセージを出す。「同じブック」への選択は衝突ではない（no-op）ので
  // メッセージも出さない。編集モード終了（ボタンクリック）でもメッセージは消す
  const [bookChangeNotice, setBookChangeNotice] = useState(null)
  // 冊子移動モード: チェックしたメモを指定の冊子へまとめて移動する
  const [checkedKeys, setCheckedKeys] = useState(() => new Set())
  const [moveDest, setMoveDest] = useState('')
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false)
  const handleBulkDelete = () => {
    const byBook = new Map()
    for (const item of active) {
      if (!checkedKeys.has(memochoItemKey(item))) continue
      const bookId = normalizeBookId(item.bookId)
      if (!byBook.has(bookId)) byBook.set(bookId, [])
      byBook.get(bookId).push(memochoKeyOf(item))
    }
    let count = 0
    for (const [bookId, keys] of byBook) count += trashMany(keys, bookId)
    setBookChangeNotice({ kind: 'success', message: `${count}件をごみ箱に移動しました` })
    setConfirmBulkDelete(false)
    setCheckedKeys(new Set())
    setMoveDest('')
  }
  const toggleChecked = (itemKey) => {
    setConfirmBulkDelete(false)
    setBookChangeNotice(null)
    setCheckedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(itemKey)) next.delete(itemKey)
      else next.add(itemKey)
      return next
    })
  }
  const handleBulkMove = () => {
    if (!moveDest || checkedKeys.size === 0) return
    let moved = 0
    let skipped = 0
    for (const item of active) {
      if (!checkedKeys.has(memochoItemKey(item))) continue
      if (normalizeBookId(item.bookId) === normalizeBookId(moveDest)) { skipped += 1; continue }
      if (setBook(memochoKeyOf(item), moveDest, item.bookId)) moved += 1
      else skipped += 1
    }
    const destName = books.find((b) => b.id === moveDest)?.name ?? ''
    setBookChangeNotice({
      kind: skipped ? 'info' : 'success',
      message: skipped > 0
        ? `${moved}件を「${destName}」へ移動しました（${skipped}件は移動先に同じ施設があるか、すでにその冊子のため移動しませんでした）`
        : `${moved}件を「${destName}」へ移動しました`,
    })
    setCheckedKeys(new Set())
    setMoveDest('')
  }

  // (Issue #76) 冊子移動モードを開始・終了する。終了時は選択とメッセージを消す
  const toggleCategoryEdit = () => {
    setDeleteConfirmKey(null)
    setConfirmBulkDelete(false)
    if (categoryEdit) {
      setBookChangeNotice(null)
      setCheckedKeys(new Set())
    }
    setMoveDest('')
    setCategoryEdit((editing) => !editing)
  }

  // 選択中ブックのアクティブメモ件数（削除確認に表示する）
  const selectedBookCount = useMemo(
    () => (effectiveBookFilter === 'all' ? 0
      : active.filter((it) => (it.bookId ?? 'default') === effectiveBookFilter).length),
    [active, effectiveBookFilter]
  )

  // (U4) 同期対象: 公開設定済みの全冊子（選択中の1冊だけでなく全公開冊子）。cmmSync.js の
  // 同期ルール（公開ブックに属する非削除メモ）と同じ基準で、各冊子のアクティブメモ件数を数える。
  // 手動追加施設も同期対象（isSyncableMemo は local-facilities-public でローカル施設も許可）。
  // bookId が無いメモは「デフォルト」へ正規化（normalizeBookId）
  const syncTargetBooks = useMemo(() => books.filter((b) => b != null && b.public === true)
    .map((b) => ({
      book: b,
      count: active.filter((it) => normalizeBookId(it.bookId) === b.id && isSyncableMemo(it)).length,
    })),
    [books, active]
  )

  // (スクラップブック) ブック絞り込み: 選択中のブックのアイテムに絞り、その上で
  // 従来のフィルタ条件を AND 結合して適用する。bookId 無いアイテムは「デフォルト」
  // への所属とみなす。対象はアクティブアイテムのみ（ごみ箱は対象外）
  const bookFiltered = useMemo(
    () => (effectiveBookFilter === 'all'
      ? active
      : active.filter((it) => (it.bookId ?? 'default') === effectiveBookFilter)),
    [active, effectiveBookFilter]
  )

  // 絞り込んだ一覧: ブック絞り込み＋従来の条件すべて AND 結合（ロジックは
  // utils/memochoFilters の純粋関数 applyMemochoFilters）
  const filtered = useMemo(
    () => applyMemochoFilters(bookFiltered, memoFilters),
    [bookFiltered, memoFilters]
  )

  const cuisineFacets = useMemo(() => cuisineFacetValues(
    applyMemochoFilters(bookFiltered, { ...memoFilters, cuisine: '' }),
    10,
    memoFilters.cuisine,
  ), [bookFiltered, memoFilters])

  // いずれかの条件が有効なら「絞り込み中」（純粋関数 isMemoFilterActive＋ブック選択）
  const filtersActive = isMemoFilterActive(memoFilters) || effectiveBookFilter !== 'all'

  // 「フィルタをクリア」: 従来のフィルタ条件＋ブック選択（「すべて」）をまとめてリセット
  const resetMemoFilters = () => {
    setMemoFilters(DEFAULT_MEMO_FILTERS)
    selectBook('all')
  }

  // (ピースO) コンテキストメニュー: カードの右クリック/長押しでポップアップ
  // （fixed 表示）。状態は { key, left, top }、null なら閉じている
  const [contextMenu, setContextMenu] = useState(null)
  const contextMenuRef = useRef(null)

  // (ピースO) 最大化表示: 最大化中のカードのキー（null なら非表示）
  const [maximizedKey, setMaximizedKey] = useState(null)

  // (ピースO) 削除の2段階確認: 確認帯を表示中のカードのキー（null なら表示なし）
  const [deleteConfirmKey, setDeleteConfirmKey] = useState(null)

  const closeContextMenu = () => setContextMenu(null)

  // (ピースO) メニューをクリック位置に開く。画面端ではビューポート内に収まるよう
  // クランプする（メニューサイズは概算 152×88）。長押しで開いた直後に contextmenu
  // が再発した場合は同じキーなので再表示しない（二重表示防止）
  const handleOpenContextMenu = (key, x, y) => {
    setContextMenu((m) => {
      if (m && m.key === key) return m
      const vw = window.innerWidth || document.documentElement.clientWidth
      const vh = window.innerHeight || document.documentElement.clientHeight
      const left = Math.max(8, Math.min(x, vw - 152 - 8))
      const top = Math.max(8, Math.min(y, vh - 88 - 8))
      return { key, left, top }
    })
  }

  // (ピースO) メニューを閉じる: メニュー外のタップ、Escキー、スクロール
  useEffect(() => {
    if (!contextMenu) return
    const onPointerDown = (e) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target)) closeContextMenu()
    }
    const onKeyDown = (e) => {
      if (e.key === 'Escape') closeContextMenu()
    }
    const onScroll = () => closeContextMenu()
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScroll, { capture: true })
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScroll)
    }
  }, [contextMenu])

  // (ピースO) 最大化オーバーレイは Esc キーでも閉じる
  useEffect(() => {
    if (!maximizedKey) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setMaximizedKey(null)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [maximizedKey])

  // (ピースO) 削除実行時: 確認帯を閉じ、そのメモが最大化中ならオーバーレイも閉じる
  // (Issue #76) bookId を渡して削除する。削除するのはそのメモの所属冊子のみ
  const handleRemove = (key, bookId) => {
    setDeleteConfirmKey(null)
    // (Issue #76) maximizedKey は複合キーなので、bookId + key から複合キーを構成して比較する
    const itemKey = `${normalizeBookId(bookId)}/${key}`
    if (maximizedKey === itemKey) setMaximizedKey(null)
    return trashItem(key, bookId)
  }

  // (メモマップ) ピンになるのは座標を持つアイテムのみ（無いものはカードだけ表示）
  const mapItems = useMemo(
    () => filtered.filter((it) => it.lat != null && it.lon != null),
    [filtered]
  )

  // (Issue #76) 同一施設が複数冊子に登録されている場合、bookId を含む複合キー
  // でピン選択を区別する（カードとの対応を 1:1 に保つ）
  const { selection, selectedKey, selectFacility, selectPin } = useFacilityMapSelection(filtered, undefined, memochoItemKey)

  // メモマップのピンタップ: カードが表示されているならスクロールして選択する。
  // カードが非表示（フィルタ除外）なら何もしない。
  const handlePinSelect = useCallback((item) => {
    const key = selectPin(item)
    if (!key) return
    const el = document.getElementById(`memocho-card-${key}`)
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [selectPin])

  // 地図サムネイル: 座標があり未生成のアイテムを1件ずつ順番に生成して保存する。
  // 失敗したアイテムはセッション内では再試行しない（attemptedMapKeys）。
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      // アクティブアイテムのみを対象にする（ごみ箱のアイテムには生成しない）
      for (const item of activeItems(items)) {
        if (cancelled) return
        const key = memochoKeyOf(item)
        if (item.mapImage || item.lat == null || item.lon == null) continue
        // (Issue #76) 同一キーが複数冊子に登録されている場合は、各冊子の
        // アイテムがそれぞれ画像を持つ必要がある（複合キーで判定）
        const itemKey = memochoItemKey(item)
        if (attemptedMapKeys.has(itemKey)) continue
        attemptedMapKeys.add(itemKey)
        const url = await captureMapImage(item.lat, item.lon)
        // 生成中に items が変わり effect が再実行（クリーンアップ）されても、
        // 取得できた画像は保存する。キーが既に削除されていれば
        // updateMapImage 側で対象なしとなり無視される
        if (url) setMapImage(key, url, item.bookId)
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  // ごみ箱ビュー（ヘッダーメニューの「ごみ箱」で memochoView が 'trash' になる）。
  // 通常の一覧ではなく MemochoTrash を描画する
  if (view === 'trash') {
    return (
      <MemochoTrash
        items={trashList}
        onRestore={restore}
        onRemove={remove}
        onEmptyTrash={emptyTrash}
        onBack={() => onViewChange && onViewChange('list')}
      />
    )
  }

  // ===== メモ欄 =====

  const onDraftChange = (key, value) => {
    setMemoDrafts((d) => ({ ...d, [key]: value }))
  }

  // (Issue #76) フォーカスを外した瞬間に保存（store・localStorage へ反映）。
  // bookId を渡してそのメモの所属冊子のみを更新する
  const onDraftCommit = (itemKey, value) => {
    setMemoDrafts((d) => {
      const next = { ...d }
      delete next[itemKey]
      return next
    })
    // 複合キーからデータキー（type/id）と bookId を解決して所属冊子のみを更新
    const item = items.find((it) => memochoItemKey(it) === itemKey)
    if (item) setMemo(memochoKeyOf(item), value, item.bookId)
  }

  return (
    // レイアウトは検索結果画面（MobileListTab）に合わせる: フル高さ flex（h-full flex flex-col）で
    // 見出し・件数・並び順、冊子バー、メモマップを固定し、
    // その下の flex-1 overflow-y-auto エリアでフィルタ・カードリストがスクロールする
    <section aria-label="スクラップブック" data-book-theme={bookTheme(books.find((b) => b.id === effectiveBookFilter)?.theme)} className="relative h-full flex flex-col scrapbook-bg memo-section [container-type:size]">
      {/* 見出し・件数・並び順を最上部に固定 */}
      <div className="shrink-0 px-3 pt-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <h2 className="text-sm font-bold text-slate-800">スクラップブック</h2>
          <span className="text-xs text-slate-500">
            {filtersActive
              ? `全${active.length.toLocaleString()}件中、${filtered.length.toLocaleString()}件を表示`
              : `${active.length}件`}
          </span>
        </div>
        <FilterSelect
          label="並び順"
          value={memoFilters.sortDir}
          onChange={(e) => setMemoFilters((f) => ({ ...f, sortDir: e.target.value }))}
          className="flex-none"
          filter="sort"
          heading={null}
        >
          <option value="none">並び順</option>
          <option value="asc">名前あ行順</option>
          <option value="desc">名前逆順</option>
        </FilterSelect>
      </div>
      {/* (#77 第3段階-3) OSM 登録の通知: 結果照会で付け替えた施設があるときだけ。
          登録先そのものを指す場面なので OpenStreetMap と明記する（既存例外）。
          閉じると記録は破棄され再表示しない */}
      {migrationNotices.length > 0 && (
        <div className="shrink-0 px-3 pt-3">
          <div
            role="status"
            data-testid="migration-notice-banner"
            className="flex items-start justify-between gap-2 bg-sky-50 border border-sky-200 rounded-xl p-3"
          >
            <p className="text-xs text-slate-700 leading-relaxed">
              {migrationNotices.length === 1
                ? `『${migrationNotices[0].name || '無名の施設'}』が OpenStreetMap に登録されました。メモは登録された施設に付け替えました。`
                : `『${migrationNotices[0].name || '無名の施設'}』など${migrationNotices.length}件の施設が OpenStreetMap に登録されました。メモは登録された施設に付け替えました。`}
            </p>
            <button
              type="button"
              aria-label="閉じる"
              onClick={dismissMigrationBanner}
              className="text-slate-400 px-1 shrink-0 focus-visible:outline-primary-500"
            >
              ✕
            </button>
          </div>
        </div>
      )}
      {/* (スクラップブックバー) メモマップの上（スクロールしない固定領域）に置く。
          ブックの切り替え＋新規作成・名前変更・削除。
          ごみ箱ビューにはバーを出さない（view='trash' は上の早期 return） */}
      <div className="shrink-0 px-3 pt-3">
        <ScrapbookBar
          books={books}
          bookFilter={effectiveBookFilter}
          onSelectBook={selectBook}
          onCreate={createBook}
          onRename={renameBook}
          onSetDescription={setBookDescription}
          onSetTheme={setBookTheme}
          onSetPublic={handleSetPublic}
          onDelete={handleDeleteBook}
          bookCount={selectedBookCount}
          onSyncClick={handleSyncClick}
          onTakedownClick={handleTakedownClick}
          loginError={loginError}
          syncing={completingLogin || cmmSync.syncing || cmmRestore.restoring}
          lastSyncAt={cmmSync.lastSyncAt}
          syncResult={cmmSync.result}
          onSyncClose={cmmSync.dismissResult}
          lastUserId={cmmSync.lastUserId}
        />
        {bookChangeNotice && (
          <OperationNotice kind={bookChangeNotice.kind} className="mt-1" onDismiss={() => setBookChangeNotice(null)}>
            {bookChangeNotice.message}
          </OperationNotice>
        )}
      </div>

      {/* (U5) 非公開への切り替えで同期済みメモがある冊子: 取り下げの確認。
          設定変更は既に反映されているので、ここは確認のみ（取り下げる／あとで） */}
      {privateTakedownPrompt && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center px-4">
          <div role="dialog" aria-modal="true" aria-labelledby="private-takedown-title"
            className="w-full max-w-md scrap-paper shadow-lg">
            <div className="px-4 py-4">
              <h2 id="private-takedown-title" className="text-sm font-semibold text-slate-800">
                公開の取り下げを確認
              </h2>
              <p className="mt-2 text-sm text-slate-700">
                『{privateTakedownPrompt.bookName}』を非公開にしました。この冊子はサーバーに {privateTakedownPrompt.count} 件公開されています。サーバーの分も取り下げますか？
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                取り下げは同期として実行され、他の公開冊子の現在の状態もあわせて反映されます。
              </p>
              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handlePrivateTakedownLater}
                  className="min-h-[44px] px-3 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  あとで
                </button>
                <button
                  type="button"
                  onClick={handlePrivateTakedownConfirm}
                  className="min-h-[44px] px-3 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg"
                >
                  取り下げる
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* (U5 逆向き) 公開への切り替えでメモがある冊子: サーバーへ反映するかの確認。
          設定変更は既に反映されているので、ここは確認のみ（反映する／あとで） */}
      {publicSyncPrompt && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center px-4">
          <div role="dialog" aria-modal="true" aria-labelledby="public-sync-title"
            className="w-full max-w-md scrap-paper shadow-lg">
            <div className="px-4 py-4">
              <h2 id="public-sync-title" className="text-sm font-semibold text-slate-800">
                公開の反映を確認
              </h2>
              <p className="mt-2 text-sm text-slate-700">
                『{publicSyncPrompt.bookName}』を公開にしました。この冊子のメモは {publicSyncPrompt.count} 件あります。サーバーへ反映しますか？
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                反映は同期として実行され、他の公開冊子の現在の状態もあわせて反映されます。
              </p>
              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handlePublicSyncLater}
                  className="min-h-[44px] px-3 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  あとで
                </button>
                <button
                  type="button"
                  onClick={handlePublicSyncConfirm}
                  className="min-h-[44px] px-3 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg"
                >
                  反映する
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {active.length > 0 && (
        <div className="memo-tools shrink-0 flex flex-wrap items-center gap-2 px-3 pt-2">
          {mapItems.length > 0 && (
            <CollapsibleResultsMap
              title="メモマップ"
              compactToggle
              panelClassName="scrap-paper memo-map-panel"
              results={mapItems}
              onMarkerClick={handlePinSelect}
              selection={selection}
              heightStorageKey="mapHeight.memocho"
              showWindowControls
              // (Issue #76) 選択用キーは bookId を含む複合キーで管理（カードとの 1:1 対応）
              keyOf={memochoItemKey}
            />
          )}
          <button
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => {
              if (!filtersOpen) listRef.current.scrollTop = 0
              setFiltersOpen(!filtersOpen)
            }}
            className="scrap-paper memo-tool flex-1 min-w-0"
          >
            <MemoIcon name="filter" />
            <span className="shrink-0">絞り込み</span>
            <MemoIcon name={filtersOpen ? 'up' : 'down'} />
          </button>
          {(filtered.length > 0 || categoryEdit) && (
            <button type="button" aria-pressed={categoryEdit} onClick={toggleCategoryEdit}
              className="memo-tool rounded-md px-2 text-primary-700 hover:bg-amber-100">
              <MemoIcon name={categoryEdit ? 'close' : 'select'} />
              {categoryEdit ? '解除' : '選択'}
            </button>
          )}
        </div>
      )}
      {categoryEdit && (
        <div className="memo-move-bar flex flex-wrap shrink-0 items-center gap-2 px-3 pt-2 text-sm text-slate-700">
          {confirmBulkDelete ? (
            <>
              <span className="flex-1 min-w-32" aria-live="polite">選択した{checkedKeys.size}件をごみ箱に移動しますか？</span>
              <button type="button" onClick={() => setConfirmBulkDelete(false)}
                className="min-h-11 px-2 rounded-lg border bg-white">キャンセル</button>
              <button type="button" onClick={handleBulkDelete}
                className="min-h-11 px-3 rounded-lg bg-red-700 text-white">削除する</button>
            </>
          ) : (
            <>
              <span aria-live="polite">{checkedKeys.size}件選択中</span>
              {checkedKeys.size > 0 ? (
                <>
                  <select value={moveDest} onChange={(e) => setMoveDest(e.target.value)}
                    aria-label="移動先の冊子" className="flex-1 min-w-0 min-h-11 px-2 border border-slate-200 rounded-lg bg-white">
                    <option value="">移動先の冊子</option>
                    <BookOptions books={books} />
                  </select>
                  <button type="button" onClick={handleBulkMove} disabled={!moveDest}
                    className="min-h-11 px-3 font-semibold text-white bg-primary-600 rounded-lg disabled:opacity-40">
                    移動する
                  </button>
                  <button type="button" onClick={() => setConfirmBulkDelete(true)}
                    className="min-h-11 px-2 rounded-lg border border-red-300 bg-white text-red-700">
                    削除
                  </button>
                </>
              ) : <span className="text-xs text-slate-500">移動・削除する施設を選んでください</span>}
            </>
          )}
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

      {/* フィルタ・カードリスト: 独立スクロール（地図は上部に固定される） */}
      <div ref={listRef} className="memo-list flex-1 overflow-y-auto overscroll-y-contain min-h-0 px-3 pt-3 pb-20 space-y-3">
        {/* (#77 第1段階-2) 「追加しました」通知 */}
        {addToast && (
          <OperationNotice kind={addToast.kind}>{addToast.message}</OperationNotice>
        )}

        {/* (共通フィルタバー) コントロール・選択肢・CSSクラス構成は ResultFilterBar に集約
            （検索一覧と共用）。状態はスクラップブックローカルで、検索結果の resultFilters とは
            独立している（キー名は resultFilters と統一） */}
        {filterSummary && <p className="text-xs text-slate-600 break-words">{filterSummary}</p>}
        {active.length > 0 && filtersOpen && (
          <div className="scrap-paper p-3 space-y-2">
              {/* 各ブロックを flex-wrap で横に詰める（設備の右の空白に評価・
                  種別などが入る）。モバイル幅では折り返して従来どおり縦積みのまま。
                  キーワード行: 見出し文言「キーワード」は除去（プレースホルダで意味が
                  伝わるため）。フィルタ全クリアシンボル（✕）はボックス内の右端に出、絞り込み中は
                  クリックで全条件を一括解除できる（表示・非表示でレイアウトが
                  ずれない） */}
              <div className="flex flex-wrap items-center gap-2">
              <FilterInput
                label={KEYWORD_LABEL}
                value={memoFilters.nameFilter}
                onChange={(e) => setMemoFilters((f) => ({ ...f, nameFilter: e.target.value }))}
                filter="keyword"
                heading={null}
                className="flex-[1_1_14rem]"
                showClearAll={filtersActive}
                onClearAll={resetMemoFilters}
              />
              <WifiPowerRow
                className="flex-[1_1_16rem]"
                wifiValue={memoFilters.wifi}
                onWifiChange={(v) => setMemoFilters((f) => ({ ...f, wifi: v }))}
                powerValue={memoFilters.power}
                onPowerChange={(v) => setMemoFilters((f) => ({ ...f, power: v }))}
                wheelchairValue={memoFilters.wheelchair}
                onWheelchairChange={(v) => setMemoFilters((f) => ({ ...f, wheelchair: v }))}
              />
              {/* 評価・種別詳細は1行にまとめ、幅が足りない画面では折り返す */}
              <PairedFilterRow className="flex-[1_1_18rem]">
                <RatingStarsRow
                  value={memoFilters.rating}
                  onChange={(v) => setMemoFilters((f) => ({ ...f, rating: v }))}
                />
                <CategorySelect
                  items={activeItems(items)}
                  value={memoFilters.catFilter}
                  onChange={(labels) => setMemoFilters((f) => ({ ...f, catFilter: labels }))}
                  className="flex-[1_1_12rem] min-w-0"
                  heading={null}
                />
              </PairedFilterRow>
              {/* 料理の種別: アイテムに cuisine タグがあるときだけ行を表示（一覧タブと同じ
                  CuisineChips 共用・折りたたみ式） */}
              <CuisineChips
                className="flex-[1_1_14rem]"
                facets={cuisineFacets}
                value={memoFilters.cuisine || ''}
                onChange={(v) => setMemoFilters((prev) => ({ ...prev, cuisine: v }))}
              />
              </div>
          </div>
        )}
        {/* 一覧（0件のときは案内文、絞り込みで0件のときはリセット案内） */}
        {active.length === 0 ? (
          <p className="text-sm text-slate-500 bg-[#fffdf7]/70 border-2 border-dashed border-[#e3d3ae] rounded-md p-4 text-center">
            {EMPTY_TEXT}
          </p>
        ) : filtered.length === 0 ? (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-center space-y-2">
            <p className="text-sm text-amber-800">現在の絞り込み条件に一致するアイテムはありません。</p>
            <button
              type="button"
              onClick={resetMemoFilters}
              className="min-h-[44px] px-4 bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium rounded-lg"
            >
              フィルタをリセット
            </button>
          </div>
        ) : (
          <div className="card-grid">
            {filtered.map((item) => {
              // (Issue #76) 選択・最大化・カード DOM id すべてを bookId:キー の複合キーで管理
              const itemKey = memochoItemKey(item)
              // (ピースO) 最大化中のカードはオーバーレイに表示するため、一覧からは除外する
              if (itemKey === maximizedKey) return null
              return (
                <MemochoCard
                  key={itemKey}
                  item={item}
                  bookName={effectiveBookFilter === 'all'
                    ? books.find((book) => book.id === (item.bookId ?? DEFAULT_BOOK_ID))?.name
                    : undefined}
                  onSelect={selectFacility}
                  draft={memoDrafts[itemKey]}
                  onDraftChange={onDraftChange}
                  onDraftCommit={onDraftCommit}
                  onSetRating={setRating}
                  // 論理削除: deletedAt を付けてごみ箱へ移動する
                  onRemove={handleRemove}
                  selected={selectedKey === itemKey}
                  // (冊子編集モード) ON のときだけカードに所属ブックの変更 UI を出す
                  books={books}
                  editMode={categoryEdit}
                  checked={checkedKeys.has(itemKey)}
                  onToggleCheck={toggleChecked}
                  // (ピースO) 削除の確認帯はセクション側で状態を管理（コンテキストメニューの
                  // 「登録削除」からも表示できるため）
                  confirmDelete={deleteConfirmKey === itemKey}
                  onConfirmDeleteShow={() => setDeleteConfirmKey(itemKey)}
                  onConfirmDeleteHide={() => setDeleteConfirmKey(null)}
                  // (ピースO) 右クリック/長押しでコンテキストメニューを開く
                  onOpenContextMenu={handleOpenContextMenu}
                />
              )
            })}
          </div>
        )}
      </div>

      {/* (ピースO) コンテキストメニュー: カードの右クリック/長押しで fixed ポップアップ。
          「最大化」でカードを最大化表示、「登録削除」でカードの2段階確認帯を出す。
          メニュー外のタップ・Esc・スクロールで閉じる */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          role="menu"
          aria-label="メモカードの操作"
          className="fixed z-50 bg-white border border-slate-200 rounded-lg shadow-lg px-1.5 py-1.5"
          style={{ left: contextMenu.left, top: contextMenu.top }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              if (contextMenu.key) setMaximizedKey(contextMenu.key)
              closeContextMenu()
            }}
            className="block w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded"
          >
            最大化
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              closeContextMenu()
              if (contextMenu.key) setDeleteConfirmKey(contextMenu.key)
            }}
            className="block w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded"
          >
            登録削除
          </button>
        </div>
      )}

      {/* (ピースO) 最大化表示: リスト画面内のオーバーレイ（fixed inset-0、背景は
          リスト画面と同じ slate-100、内容はスクロール可）。上部に「閉じる」ボタン
          （Esc キーでも閉じる）。中身は MemochoCard の再利用（maximized でメモ欄を
          大きくする）。そのメモが削除されるとオーバーレイも閉じる */}
      {maximizedKey && (
        <div className="fixed inset-0 z-50 bg-slate-100 overflow-y-auto">
          <div className="sticky top-0 z-10 flex items-center justify-end bg-slate-100 px-3 py-2 border-b border-slate-200">
            <button
              type="button"
              onClick={() => setMaximizedKey(null)}
              className="min-h-[44px] px-4 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg"
            >
              閉じる
            </button>
          </div>
          <div className="px-3 py-3">
            {active.some((it) => memochoItemKey(it) === maximizedKey) && (
              <MemochoCard
                key={maximizedKey}
                item={active.find((it) => memochoItemKey(it) === maximizedKey)}
                onSelect={selectFacility}
                draft={memoDrafts[maximizedKey]}
                onDraftChange={onDraftChange}
                onDraftCommit={onDraftCommit}
                onSetRating={setRating}
                onRemove={handleRemove}
                selected={selectedKey === maximizedKey}
                books={books}
                editMode={categoryEdit}
                checked={checkedKeys.has(maximizedKey)}
                onToggleCheck={toggleChecked}
                maximized
                confirmDelete={deleteConfirmKey === maximizedKey}
                onConfirmDeleteShow={() => setDeleteConfirmKey(maximizedKey)}
                onConfirmDeleteHide={() => setDeleteConfirmKey(null)}
                onOpenContextMenu={handleOpenContextMenu}
              />
            )}
          </div>
        </div>
      )}

      {/* (U4) 反映前の確認パネル: 同期対象の公開冊子（名＋件数）を列挙し、送信内容と
          削除の予告を表示する。「反映する」で認証→同期を実行、「キャンセル」で何もしない。
          結果パネル（CmmSyncResultPanel）と同時に表示されない（表示前に閉じる） */}
      {showSyncConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sync-confirm-title"
            className="w-full max-w-md scrap-paper shadow-lg"
          >
            <div className="px-4 py-4">
              <h2 id="sync-confirm-title" className="text-sm font-semibold text-slate-800">
                公開地図への反映を確認
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {syncTargetBooks.length > 1
                  ? '公開設定済みの冊子すべてが対象です。'
                  : '以下の公開冊子が対象です。'}
              </p>
              <ul className="mt-2 space-y-1.5">
                {syncTargetBooks.map(({ book, count }) => (
                  <li key={book.id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-slate-700">{book.name}</span>
                    <span className="shrink-0 text-slate-500">{count}件</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
                <p className="text-[11px] leading-relaxed text-slate-500">
                  各メモの施設名・メモ・評価・OSMタグが公開マップに送られます。
                </p>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  ローカルで削除したメモや、非公開に変更した冊子のメモは、公開マップから削除されます。
                </p>
              </div>
              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleSyncCancel}
                  className="min-h-[44px] px-3 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleSyncConfirm}
                  className="min-h-[44px] px-3 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg"
                >
                  反映する
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* (V5) 公開取り下げの確認パネル: 公開マップに残っている投稿がすべて削除され、
          新しく公開されるものは何もないことを予告。「取り下げる」で認証→同期を実行
          （削除のみ）、「キャンセル」で何もしない。結果パネルと同時に表示されない */}
      {showTakedownConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="takedown-confirm-title"
            className="w-full max-w-md scrap-paper shadow-lg"
          >
            <div className="px-4 py-4">
              <h2 id="takedown-confirm-title" className="text-sm font-semibold text-slate-800">
                公開の取り下げを確認
              </h2>
              <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
                <p className="text-[11px] leading-relaxed text-slate-500">
                  公開マップに残っている自分の投稿（メモ）がすべて削除されます。
                </p>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  新しく公開されるものは何もないです。
                </p>
              </div>
              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleTakedownCancel}
                  className="min-h-[44px] px-3 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleTakedownConfirm}
                  className="min-h-[44px] px-3 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg"
                >
                  取り下げる
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* (#77 第1段階-2) ローカル施設追加パネル（入口ボタンで開く） */}
      {addLocalOpen && (
        <LocalFacilityAddPanel
          defaultBookId={effectiveBookFilter}
          onClose={() => setAddLocalOpen(false)}
          onSaved={(name, bookId) => {
            const bookName = books.find((b) => b.id === bookId)?.name
            setAddToast({ kind: 'success', transient: true, message: bookName ? `『${bookName}』に追加しました` : '追加しました' })
          }}
        />
      )}
    </section>
  )
}

/**
 * 登録済み1件分のカード: MobileFacilityCard（同じ見た目）＋評価行＋メモ欄。
 *
 * - 施設部分とサムネイルは MobileFacilityCard で選択する。
 * - 評価行（星5つ）はメモ欄の上に置く。タップでその値を設定し、現在の値と
 *   同じ星をタップすると 0（未評価）に解除される。状態は aria-pressed で表現する
 * - ごみ箱ボタンは2段階確認: 1回目で「削除しますか？（ごみ箱へ移動します）」の確認
 *   帯がカード上部に出、削除で論理削除（ごみ箱へ）、キャンセルで戻す
 *   （window.confirm は使わない。HeaderMenu の全消去と同じ方式）。
 *   冊子移動モード中は、ごみ箱ボタンの位置に移動対象のチェックボックスに置き換わる
 * - メモ欄は表示モード/編集モードの2状態: 未編集中（draft なし）はメモ文字を
 *   表示モードで描画（改行保持・http(s):// URL を target=_blank のリンク化、
 *   リンクタップは stopPropagation で編集開始を防止）。表示をタップ
 *   すると編集モード（複数行 textarea・現在の値からドラフト開始・textarea は
 *   自動フォーカスされ従来の input と同等に編集が開始される）に切替し、
 *   フォーカスを外したとき（onBlur）に onDraftCommit 経由で setMemo されて確定し表示モードに戻る。
 *   評価行・メモ欄はカード枠の中に置くが、施設カード本体（クリック領域）の
 *   外に置くことで、編集操作がピン選択に伝播しない。
 */
function MemochoCard({
  item, onSelect, draft, onDraftChange, onDraftCommit, onSetRating, onRemove,
  selected = false, books = [], editMode = false, checked = false, onToggleCheck = null,
  maximized = false, confirmDelete = false, onConfirmDeleteShow, onConfirmDeleteHide,
  onOpenContextMenu, bookName,
}) {
  const key = memochoKeyOf(item)
  // (Issue #76) 複合キー（bookId + type/id）。DOM id・編集ドラフト・コンテキストメニュー
  // のすべてをこれで区別する（同一施設が複数冊子に登記された場合の区別用）
  const itemKey = memochoItemKey(item)
  const memoValue = draft != null ? draft : item.memo || ''
  const rating = item.rating ?? 0 // 旧データ（rating 無し）は未評価として扱う
  const isEditing = draft != null
  const editRef = useRef(null)

  // (ピースO) コンテキストメニュー: 右クリック（contextmenu）または長押し（約550ms）で開く。
  // 長押し中: ポインタが10px以上動いたり、離れたり、カードを離れるとキャンセルする。
  // カード内の対話要素（a, button, textarea, input, select, [role="button"]）から
  // 始まった操作では開かない（メモ編集の textarea の長押しなどで開いてはならない）。
  // 長押しで開いた直後のクリックはカードの選択処理に伝播しないよう抑止する
  const LONG_PRESS_MS = 550
  const LONG_PRESS_MOVE_PX = 10
  const longPressRef = useRef(null)
  const suppressClickRef = useRef(false)

  const cancelLongPress = () => {
    const lp = longPressRef.current
    if (lp) {
      clearTimeout(lp.timer)
      longPressRef.current = null
    }
  }

  const isInteractiveTarget = (target) =>
    target != null && typeof target.closest === 'function' &&
    target.closest('a, button, textarea, input, select, [role="button"]') != null

  const handlePointerDown = (e) => {
    if (e.button != null && e.button !== 0) return // 左ボタンの長押しのみ
    if (isInteractiveTarget(e.target)) return
    cancelLongPress()
    longPressRef.current = {
      x: e.clientX,
      y: e.clientY,
      timer: setTimeout(() => {
        longPressRef.current = null
        suppressClickRef.current = true
        if (onOpenContextMenu) onOpenContextMenu(itemKey, e.clientX, e.clientY)
      }, LONG_PRESS_MS)
    }
  }

  const handlePointerMove = (e) => {
    const lp = longPressRef.current
    if (!lp) return
    if (Math.abs(e.clientX - lp.x) > LONG_PRESS_MOVE_PX || Math.abs(e.clientY - lp.y) > LONG_PRESS_MOVE_PX) {
      cancelLongPress()
    }
  }

  const handlePointerUp = () => cancelLongPress()

  const handleContextMenu = (e) => {
    e.preventDefault()
    if (isInteractiveTarget(e.target)) return
    if (onOpenContextMenu) onOpenContextMenu(itemKey, e.clientX, e.clientY)
  }

  const handleClickCapture = (e) => {
    if (editMode) {
      if (e.target.closest('label')) return
      e.preventDefault()
      e.stopPropagation()
      onToggleCheck(itemKey)
      return
    }
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      e.stopPropagation()
      e.preventDefault()
    }
  }

  // (ピースO) アンマウント時に未解消の長押しタイマーを消す
  useEffect(() => () => cancelLongPress(), [])

  // 編集モードへ切替たら textarea を自動フォーカス（従来の input がタップで
  // フォーカスされてキーボードが出るのと同じ体験にする）
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (isEditing && editRef.current) editRef.current.focus()
  }, [isEditing])

  const cardFooter = (
    <div onClick={(event) => event.stopPropagation()}>
      <div className="mb-1">
        {/* 星5つの評価行（メモ欄の上）。施設カード本体のクリック領域の外 */}
        <div
          role="group"
          aria-label={`${item.name}の評価`}
          className="flex items-center gap-0.5"
        >
          {[1, 2, 3, 4, 5].map((i) => (
            <button
              key={i}
              type="button"
              aria-label={`${item.name}を${i}つ星で評価する`}
              aria-pressed={rating === i}
              // (Issue #76) bookId を渡して所属冊子のみを評価更新する
              onClick={() => onSetRating && onSetRating(key, rating === i ? 0 : i, item.bookId)}
              className={`shrink-0 text-base leading-none size-6 rounded focus:outline-none focus:ring-2 focus:ring-primary-500 ${
                i <= rating ? 'text-amber-500' : 'text-slate-500 hover:text-amber-500'
              }`}
            >
              {i <= rating ? '★' : '☆'}
            </button>
          ))}
        </div>
      </div>
      {/* 複数行メモ欄: 未編集中は表示モード（タップで編集開始）、編集中は textarea。
          改行はそのまま文字列に保持される */}
      {isEditing ? (
        <textarea
          ref={editRef}
          value={draft}
          placeholder="メモを追加"
          aria-label={`${item.name}のメモ`}
          rows={maximized ? 12 : 3}
          // (Issue #76) 編集ドラフトは複合キーで管理する（各冊子のメモを独立に編集）
          onChange={(e) => onDraftChange(itemKey, e.target.value)}
          onBlur={(e) => onDraftCommit(itemKey, e.currentTarget.value)}
          className={`w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-slate-600 resize-none leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 ${
            maximized ? 'text-sm' : 'text-xs'
          }`}
        />
      ) : (
        <div
          onClick={() => onDraftChange(itemKey, memoValue)}
          aria-label={`${item.name}のメモ`}
          className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs text-slate-600 whitespace-pre-wrap break-words leading-relaxed cursor-pointer active:bg-slate-50"
        >
          {memoValue ? renderMemoWithLinks(memoValue) : <span className="inline-flex items-center gap-1 text-slate-500"><MemoIcon name="pencil" />メモを追加</span>}
        </div>
      )}
    </div>
  )

  return (
    <div
      id={`memocho-card-${itemKey}`}
      className={`scrap-card facility-card relative overflow-visible transition-transform ${
        (editMode ? checked : selected) ? 'facility-card--selected' : ''
      }`}
      // (ピースO) コンテキストメニュー: 右クリック・長押し（詳細は各ハンドラ参照）
      onContextMenu={editMode ? undefined : handleContextMenu}
      onPointerDown={editMode ? undefined : handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
      onClickCapture={handleClickCapture}
    >
      {/* 2段階確認中: 上部に確認帯を表示（カード内容を押下して配置）。
          (ピースO) 状態はセクション側で管理（confirmDelete prop）: カードのごみ箱ボタン
          でなくても、コンテキストメニューの「登録削除」からも表示できる */}
      {confirmDelete && (
        <div className="flex items-center gap-1.5 bg-red-50 border-b border-red-200 px-2 py-1.5">
          <span className="flex-1 min-w-0 text-[11px] leading-tight text-red-700">
            削除しますか？（ごみ箱へ移動します）
          </span>
          <button
            type="button"
            onClick={() => {
              onConfirmDeleteHide && onConfirmDeleteHide()
              // (Issue #76) bookId を渡して所属冊子のみを削除する
              onRemove && onRemove(key, item.bookId)
            }}
            className="shrink-0 min-h-[28px] px-2 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded"
          >
            削除
          </button>
          <button
            type="button"
            onClick={() => onConfirmDeleteHide && onConfirmDeleteHide()}
            className="shrink-0 min-h-[28px] px-2 text-[11px] text-slate-600 hover:bg-red-100 rounded"
          >
            キャンセル
          </button>
        </div>
      )}
      {/* OSM側削除マーク（osmDeletedAt・memochoPresence.js の起動時チェックが付与）:
          OpenStreetMapから削除された可能性の案内。自動でのメモ削除はしない */}
      {typeof item.osmDeletedAt === 'string' && item.osmDeletedAt !== '' && item.type !== 'local' && (
        <div className="flex items-center gap-1.5 bg-amber-50 border-b border-amber-200 px-2 py-1.5">
          <span className="flex-1 min-w-0 text-[11px] leading-tight text-amber-700">
            ⚠️ この施設はOpenStreetMapから削除された可能性があります
          </span>
        </div>
      )}
      <MobileFacilityCard
        bare
        hideMemoToggle
        showMapThumb
        mapImage={item.mapImage ?? null}
        result={item}
        bookName={bookName}
        onSelect={editMode ? () => onToggleCheck(itemKey) : onSelect}
        selectionOnly={editMode}
        cornerAction={!confirmDelete && (editMode ? books.length > 0 && (
          <label onClick={(event) => event.stopPropagation()}
            className="shrink-0 w-8 h-8 grid place-items-center rounded-full bg-white/90 shadow-sm border border-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={checked}
              onChange={() => onToggleCheck && onToggleCheck(itemKey)}
              aria-label={`${item.name}を移動・削除対象に選ぶ`}
              className="w-4 h-4 accent-primary-600"
            />
          </label>
        ) : (
          <button
            type="button"
            aria-label={`${item.name}をスクラップブックから削除`}
            onClick={(event) => {
              event.stopPropagation()
              onConfirmDeleteShow?.()
            }}
            className="card-action-btn card-action-btn--delete"
          >
            <MemoIcon name="trash" />
          </button>
        ))}
        footer={cardFooter}
      />
    </div>
  )
}

/**
 * (スクラップブックバー) メモマップの上（スクロールしない固定領域）に置く、
 * スクラップブックの切り替え・管理バー。
 *
 * 冊子選択、追加、共有、管理を1行にまとめる。共有と管理は排他的に開き、
 * 公開状態、無効化理由、同期時刻も開いたときだけ表示する。
 *
 * - 冊子名から一覧を開き、冊子を切り替えるか選択中の冊子を編集する。
 * - 共有から公開設定を変更する。反映対象は公開設定済みの全冊子。
 *   URL は選択中の公開冊子、または「すべての冊子」なら公開冊子一覧を指す。
 * - (バックグラウンド同期) アプリ起動時（このコンポーネントの初回マウント）に
 *   ログイン済みなら、既存の同期経路で静かに1回同期する（結果パネルもエラーも
 *   出さない。最終同期時刻は更新される）。未ログイン時は何もしない
 *
 * @param {Array} books 現在あるブック配列（既定ブックが先頭）
 * @param {string} bookFilter 選択中のブックID（'all' ＝ すべて）
 * @param {(id: string) => void} onSelectBook 選択の切替（'all' も可）
 * @param {(name: string) => object|null} onCreate 新規作成。作ったブックを返す
 * @param {(id: string, name: string) => boolean} onRename 名前変更
 * @param {(id: string, description: string) => boolean} onSetDescription 説明文の設定（空文字可）
 * @param {(id: string, isPublic: boolean) => boolean} onSetPublic 公開設定の切替
 * @param {(id: string) => boolean} onDelete 削除（メモは「デフォルト」へ移動済みであること）
 * @param {number} bookCount 選択中ブックのメモ件数（削除確認の案内に使う）
 * @param {() => void} onSyncClick 同期ボタンの押下
 * @param {() => void} onTakedownClick 「公開を取り下げる」ボタンの押下（公開冊子がゼロで同期記録があるとき）
 * @param {string|null} loginError 認証の開始・完了に失敗したときのメッセージ
 * @param {boolean} syncing 同期実行中か
 * @param {string|null} lastSyncAt 最終同期時刻（RFC3339 文字列）
 * @param {string|null} lastUserId 同期で使ったユーザー名（localStorage 保存）
 * @param {object|null} syncResult 直近の同期結果（syncMemos の戻り値）
 * @param {() => void} onSyncClose 同期結果パネルを閉じる
 */
function ScrapbookBar({
  books, bookFilter, onSelectBook, onCreate, onRename, onSetDescription, onSetTheme, onSetPublic, onDelete,
  bookCount,
  onSyncClick, onTakedownClick, loginError, syncing, lastSyncAt, syncResult, onSyncClose, lastUserId
}) {
  // 冊子の管理フォーム（折りたたみ）の開閉。既定は閉じた状態
  const [openPanel, setOpenPanel] = useState(null)
  const manageOpen = openPanel === 'manage'
  const shareOpen = openPanel === 'share'
  const [creating, setCreating] = useState(false)
  const [renameStatus, setRenameStatus] = useState(null)
  const [renameName, setRenameName] = useState('')
  const [descriptionStatus, setDescriptionStatus] = useState(null)
  const pickerButton = useRef(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const closePicker = () => {
    setPickerOpen(false)
    pickerButton.current?.focus()
  }
  useEffect(() => {
    setDescriptionStatus(null)
    setRenameStatus(null)
  }, [bookFilter, manageOpen])
  const [renameDesc, setRenameDesc] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [copyFeedback, setCopyNotice] = useOperationNotice()
  const setCopyFeedback = (message) => setCopyNotice(message ? { kind: 'info', message } : null)

  const selected = bookFilter === 'all' ? null : (books.find((b) => b.id === bookFilter) ?? null)
  const canDelete = selected != null && selected.id !== DEFAULT_BOOK_ID
  const bookList = Array.isArray(books) ? books : []
  // 公開設定済みの冊子が1つでもあるか（同期ボタン・取り下げ導線で共用）
  const hasPublicBook = bookList.some((b) => b != null && b.public === true)
  const linkBook = selected != null && selected.public ? selected : null
  // (ピースH) ブック数の上限（デフォルト含む 100 冊）に達しているか
  const atBookLimit = bookList.length >= MAX_BOOKS
  // (V5) 公開取り下げ導線の表示条件: 冊子が1つ以上存在し、公開設定の冊子が1つもない、
  // かつ過去に同期した記録（最終同期日時）がある。その場合のみ「取り下げ」ボタンを出す。
  const hasSyncRecord = lastSyncAt != null
  const showTakedown = bookList.length >= 1 && !hasPublicBook && hasSyncRecord

  // テーマ変更で入力中の名前・説明文を消さない。
  useEffect(() => {
    setRenameName(selected?.name ?? '')
  }, [selected?.id, selected?.name])
  useEffect(() => {
    setRenameDesc(selected?.description ?? '')
  }, [selected?.id, selected?.description])

  const handleCreate = (name, theme) => {
    const book = onCreate(name, theme)
    if (!book) return
    onSelectBook(book.id)
    setCreating(false)
    setOpenPanel(null)
  }

  const handleRename = () => {
    if (!selected) return
    const name = renameName.trim()
    if (!name) return
    setRenameStatus(onRename(selected.id, name) ? 'saved' : 'error')
  }

  // 説明文の保存（空文字可＝説明文の消去）
  const handleSaveDescription = () => {
    if (!selected) return
    setDescriptionStatus(onSetDescription(selected.id, renameDesc) ? 'saved' : 'error')
  }

  // 削除の実行（確認モーダルの「削除する」から呼ばれる）
  const handleDelete = () => {
    if (!selected) return
    if (onDelete(selected.id)) {
      // 削除したブックが選択中だった場合は「すべて」に戻す
      if (bookFilter === selected.id) onSelectBook('all')
      setOpenPanel(null)
      setConfirmDelete(false)
    }
  }

  const actionButtonClass =
    'shrink-0 min-h-[44px] px-3 text-sm font-semibold text-white bg-primary-600 hover:bg-primary-700 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed'

  const copyPublicMap = async (url) => {
    setCopyFeedback('')
    setCopyNotice(await copyPublicUrlNotice(url))
  }

  // (ピースL) 公開マップのURLコピーは、同期で使ったユーザーID（localStorage
  // に保存済み）を使い回す。入力欄では入力しない
  const handleCopyClick = () => {
    setCopyFeedback('')
    if (lastUserId == null || lastUserId === '') {
      setCopyFeedback(lastSyncAt
        ? '公開マップのURLは、公開マップの切り替え後にコピーできます'
        : '公開マップのURLは、『公開地図へ反映』をした後にコピーできます')
      return
    }
    const url = publicMapUrl(lastUserId, linkBook)
    if (url == null) {
      setCopyFeedback('メールアドレス形式のIDでは公開マップのURLを作れません')
      return
    }
    copyPublicMap(url)
  }

  // 自分の公開マップを開く。一度も同期されていなければ、その旨を出す
  const handleOpenPublicMapClick = () => {
    setCopyFeedback('')
    if (lastSyncAt == null) {
      setCopyFeedback('まだ一度も同期されていないため、公開マップはまだありません。『公開地図へ反映』を実行してください')
      return
    }
    if (lastUserId == null || lastUserId === '') {
      setCopyFeedback('公開マップは、『公開地図へ反映』をした後に開けます')
      return
    }
    const url = publicMapUrl(lastUserId, linkBook)
    if (url == null) {
      setCopyFeedback('メールアドレス形式のIDでは公開マップのURLを作れません')
      return
    }
    window.open(url, '_blank', 'noopener')
  }

  const renderBook = (book, name) => (
    <div key={book.id} className={`flex border-b border-slate-200/70 last:border-b-0 ${book.id === bookFilter ? 'bg-amber-50' : ''}`}>
    {book.id === 'all' ? <span className="w-11 shrink-0" /> : (
      <button type="button" className="memo-tool min-h-11 w-11 shrink-0 self-stretch hover:bg-slate-100"
        aria-label={`「${book.name}」を編集`}
        onClick={() => {
          onSelectBook(book.id)
          setCopyFeedback('')
          closePicker()
          setOpenPanel('manage')
        }}>
        <MemoIcon name="pencil" />
      </button>
    )}
    <button type="button" value={book.id}
      aria-pressed={book.id === bookFilter}
      className="flex w-full min-h-11 items-center gap-2 px-3 text-left text-sm hover:bg-slate-50 aria-pressed:bg-amber-50"
      onClick={() => {
        onSelectBook(book.id)
        setCopyFeedback('')
        closePicker()
      }}>
      <span aria-hidden="true" className="w-4">{book.id === bookFilter && '✓'}</span>
      <span className="flex-1 break-all">{name}</span>
      {book.public && <span><span aria-hidden="true">🌐</span><span className="sr-only">（公開）</span></span>}
    </button>
    </div>
  )

  return (
    <div className="relative">
      <div className="scrap-paper p-2 flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <button type="button" ref={pickerButton} value={bookFilter}
            aria-label={`スクラップブック：${selected?.name ?? 'すべての冊子'}`}
            aria-expanded={pickerOpen}
            onClick={() => setPickerOpen(!pickerOpen)}
            onKeyDown={(event) => { if (event.key === 'Escape') closePicker() }}
            className="book-picker flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border px-3 text-sm font-medium">
            <span className="flex-1 truncate text-left">{selected?.name ?? 'すべての冊子'}</span>
            {selected?.public && <span aria-label="公開">🌐</span>}
            <span aria-hidden="true">{pickerOpen ? '▴' : '▾'}</span>
          </button>
          <button type="button" className="memo-tool w-11 rounded-lg border border-slate-200 bg-white"
            aria-label="冊子を追加" aria-haspopup="dialog" title="冊子を追加" onClick={() => { setPickerOpen(false); setCreating(true) }}>
            <MemoIcon name="bookAdd" />
          </button>
          <button type="button" className="memo-tool w-11 rounded-lg border border-slate-200 bg-white"
            aria-label="共有" title="共有"
            aria-expanded={shareOpen && !pickerOpen}
            onClick={() => {
              setPickerOpen(false)
              setCopyFeedback('')
              setOpenPanel(shareOpen && !pickerOpen ? null : 'share')
            }}>
            <MemoIcon name="share" />
          </button>
        </div>
        {pickerOpen ? (
          <div className="memo-book-options rounded-lg border border-slate-200 bg-white"
            onKeyDown={(event) => { if (event.key === 'Escape') closePicker() }}>
            <div role="group" aria-label="冊子一覧" className="max-h-[35dvh] overflow-y-auto">
              {renderBook({ id: 'all' }, 'すべての冊子')}
              <BookOptions books={books}>{renderBook}</BookOptions>
            </div>
          </div>
        ) : openPanel && (
          <div className="memo-book-options space-y-3">
            {shareOpen && (
              <div className="space-y-2 border-t border-amber-100 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">共有・公開設定</h3>
                  {selected && (
                    <div role="radiogroup" aria-label="公開設定" className="flex rounded-lg border border-slate-300 bg-white overflow-hidden">
                      {[false, true].map((isPublic) => {
                        const active = Boolean(selected.public) === isPublic
                        return (
                          <label key={String(isPublic)}
                            className={`flex min-h-11 min-w-20 items-center justify-center gap-1 text-sm cursor-pointer focus-within:ring-2 focus-within:ring-inset focus-within:ring-primary-500 ${active ? 'bg-primary-600 text-white font-semibold' : 'text-slate-600'}`}>
                            <input type="radio" name="book-visibility" className="sr-only"
                              checked={active} disabled={syncing}
                              onChange={() => onSetPublic(selected.id, isPublic)} />
                            {active && <span aria-hidden="true">✓</span>}
                            {isPublic ? '公開' : '非公開'}
                          </label>
                        )
                      })}
                    </div>
                  )}
                </div>
                {selected ? (
                  <>
                    <p className="text-xs leading-relaxed text-slate-600">
                      {selected.public ? '公開設定だけでは公開されません。「公開地図へ反映」を実行すると公開マップに反映されます。'
                        : '「公開」を選ぶと、公開地図へ反映できます。'}
                    </p>
                    {!selected.public && hasSyncRecord && (
                      <p className="text-xs text-slate-600">
                        {hasPublicBook ? '公開済みの内容を取り下げるには「すべての冊子」で「公開地図へ反映」を実行してください。'
                          : '以前に公開した内容は、取り下げるまで公開マップに残ります。'}
                      </p>
                    )}
                  </>
                ) : <p className="text-sm">公開設定を変更するには冊子を選んでください。</p>}
              </div>
            )}
            {shareOpen && hasPublicBook && (!selected || selected.public) && (
              <div className="grid gap-1">

                <button
                  type="button"
                  onClick={onSyncClick}
                  disabled={syncing}
                  aria-label={syncing ? '公開地図へ反映中' : '公開地図へ反映'}
                  title={syncing ? '公開地図へ反映中' : '公開地図へ反映'}
                  className="memo-tool px-2 rounded-lg bg-primary-600 text-white disabled:opacity-50"
                >
                  {syncing ? (
                    <span className="w-4 h-4 border-2 border-primary-600 border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                  ) : (
                    <svg
                      viewBox="0 0 24 24"
                      className="w-4 h-4"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <path d="M17 8l-5-5-5 5" />
                      <path d="M12 3v12" />
                    </svg>
                  )}
                  {syncing ? '反映中…' : '公開地図へ反映'}
                </button>
                <button
                  type="button"
                  onClick={handleCopyClick}
                  aria-label="公開マップのURLをコピー"
                  title="公開マップのURLをコピー"
                  className="memo-tool px-2 rounded-md hover:bg-amber-100 disabled:opacity-50"
                >
                  <svg
                    viewBox="0 0 24 24"
                    className="w-4 h-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                  </svg>
                  公開マップのURLをコピー
                </button>
                <button
                  type="button"
                  onClick={handleOpenPublicMapClick}
                  aria-label="自分の公開マップを開く"
                  title="自分の公開マップを開く"
                  className="memo-tool px-2 rounded-md hover:bg-amber-100 disabled:opacity-50"
                >
                  <svg
                    viewBox="0 0 24 24"
                    className="w-4 h-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                    <path d="M15 3h6v6" />
                    <path d="M10 14L21 3" />
                  </svg>
                  自分の公開マップを開く
                </button>
              </div>
            )}
            {manageOpen && (
              <div className="memo-settings space-y-3 p-1">
                {!selected && <p className="text-sm text-slate-600">上の「すべての冊子」を押して、編集する冊子を選んでください。</p>}
                {selected && (
                  <>
                    {/* 名前を変更 */}
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold text-slate-700 break-words">
                        名前を変更（{selected.name}）
                      </p>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={renameName}
                          onChange={(e) => {
                            setRenameName(e.target.value)
                            setRenameStatus(null)
                          }}
                          placeholder="新しい名前"
                          aria-label="冊子の名前"
                          className="min-w-0 flex-1 min-h-[44px] px-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                        />
                        <button
                          type="button"
                          onClick={handleRename}
                          disabled={!renameName.trim() || renameName.trim() === selected.name}
                          className={actionButtonClass}
                        >
                          変更
                        </button>
                      </div>
                      {renameStatus === 'saved' && (
                        <OperationNotice kind="success" inline>
                          ✓ 冊子名を「{selected.name}」に変更しました。
                          {selected.public && '公開マップへの反映は「共有」から行えます。'}
                        </OperationNotice>
                      )}
                      {renameStatus === 'error' && (
                        <OperationNotice kind="error" inline>
                          冊子名を保存できませんでした。端末の空き容量やブラウザーの保存設定を確認して、もう一度お試しください。
                        </OperationNotice>
                      )}
                    </div>

                    <div className="border-t border-slate-200" />

                    <BookThemePicker value={selected.theme} onChange={(theme) => onSetTheme(selected.id, theme)} />

                    <div className="border-t border-slate-200" />

                    {/* 説明文（複数行）。公開マップの冊子カード・詳細に表示される。空保存で消去。
                        編集欄は6行以上の高さを確保する */}
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold text-slate-700 break-words">説明文</p>
                      <textarea
                        value={renameDesc}
                        onChange={(e) => { setRenameDesc(e.target.value); setDescriptionStatus(null) }}
                        placeholder="冊子の説明（複数行入力できます）"
                        aria-label="冊子の説明文"
                        rows={6}
                        className="block w-full bg-white px-2.5 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 resize-y"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="flex-[1_1_14rem] text-xs leading-relaxed text-slate-600">
                          説明文は公開マップの冊子カードと詳細に表示されます（Markdown 対応、画像は不可）。空のまま保存すると非表示になります。
                        </p>
                        <button
                          type="button"
                          onClick={handleSaveDescription}
                          disabled={descriptionStatus === 'saved'}
                          className={descriptionStatus === 'saved'
                            ? 'ml-auto min-h-11 rounded-lg bg-emerald-700 px-3 text-sm font-semibold text-white'
                            : `${actionButtonClass} ml-auto`}
                        >
                          {descriptionStatus === 'saved' ? '✓ 保存しました' : '説明文を保存'}
                        </button>
                      </div>
                      {descriptionStatus === 'saved' && (
                        <OperationNotice kind="success" inline>
                          この端末に保存しました。{selected.public && '公開マップへの反映は「共有」から行えます。'}
                        </OperationNotice>
                      )}
                      {descriptionStatus === 'error' && (
                        <OperationNotice kind="error" inline>説明文を保存できませんでした。端末の空き容量やブラウザーの保存設定を確認して、もう一度お試しください。</OperationNotice>
                      )}
                    </div>

                    <div className="border-t border-slate-200" />

                    {canDelete && (
                      <button
                        type="button"
                        aria-label={`「${selected.name}」を削除`}
                        onClick={() => setConfirmDelete(true)}
                        className="memo-tool rounded-lg border border-red-300 bg-white px-4 text-red-700 shadow-sm hover:bg-red-50"
                      >
                        <MemoIcon name="trash" />冊子を削除
                      </button>
                    )}

                    {!canDelete && (
                      <p className="text-xs text-slate-500">「デフォルト」は削除できません（名前変更はできます）。</p>
                    )}
                  </>
                )}
              </div>
            )}
            {shareOpen && (
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {/* (U3) 選択中冊子の状態表示。非公開は「非公開」、公開設定済みは「公開設定済み」。
                    「すべて」選択中は出さない */}
                {selected && (
                  <span
                    className={selected.public
                      ? 'shrink-0 text-[11px] font-medium whitespace-nowrap text-primary-600'
                      : 'shrink-0 text-[11px] font-medium whitespace-nowrap text-slate-500'}
                  >
                    {selected.public ? '公開設定済み' : '非公開'}
                  </span>
                )}
                {/* 同期ボタンが無効（公開冊子ゼロ）のときの理由 */}
                {!hasPublicBook && (
                  <span className="shrink-0 text-[11px] text-slate-500 whitespace-nowrap">
                    公開冊子がありません
                  </span>
                )}
                {lastSyncAt != null && formatLastSyncAt(lastSyncAt) != null ? (
                  <span className="shrink-0 text-[11px] text-slate-500 whitespace-nowrap">
                    最終: {formatLastSyncAt(lastSyncAt)}
                  </span>
                ) : (
                  <span className="shrink-0 text-[11px] text-slate-400 whitespace-nowrap">未同期</span>
                )}
              </div>
            )}
            {/* (V5) 公開取り下げ導線: 公開中の冊子がゼロで同期記録があるときだけ出す。 */}
            {shareOpen && showTakedown && (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[11px] text-slate-500">
                  公開中の冊子がありません。以前に反映した内容が公開マップに残っている場合は、取り下げることができます。
                </p>
                <button
                  type="button"
                  onClick={onTakedownClick}
                  disabled={syncing}
                  className="shrink-0 min-h-[44px] px-3 text-sm font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  公開を取り下げる
                </button>
              </div>
            )}
            {manageOpen && (
              <div className="flex justify-center border-t border-slate-200 pt-3">
                <button type="button" className="memo-tool rounded-lg border border-slate-300 bg-white px-5 shadow-sm"
                  onClick={() => {
                    setOpenPanel(null)
                    pickerButton.current?.focus()
                  }}>
                  設定を閉じて一覧に戻る
                </button>
              </div>
            )}
          </div>
        )}
        {loginError && <p role="alert" className="text-xs text-red-700">{loginError}</p>}
        {shareOpen && copyFeedback && (
          <OperationNotice kind={copyFeedback.kind}
            onDismiss={copyFeedback.transient ? undefined : () => setCopyNotice(null)}>
            {copyFeedback.message}
          </OperationNotice>
        )}
      </div>

      {/* (CMM同期、ピースC) 直近の同期結果: 成功は件数サマリー（role=status）、
          エラーは kind 別の案内（role=alert）。✕ で閉じる */}
      {syncResult != null && (
        <div className="mt-1.5">
          <CmmSyncResultPanel result={syncResult} book={selected} publicMapUserId={lastUserId} onClose={onSyncClose} />
        </div>
      )}

      {creating && (
        <NewBookDialog atLimit={atBookLimit} limit={MAX_BOOKS} onCreate={handleCreate} onClose={() => setCreating(false)} />
      )}

      {/* 冊子削除の確認モーダル（公開取り下げ確認などと同形式） */}
      {confirmDelete && selected && createPortal(
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center px-4">
          <div role="dialog" aria-modal="true" aria-labelledby="book-delete-title"
            className="w-full max-w-md scrap-paper shadow-lg">
            <div className="px-4 py-4">
              <h2 id="book-delete-title" className="text-sm font-semibold text-slate-800">
                冊子を削除
              </h2>
              <p className="mt-2 text-sm text-slate-700">
                『{selected.name}』を削除しますか？メモ{bookCount}件が「デフォルト」へ移動します。
              </p>
              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[44px] px-3 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  className="min-h-[44px] px-3 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg"
                >
                  削除する
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
